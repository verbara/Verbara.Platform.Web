import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  APIRequestContext,
  Browser,
  BrowserContext,
  FrameLocator,
  Page,
  WebSocketRoute,
} from '@playwright/test';
import { test, expect, apiContextFor } from '../../fixtures/auth.fixture';
import {
  activateForAgent,
  bearerApiContext,
  idOf,
  leaveQueue,
  type RoutedConversation,
  type WebChatVisitor,
} from '../../helpers/conversation-routing';
import { API_BASE, DEMO_ADMIN, WEB_BASE } from '../../helpers/credentials';
import { skipWithoutProLicence } from '../../helpers/licence';
import { skipOnPlatformUpTo } from '../../helpers/platform-version';

/**
 * The CSAT panel at the end of a WebChat conversation, in a real browser against a real Platform
 * (change `csat-reaches-the-customer`, Web task 3.1; requires the Platform release that records the
 * webchat survey and answers `csat_context_request` on the visitor's socket, with a Pro licence that
 * carries CSAT and `Csat__WebChatTokenSecret` set, as `docker-compose.full.yml` sets it).
 *
 * The widget is the one the web image serves, loaded by a page whose only job is to load it. A real
 * agent takes the visitor's conversation through routing and closes it; Platform then records the
 * survey and the widget asks for it over its socket. The capture POST is never stubbed.
 *
 * The visitor's socket is routed through `page.routeWebSocket` so the spec can read every frame and
 * hold a reconnect: while held, the widget's new socket stays connecting, so a message typed then goes
 * to the offline queue, exactly as with no network.
 *
 * Run with `E2E_FULL_STACK=true npm run e2e -- webchat/csat-end-of-conversation.spec.ts`.
 */

const SHOULD_RUN = process.env.E2E_FULL_STACK === 'true';

const TENANT = 'demo';
const HOST_PATH = '/e2e-csat-host.html';
const HOST_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>CSAT host</title></head>
<body><script src="/webchat/v1/verbara-webchat.js"></script></body></html>`;
const IFRAME = 'iframe[data-verbara-webchat-iframe]';
const SESSIONS_PATH = '/api/v1/webchat/sessions';
/** The visitor socket's path (`wsUrl` of the session create). */
const WS_PATH = '/ws/webchat/';
const CAPTURE_PATH = '/api/v1/csat/responses/webchat';

/** A routing of up to 45 s, a close, the survey, and a browser. A budget: every step is fenced. */
const TEST_BUDGET = 180_000;
/** A frame swap, a session create and a socket, over a cold embed bundle. */
const WIDGET_TIMEOUT = 20_000;
/** From the agent's close to the panel: Pro's close handling, the record and the hint or the pull. */
const SURVEY_TIMEOUT = 30_000;

/**
 * The host's frozen wire shapes, read from the verbatim copies the unit tests use: the socket frames
 * (`csat-webchat-frames.v1.json`, `csat-webchat-context.v1.json`) and the capture body
 * (`csat-response-capture.v2.json`). The live frames must carry exactly these members.
 */
const FRAMES = (
  JSON.parse(
    readFileSync(
      resolve(process.cwd(), 'src/webchat/embed/transport/__fixtures__/ws-frames.json'),
      'utf-8',
    ),
  ) as { csat: { hint: string; connected: string; context: string } }
).csat;
const CAPTURE_KEYS = Object.keys(
  JSON.parse(
    readFileSync(
      resolve(process.cwd(), 'tests/fixtures/contracts/csat-response-capture.v2.json'),
      'utf-8',
    ),
  ) as Record<string, unknown>,
)
  .filter((k) => !k.startsWith('_'))
  .sort();
const keysOf = (o: object) => Object.keys(o).sort();

/** The six members of a `csat_context` frame's `context` (host fixture `csat-webchat-context.v1.json`). */
interface CsatContext {
  responseToken: string;
  surveyId: string;
  questionId: string;
  channel: string;
  queueName: string;
  conversationId: string;
}

interface Frame {
  type?: string;
  conversationId?: string;
  context?: CsatContext | null;
}

const parse = (text: string): Frame => {
  try {
    return JSON.parse(text) as Frame;
  } catch {
    return {};
  }
};

/** One socket of the widget: every frame each way, in order. */
interface TappedSocket {
  url: string;
  sent: string[];
  received: string[];
  page: WebSocketRoute;
  server: WebSocketRoute | null;
}

/**
 * Routes the widget's sockets to Platform and records every frame. `hold()` keeps the next sockets
 * from reaching Platform until `release()`: the page side of a held socket never opens.
 */
class SocketTap {
  readonly sockets: TappedSocket[] = [];
  private gate: Promise<void> = Promise.resolve();
  private open: () => void = () => {};

  async install(page: Page): Promise<void> {
    await page.routeWebSocket(
      (url) => url.pathname.startsWith(WS_PATH),
      async (ws) => {
        const socket: TappedSocket = {
          url: ws.url(),
          sent: [],
          received: [],
          page: ws,
          server: null,
        };
        this.sockets.push(socket);
        await this.gate;
        const server = ws.connectToServer();
        socket.server = server;
        ws.onMessage((m) => {
          const text = typeof m === 'string' ? m : m.toString('utf-8');
          socket.sent.push(text);
          server.send(m);
        });
        server.onMessage((m) => {
          const text = typeof m === 'string' ? m : m.toString('utf-8');
          socket.received.push(text);
          ws.send(m);
        });
        ws.onClose((code, reason) => server.close({ code, reason }));
        server.onClose((code, reason) => ws.close({ code, reason }));
      },
    );
  }

  hold(): void {
    this.gate = new Promise((resolve) => {
      this.open = resolve;
    });
  }

  release(): void {
    this.open();
  }

  /** Drops the live socket on both sides, as a network loss does. */
  async drop(): Promise<void> {
    const live = this.last();
    await live.server?.close().catch(() => {});
    await live.page.close().catch(() => {});
  }

  last(): TappedSocket {
    const socket = this.sockets.at(-1);
    if (!socket) throw new Error('the widget opened no socket');
    return socket;
  }

  /** Every `csat_context` frame Platform sent, on any socket, from index `from` of the flat list. */
  contexts(): (CsatContext | null)[] {
    return this.sockets
      .flatMap((s) => s.received.map(parse))
      .filter((f) => f.type === 'csat_context')
      .map((f) => f.context ?? null);
  }

  requests(): number {
    return this.sockets
      .flatMap((s) => s.sent.map(parse))
      .filter((f) => f.type === 'csat_context_request').length;
  }
}

interface Agent {
  account: { tenantId: string; email: string; password: string };
  agentId: string;
}

async function createAgent(api: APIRequestContext, stamp: string): Promise<Agent> {
  const account = {
    tenantId: TENANT,
    email: `e2e-csat-${stamp}@demo.local`,
    password: 'E2eCsatEndOfChat!2026',
  };
  const displayName = `E2E CSAT ${stamp}`;
  const user = await api.post(`${API_BASE}/api/v1/admin/users`, {
    data: { email: account.email, displayName, role: 'Agent', password: account.password },
  });
  expect(user.status(), 'create user').toBe(201);
  const { id: userId } = (await user.json()) as { id: string };
  const agent = await api.post(`${API_BASE}/api/v1/admin/agents`, {
    data: { userId, displayName },
  });
  expect(agent.status(), 'create agent profile').toBe(201);
  return { account, agentId: idOf(((await agent.json()) as { agentId: unknown }).agentId) };
}

/** One browser of one visitor: the host page and the session the widget created. */
class Visitor {
  readonly tap = new SocketTap();
  /** The body of the widget's last session create. */
  created: Record<string, unknown> | null = null;

  private constructor(
    readonly context: BrowserContext,
    readonly page: Page,
  ) {}

  static async open(browser: Browser): Promise<Visitor> {
    const context = await browser.newContext({ baseURL: WEB_BASE });
    await context.route(`**${HOST_PATH}`, (route) =>
      route.fulfill({ contentType: 'text/html', body: HOST_HTML }),
    );
    const page = await context.newPage();
    const visitor = new Visitor(context, page);
    context.on('response', async (response) => {
      const request = response.request();
      if (request.method() !== 'POST' || new URL(response.url()).pathname !== SESSIONS_PATH) return;
      visitor.created = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    });
    await visitor.tap.install(page);
    await page.goto(HOST_PATH);
    return visitor;
  }

  /** Starts the widget as a named visitor; `mark` only makes the e-mail unique. */
  async init(mark: string): Promise<void> {
    await this.page.evaluate(
      ({ tenantId, mark: id }) => {
        const w = window as unknown as {
          VerbaraWebChat: { init: (c: object) => void; open: () => void };
        };
        w.VerbaraWebChat.init({
          tenantId,
          locale: 'en-US',
          visitor: { name: 'CSAT Visitor', email: `csat-${id}@e2e.local` },
        });
        w.VerbaraWebChat.open();
      },
      { tenantId: TENANT, mark },
    );
  }

  /** The widget's close and open: each open asks Platform for the pending survey. */
  async reopen(): Promise<void> {
    await this.page.evaluate(() => {
      const w = window as unknown as { VerbaraWebChat: { open: () => void; close: () => void } };
      w.VerbaraWebChat.close();
      w.VerbaraWebChat.open();
    });
  }

  async frame(): Promise<FrameLocator> {
    await expect(this.page.locator(IFRAME)).toHaveCount(1, { timeout: WIDGET_TIMEOUT });
    return this.page.frameLocator(IFRAME);
  }

  async composer(): Promise<FrameLocator> {
    const frame = await this.frame();
    await expect(frame.locator('textarea')).toBeEnabled({ timeout: WIDGET_TIMEOUT });
    return frame;
  }

  async say(text: string): Promise<void> {
    const frame = await this.composer();
    await frame.locator('textarea').fill(text);
    await frame.locator('textarea').press('Enter');
    await expect(frame.getByText(text)).toBeVisible();
  }

  /** The visitor's live session, read from the widget's own create call. */
  async live(): Promise<WebChatVisitor> {
    await expect
      .poll(() => typeof this.created?.conversationId, {
        message: 'the widget created a session',
        timeout: WIDGET_TIMEOUT,
      })
      .toBe('string');
    await expect
      .poll(() => this.tap.sockets.filter((s) => s.received.length > 0).length, {
        message: 'the widget socket is connected',
        timeout: WIDGET_TIMEOUT,
      })
      .toBeGreaterThan(0);
    const body = this.created!;
    return {
      sessionId: idOf(body.sessionId),
      visitorAddress: idOf(body.visitorAddress),
      contactId: idOf(body.contactId),
      conversationId: idOf(body.conversationId),
      identityLevel: String(body.identityLevel),
    };
  }

  /** What the widget keeps queued for Platform (`verbara-webchat-queue:<tenant>:<visitor id>`). */
  queued(): Promise<string> {
    return this.page.evaluate((prefix) => {
      const held: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)!;
        if (key.startsWith(prefix)) held.push(localStorage.getItem(key) ?? '');
      }
      return held.join('');
    }, `verbara-webchat-queue:${TENANT}:`);
  }
}

interface QueueCsat {
  enabled: boolean;
  preferredChannel: string | null;
  samplingRatePercent: number;
}

/** Sets the routed queue's CSAT config and returns what it had, for the restore. */
async function setQueueCsat(
  api: APIRequestContext,
  queueId: string,
  csat: QueueCsat,
): Promise<QueueCsat | null> {
  // Every test here sets a queue's CSAT config through this helper, and checks Platform answers it.
  skipOnPlatformUpTo('v2.44.0', 'the queue CSAT config without promptTemplateId (Platform #781)');
  const before = await api.get(`${API_BASE}/api/v1/admin/queues/${queueId}`);
  expect(before.status(), `read queue ${queueId}`).toBe(200);
  const stored = ((await before.json()) as { csat?: QueueCsat | null }).csat ?? null;
  const put = await api.put(`${API_BASE}/api/v1/admin/queues/${queueId}`, { data: { csat } });
  expect(put.status(), `set CSAT on queue ${queueId}`).toBe(200);
  expect(((await put.json()) as { csat?: QueueCsat | null }).csat).toEqual(csat);
  return stored;
}

/** A stored config cannot be cleared to null through an update: `enabled: false` is the off switch. */
async function restoreQueueCsat(
  api: APIRequestContext,
  queueId: string,
  stored: QueueCsat | null,
): Promise<void> {
  const csat = stored ?? {
    enabled: false,
    preferredChannel: null,
    samplingRatePercent: 100,
  };
  await api.put(`${API_BASE}/api/v1/admin/queues/${queueId}`, { data: { csat } }).catch(() => {});
}

/** The full-stack run: the routed conversation, its queue's CSAT config, then the agent's close. */
class Run {
  agentApi: APIRequestContext | undefined;
  routed: RoutedConversation | undefined;
  stored: QueueCsat | null = null;
  csatSet = false;

  constructor(
    readonly api: APIRequestContext,
    readonly agent: Agent,
  ) {}

  /** Routes the visitor's conversation to the agent and sets its queue's CSAT config. */
  async activate(
    playwright: { request: { newContext: (o?: object) => Promise<APIRequestContext> } },
    session: WebChatVisitor,
    csat: QueueCsat,
  ): Promise<void> {
    this.agentApi = await bearerApiContext(playwright, this.agent.account);
    this.routed = await activateForAgent(this.api, this.agentApi, session, this.agent.agentId);
    this.stored = await setQueueCsat(this.api, this.routed.queueId, csat);
    this.csatSet = true;
  }

  async close(conversationId: string): Promise<void> {
    const closed = await this.agentApi!.post(
      `${API_BASE}/api/v1/conversations/${conversationId}/close`,
      { data: {} },
    );
    expect(closed.status(), 'the agent closes the conversation').toBe(200);
  }

  async dispose(): Promise<void> {
    if (this.routed && this.csatSet) {
      await restoreQueueCsat(this.api, this.routed.queueId, this.stored);
    }
    await leaveQueue(this.api, this.routed, this.agent.agentId);
    await this.agentApi
      ?.put(`${API_BASE}/api/v1/agents/me/state`, { data: { state: 'Offline' } })
      .catch(() => {});
    await this.agentApi?.dispose();
  }
}

const SURVEYED: QueueCsat = {
  enabled: true,
  preferredChannel: 'webchat',
  samplingRatePercent: 100,
};

/** Rates 5 stars against the real capture route and returns the body the panel sent. */
async function rateFive(visitor: Visitor, frame: FrameLocator): Promise<Record<string, unknown>> {
  const panel = frame.getByTestId('webchat-csat-panel');
  await frame.getByTestId('webchat-csat-star-5').click();
  const [response] = await Promise.all([
    visitor.page.waitForResponse(
      (r) => new URL(r.url()).pathname === CAPTURE_PATH && r.request().method() === 'POST',
    ),
    frame.getByTestId('webchat-csat-submit').click(),
  ]);
  expect(response.status(), 'the capture stores the rating').toBe(200);
  await expect(panel).toHaveAttribute('data-csat-state', 'done');
  await expect(frame.getByTestId('webchat-csat-thankyou')).toBeVisible();
  return response.request().postDataJSON() as Record<string, unknown>;
}

test.describe('WebChat CSAT panel at the end of the conversation (full stack)', () => {
  test.skip(
    !SHOULD_RUN,
    'requires E2E_FULL_STACK=true with docker-compose.full.yml (Platform with csat-reaches-the-customer)',
  );

  let surveyId = '';

  test.beforeAll(async ({ playwright }) => {
    // Platform surveys a webchat conversation only while the tenant has an active CSAT survey.
    const { ctx, login } = await apiContextFor(playwright, DEMO_ADMIN);
    const created = await ctx.post(`${API_BASE}/api/v1/admin/surveys`, {
      data: {
        name: `E2E CSAT ${Date.now()}`,
        type: 'Csat',
        questions: [{ text: 'How did we do?', type: 'Scale' }],
        isActive: true,
      },
    });
    expect(created.status(), 'create an active CSAT survey').toBe(201);
    surveyId = ((await created.json()) as { id: string }).id;
    await ctx.dispose();
    await login.dispose();
  });

  test.afterAll(async ({ playwright }) => {
    if (!surveyId) return;
    const { ctx, login } = await apiContextFor(playwright, DEMO_ADMIN);
    await ctx.delete(`${API_BASE}/api/v1/admin/surveys/${surveyId}`).catch(() => {});
    await ctx.dispose();
    await login.dispose();
  });

  let visitor: Visitor | undefined;
  let run: Run | undefined;

  test.afterEach(async () => {
    await run?.dispose();
    await visitor?.context.close();
    run = undefined;
    visitor = undefined;
  });

  async function start(
    browser: Browser,
    demoApiContext: APIRequestContext,
    playwright: { request: { newContext: (o?: object) => Promise<APIRequestContext> } },
    csat: QueueCsat,
  ) {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    run = new Run(demoApiContext, await createAgent(demoApiContext, stamp));
    visitor = await Visitor.open(browser);
    const mark = randomUUID();
    await visitor.init(mark);
    await visitor.say(`hello from the CSAT visitor ${stamp}`);
    const session = await visitor.live();
    await run.activate(playwright, session, csat);
    return { visitor, run, session, mark, stamp };
  }

  test('the panel shows after an agent close, a rating is stored, and the next answer is null', async ({
    browser,
    demoApiContext,
    playwright,
  }) => {
    skipWithoutProLicence();
    test.setTimeout(TEST_BUDGET);
    const {
      visitor: v,
      run: r,
      session,
    } = await start(browser, demoApiContext, playwright, SURVEYED);
    const frame = await v.frame();
    await expect(frame.getByTestId('webchat-csat-panel')).toHaveCount(0);

    await r.close(session.conversationId);

    const panel = frame.getByTestId('webchat-csat-panel');
    await expect(panel).toBeVisible({ timeout: SURVEY_TIMEOUT });
    await expect(panel).toHaveAttribute('data-csat-state', 'idle');
    const offered = v.tap.contexts().filter((c) => c !== null);
    expect(offered.at(-1)?.conversationId, 'the survey of the closed conversation').toBe(
      session.conversationId,
    );
    expect(offered.at(-1)?.channel).toBe('webchat');

    // The live frames carry exactly the fixture members, at the top level (never under `data`).
    const socket = v.tap.sockets[0]!;
    expect(socket.received[0], 'the connected frame, byte for byte').toBe(FRAMES.connected);
    const hint = socket.received.map(parse).find((f) => f.type === 'csat_requested');
    expect(hint, 'the hint reaches the open socket on this replica').toBeDefined();
    expect(keysOf(hint!)).toEqual(keysOf(JSON.parse(FRAMES.hint) as object));
    expect(hint!.conversationId).toBe(session.conversationId);
    const fixtureContext = JSON.parse(FRAMES.context) as { context: object };
    const answer = socket.received.map(parse).find((f) => f.type === 'csat_context' && f.context);
    expect(keysOf(answer!)).toEqual(keysOf(fixtureContext));
    expect(keysOf(answer!.context!)).toEqual(keysOf(fixtureContext.context));

    const body = await rateFive(v, frame);
    expect(keysOf(body), 'the capture body carries the nine v2 keys').toEqual(CAPTURE_KEYS);
    expect(body.conversationId).toBe(session.conversationId);
    expect(body.responseToken).toBe(offered.at(-1)?.responseToken);
    expect(body.rating).toBe(5);

    // After a real capture the conversation is rated: Platform's next answer is `context: null`.
    const answered = v.tap.contexts().length;
    await v.reopen();
    await expect
      .poll(() => v.tap.contexts().slice(answered), {
        message: 'the answer to the request after the capture',
        timeout: WIDGET_TIMEOUT,
      })
      .toEqual([null]);
    await expect(frame.getByTestId('webchat-csat-thankyou')).toBeVisible();
  });

  test('the panel shows on reconnect after a message typed while offline', async ({
    browser,
    demoApiContext,
    playwright,
  }) => {
    skipWithoutProLicence();
    test.setTimeout(TEST_BUDGET);
    const {
      visitor: v,
      run: r,
      session,
      stamp,
    } = await start(browser, demoApiContext, playwright, SURVEYED);
    const frame = await v.frame();

    // The network goes: the socket drops, and the widget's next socket is held.
    v.tap.hold();
    const before = v.tap.sockets.length;
    await v.tap.drop();
    await expect
      .poll(() => v.tap.sockets.length, {
        message: 'the widget tries to reconnect',
        timeout: WIDGET_TIMEOUT,
      })
      .toBeGreaterThan(before);
    const held = v.tap.last();

    // The agent closes while the visitor is away, so no hint reaches the widget.
    await r.close(session.conversationId);

    const late = `still there? ${stamp}`;
    await frame.locator('textarea').fill(late);
    await frame.locator('textarea').press('Enter');
    await expect(frame.getByText(late)).toBeVisible();
    await expect.poll(async () => v.queued(), { message: 'the message is queued' }).toContain(late);
    expect(held.sent, 'nothing reaches Platform while offline').toEqual([]);

    // The network comes back: Platform confirms, the queue drains, then the widget asks.
    v.tap.release();
    await expect
      .poll(() => held.sent.map(parse).map((f) => f.type), {
        message: 'the frames the widget sends on reconnect',
        timeout: WIDGET_TIMEOUT,
      })
      .toEqual(['message', 'csat_context_request']);
    expect(parse(held.sent[0]!)).toEqual({ type: 'message', text: late });
    await expect
      .poll(async () => v.queued(), { message: 'the queue is drained' })
      .not.toContain(late);

    const panel = frame.getByTestId('webchat-csat-panel');
    await expect(panel).toBeVisible({ timeout: SURVEY_TIMEOUT });
    const offered = held.received
      .map(parse)
      .filter((f) => f.type === 'csat_context' && f.context)
      .map((f) => f.context!);
    expect(offered.at(-1)?.conversationId, 'the closed conversation, not the new one').toBe(
      session.conversationId,
    );

    const body = await rateFive(v, frame);
    expect(body.conversationId).toBe(session.conversationId);
  });

  test('no panel shows when the closed conversation is not sampled', async ({
    browser,
    demoApiContext,
    playwright,
  }) => {
    test.setTimeout(TEST_BUDGET);
    const {
      visitor: v,
      run: r,
      session,
    } = await start(browser, demoApiContext, playwright, {
      ...SURVEYED,
      samplingRatePercent: 0,
    });
    const frame = await v.frame();

    await r.close(session.conversationId);
    await expect
      .poll(
        async () => {
          const read = await demoApiContext.get(
            `${API_BASE}/api/v1/conversations/${session.conversationId}`,
          );
          return ((await read.json()) as { state?: string }).state;
        },
        { message: 'the conversation is closed' },
      )
      .toBe('Closed');

    // Ask again on every poll (each open is a request) until three answers came back, all null.
    const answered = v.tap.contexts().length;
    await expect
      .poll(
        async () => {
          await v.reopen();
          return v.tap.contexts().slice(answered).length;
        },
        { message: 'three answers after the close', timeout: SURVEY_TIMEOUT, intervals: [1_000] },
      )
      .toBeGreaterThanOrEqual(3);
    expect(
      v.tap
        .contexts()
        .slice(answered)
        .every((c) => c === null),
      'every answer is null',
    ).toBe(true);
    const hints = v.tap.sockets
      .flatMap((s) => s.received.map(parse))
      .filter((f) => f.type === 'csat_requested');
    expect(hints, 'no survey was recorded, so no hint').toEqual([]);
    await expect(frame.getByTestId('webchat-csat-panel')).toHaveCount(0);
    await expect(frame.locator('textarea')).toBeEnabled();
  });

  test('a dismissed panel is not offered again after a reload, while the survey is still pending', async ({
    browser,
    demoApiContext,
    playwright,
  }) => {
    skipWithoutProLicence();
    test.setTimeout(TEST_BUDGET);
    // The stimulus leaves the solicitation pending: the visitor dismisses, nothing is captured.
    const {
      visitor: v,
      run: r,
      session,
      mark,
    } = await start(browser, demoApiContext, playwright, SURVEYED);
    let captures = 0;
    v.context.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === CAPTURE_PATH)
        captures++;
    });
    const frame = await v.frame();

    await r.close(session.conversationId);
    const panel = frame.getByTestId('webchat-csat-panel');
    await expect(panel).toBeVisible({ timeout: SURVEY_TIMEOUT });
    await frame.getByTestId('webchat-csat-dismiss').click();
    await expect(panel).toHaveCount(0);
    await expect(frame.locator('textarea')).toBeEnabled();

    // The next page load resumes the stored session; on `connected` the widget asks again.
    const socketsBefore = v.tap.sockets.length;
    await v.page.reload();
    await v.init(mark);
    const reloaded = await v.frame();
    await expect
      .poll(
        () =>
          v.tap.sockets
            .slice(socketsBefore)
            .flatMap((s) => s.received.map(parse))
            .filter((f) => f.type === 'csat_context')
            .map((f) => f.context?.conversationId ?? null),
        { message: 'Platform still answers the pending survey', timeout: WIDGET_TIMEOUT },
      )
      .toContain(session.conversationId);
    await expect(reloaded.locator('textarea')).toBeEnabled();
    await expect(reloaded.getByTestId('webchat-csat-panel')).toHaveCount(0);
    expect(captures, 'nothing was captured').toBe(0);
  });
});
