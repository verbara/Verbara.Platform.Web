vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getVirtualItems: () =>
      Array.from({ length: count }, (_, i) => ({ index: i, start: i * 80, size: 80 })),
    getTotalSize: () => count * 80,
    scrollToIndex: () => {},
    measureElement: () => {},
  }),
}));

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18next, { type i18n } from 'i18next';
import enWebchat from '../../../public/locales/en-US/webchat.json';
import { ChatWidget, type CsatEmbedContext, type InitConfigPayload } from './chat-widget';
import { App } from './app';
import frames from './transport/__fixtures__/ws-frames.json';
import { saveStoredSession } from './transport/session-store';

/**
 * The CSAT panel over the visitor socket (csat-reaches-the-customer, Web child, task 2.1 regression). The panel
 * belongs at the end of the conversation: a widget initialized without `csat` shows it only when Platform answers
 * a `csat_context` frame with a complete context, and shows the composer while the conversation is open. Frames
 * are the host fixtures copied verbatim into `transport/__fixtures__/ws-frames.json` (`csat` key). Task 2.2 adds
 * the scenarios of "Widget requests the CSAT context over its socket" and "Widget shows the panel only for a complete
 * CSAT context" (design W-request, W-panel).
 */

class FakeWebSocket {
  static last: FakeWebSocket | null = null;
  readyState = 0;
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  sent: string[] = [];
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeWebSocket.last = this;
  }
  send(msg: string) {
    this.sent.push(msg);
  }
  close() {
    this.readyState = 3;
  }
}

async function createWebchatI18n(): Promise<i18n> {
  const instance = i18next.createInstance();
  await instance.init({
    lng: 'en-US',
    fallbackLng: false,
    resources: { 'en-US': { webchat: enWebchat } },
    ns: ['webchat'],
    defaultNS: 'webchat',
    interpolation: { escapeValue: false },
    react: { useSuspense: false },
  });
  return instance;
}

const CONFIG: InitConfigPayload = {
  tenantId: 't1',
  apiBase: '/api/v1',
  visitorId: 'v1',
  visitor: { name: 'Jane', email: 'jane@example.com' },
  pageContext: { url: '/x', title: 'X', referrer: '' },
};

/** The fixture `context` member of `csat-webchat-context.v1.json`, parsed from the verbatim copy. */
const FRAME_CONTEXT = (JSON.parse(frames.csat.context) as { context: CsatEmbedContext }).context;

const CAPTURE_PATH = '/csat/responses/webchat';

/** Renders a widget (no host-supplied `csat` by default) and brings its socket online with `connected`. */
async function renderOnline(
  config: InitConfigPayload = CONFIG,
  connected: string = frames.csat.connected,
): Promise<FakeWebSocket> {
  const instance = await createWebchatI18n();
  render(
    <I18nextProvider i18n={instance}>
      <ChatWidget config={config} onUnreadChange={vi.fn()} />
    </I18nextProvider>,
  );
  await waitFor(() => expect(FakeWebSocket.last).not.toBeNull());
  const ws = FakeWebSocket.last!;
  act(() => {
    ws.readyState = 1;
    ws.onopen?.(new Event('open'));
    ws.onmessage?.(new MessageEvent('message', { data: connected }));
  });
  return ws;
}

function requestsSent(ws: FakeWebSocket): number {
  return ws.sent.filter((f) => f === frames.csat.request).length;
}

function fetchCalls(): [string, RequestInit | undefined][] {
  return (
    globalThis.fetch as unknown as { mock: { calls: [unknown, RequestInit?][] } }
  ).mock.calls.map(([input, init]) => [String(input), init]);
}

function captureCalls() {
  return fetchCalls().filter(([url]) => url.includes(CAPTURE_PATH));
}

function deliver(ws: FakeWebSocket, data: string) {
  act(() => {
    ws.onmessage?.(new MessageEvent('message', { data }));
  });
}

function composer() {
  return screen.queryByPlaceholderText(enWebchat.composer.placeholder);
}

beforeEach(() => {
  FakeWebSocket.last = null;
  globalThis.WebSocket = FakeWebSocket as never;
  globalThis.fetch = vi.fn(async (input: unknown) =>
    String(input).includes(CAPTURE_PATH)
      ? new Response(null, { status: 202 })
      : new Response(JSON.stringify({ sessionId: 's1', wsUrl: 'wss://x/ws/y' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
  ) as never;
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ChatWidget — CSAT panel over the socket (regression, task 2.1)', () => {
  // Red on the unfixed widget (task 2.1, failing output in tasks.md), which rendered the panel from `config.csat`
  // only and ignored `csat_context`; green since task 2.2.
  it('ChatWidget_ShouldShowThePanel_WhenACsatContextFrameArrivesWithoutAHostCsat', async () => {
    const ws = await renderOnline();
    expect(screen.queryByTestId('webchat-csat-panel')).toBeNull();

    deliver(ws, frames.csat.context);

    expect(screen.getByTestId('webchat-csat-panel')).toBeInTheDocument();
  });

  it('ChatWidget_ShouldShowTheComposerAndNoPanel_WhenTheConversationIsOpenWithNoContext', async () => {
    const ws = await renderOnline();
    expect(composer()).toBeInTheDocument();
    expect(screen.queryByTestId('webchat-csat-panel')).toBeNull();

    deliver(ws, frames.csat.hint);
    deliver(ws, frames.csat.contextNone);

    expect(composer()).toBeInTheDocument();
    expect(screen.queryByTestId('webchat-csat-panel')).toBeNull();
  });
});

describe('ChatWidget — Widget requests the CSAT context over its socket (task 2.2)', () => {
  it('ChatWidget_ShouldSendTheFixtureRequest_WhenConnectedArrives', async () => {
    const ws = await renderOnline();

    expect(ws.sent).toEqual([frames.csat.request]);
    expect(frames.csat.request).toBe('{"type":"csat_context_request"}');
  });

  it.each([['{"type":"connected","data":null}'], ['{"type":"connected","data":{}}']])(
    'ChatWidget_ShouldSendARequest_WhenConnectedCarriesADataMember %s',
    async (connected) => {
      const ws = await renderOnline(CONFIG, connected);

      expect(ws.sent).toEqual([frames.csat.request]);
    },
  );

  it('ChatWidget_ShouldSendARequestOnEveryConnected_WhenTheSocketReconnects', async () => {
    const ws = await renderOnline();

    deliver(ws, frames.csat.connected);

    expect(requestsSent(ws)).toBe(2);
  });

  it('ChatWidget_ShouldSendARequestOnTheSameSocket_WhenTheHintArrives', async () => {
    const ws = await renderOnline();
    ws.sent = [];

    deliver(ws, frames.csat.hint);

    expect(ws.sent).toEqual([frames.csat.request]);
    expect(FakeWebSocket.last).toBe(ws);
  });

  it('ChatWidget_ShouldSendARequestOnTheResumedSocket_WhenAStoredSessionResumes', async () => {
    const now = Date.now();
    saveStoredSession('t1', {
      sessionId: 'old',
      wsUrl: 'wss://x/ws/webchat/old',
      visitorId: 'v1',
      createdAt: now,
      lastActiveAt: now,
    });

    const ws = await renderOnline();

    expect(ws.url).toBe('wss://x/ws/webchat/old');
    expect(fetchCalls()).toHaveLength(0);
    expect(ws.sent).toEqual([frames.csat.request]);
  });

  it('ChatWidget_ShouldSendNoFurtherRequest_WhenNoAnswerArrives', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const ws = await renderOnline();
      act(() => {
        vi.advanceTimersByTime(120_000);
      });

      expect(requestsSent(ws)).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ChatWidget — Widget shows the panel only for a complete CSAT context (task 2.2)', () => {
  it('ChatWidget_ShouldShowNoPanelAndSendNoCapture_WhenTheServerAnswersTheNoneExample', async () => {
    const ws = await renderOnline();
    expect(ws.sent).toEqual([frames.csat.request]);

    deliver(ws, frames.csat.contextNone);

    expect(screen.queryByTestId('webchat-csat-panel')).toBeNull();
    expect(composer()).toBeInTheDocument();
    expect(captureCalls()).toHaveLength(0);
  });

  it('ChatWidget_ShouldShowNoPanel_WhenOnlyTheHintArrives', async () => {
    const ws = await renderOnline();

    deliver(ws, frames.csat.hint);

    expect(screen.queryByTestId('webchat-csat-panel')).toBeNull();
    expect(composer()).toBeInTheDocument();
  });

  it.each(['responseToken', 'surveyId', 'questionId', 'channel', 'queueName', 'conversationId'])(
    'ChatWidget_ShouldShowNoPanel_WhenTheContextHasNo %s',
    async (field) => {
      const ws = await renderOnline();
      const frame = JSON.parse(frames.csat.context) as { context: Record<string, unknown> };
      delete frame.context[field];

      deliver(ws, JSON.stringify(frame));

      expect(screen.queryByTestId('webchat-csat-panel')).toBeNull();
      expect(composer()).toBeInTheDocument();
      expect(captureCalls()).toHaveLength(0);
    },
  );

  it('ChatWidget_ShouldEchoTheFrameContext_WhenTheVisitorSubmitsFromASocketPanel', async () => {
    const ws = await renderOnline();
    // The visitor wrote after the close, so Platform opened a newer conversation: the context still names
    // conv-8f2a1c4e and is shown with no comparison ("Panel for a closed conversation after a newer one opened").
    fireEvent.change(composer()!, { target: { value: 'one more thing' } });
    fireEvent.keyDown(composer()!, { key: 'Enter' });
    expect(ws.sent).toEqual([
      frames.csat.request,
      JSON.stringify({ type: 'message', text: 'one more thing' }),
    ]);
    deliver(ws, frames.csat.context);

    fireEvent.click(screen.getByTestId('webchat-csat-star-5'));
    fireEvent.click(screen.getByTestId('webchat-csat-submit'));

    await waitFor(() =>
      expect(screen.getByTestId('webchat-csat-panel')).toHaveAttribute('data-csat-state', 'done'),
    );
    const calls = captureCalls();
    expect(calls).toHaveLength(1);
    const body = JSON.parse(String(calls[0]![1]?.body)) as Record<string, unknown>;
    expect(body).toMatchObject(FRAME_CONTEXT);
    expect(body['conversationId']).toBe('conv-8f2a1c4e');
    expect(body['rating']).toBe(5);
  });

  it('ChatWidget_ShouldKeepTheShownPanel_WhenAFrameForAnotherConversationArrives', async () => {
    const ws = await renderOnline();
    deliver(ws, frames.csat.context);
    fireEvent.click(screen.getByTestId('webchat-csat-star-3'));

    const other = JSON.parse(frames.csat.context) as { context: Record<string, unknown> };
    other.context['conversationId'] = 'conv-other';
    other.context['queueName'] = 'other-queue';
    deliver(ws, JSON.stringify(other));
    deliver(ws, frames.csat.context);
    deliver(ws, frames.csat.contextNone);

    expect(screen.getAllByTestId('webchat-csat-panel')).toHaveLength(1);
    expect(screen.getByTestId('webchat-csat-star-3')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByTestId('webchat-csat-submit'));
    await waitFor(() => expect(captureCalls()).toHaveLength(1));
    const body = JSON.parse(String(captureCalls()[0]![1]?.body)) as Record<string, unknown>;
    expect(body['conversationId']).toBe('conv-8f2a1c4e');
  });

  it('ChatWidget_ShouldShowTheComposer_WhenTheVisitorDismissesASocketPanel', async () => {
    const ws = await renderOnline();
    deliver(ws, frames.csat.context);

    fireEvent.click(screen.getByTestId('webchat-csat-dismiss'));

    expect(screen.queryByTestId('webchat-csat-panel')).toBeNull();
    expect(composer()).toBeInTheDocument();
    expect(captureCalls()).toHaveLength(0);
  });

  it('ChatWidget_ShouldKeepTheHostSuppliedPanel_WhenANullContextArrives', async () => {
    const hostCsat: CsatEmbedContext = { ...FRAME_CONTEXT, conversationId: 'conv-host' };
    const ws = await renderOnline({ ...CONFIG, csat: hostCsat });
    expect(screen.getByTestId('webchat-csat-panel')).toBeInTheDocument();

    deliver(ws, frames.csat.contextNone);
    deliver(ws, frames.csat.context);

    fireEvent.click(screen.getByTestId('webchat-csat-star-4'));
    fireEvent.click(screen.getByTestId('webchat-csat-submit'));
    await waitFor(() => expect(captureCalls()).toHaveLength(1));
    const body = JSON.parse(String(captureCalls()[0]![1]?.body)) as Record<string, unknown>;
    expect(body['conversationId']).toBe('conv-host');
  });
});

describe('App — the bridge open and close messages (task 2.2; spec audit round 2, F1 and missed P3)', () => {
  const HOST = 'https://shop.example.com';

  function post(type: string, payload?: unknown) {
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: HOST,
          data: { source: 'verbara-webchat-host', type, payload },
        }),
      );
    });
  }

  async function renderAppOnline(): Promise<FakeWebSocket> {
    window.history.replaceState(null, '', `/?tenantId=t1&hostOrigin=${encodeURIComponent(HOST)}`);
    vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
    const instance = await createWebchatI18n();
    render(
      <I18nextProvider i18n={instance}>
        <App />
      </I18nextProvider>,
    );
    post('init-config', CONFIG);
    await waitFor(() => expect(FakeWebSocket.last).not.toBeNull());
    const ws = FakeWebSocket.last!;
    act(() => {
      ws.readyState = 1;
      ws.onopen?.(new Event('open'));
      ws.onmessage?.(new MessageEvent('message', { data: frames.csat.connected }));
    });
    return ws;
  }

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('App_ShouldSendOneRequestPerOpen_WhenTheHostPageOpensTheWidget', async () => {
    const ws = await renderAppOnline();
    ws.sent = [];

    post('open');
    expect(ws.sent).toEqual([frames.csat.request]);

    post('close');
    post('open');
    expect(ws.sent).toEqual([frames.csat.request, frames.csat.request]);
  });

  it('App_ShouldSendNoRequestOnOpen_WhenTheSocketIsOffline', async () => {
    const ws = await renderAppOnline();
    ws.sent = [];
    ws.readyState = 3;

    post('open');

    expect(ws.sent).toEqual([]);
  });

  it('App_ShouldShowTheSamePanel_WhenTheChatWindowIsClosedAndOpenedAgain', async () => {
    const ws = await renderAppOnline();
    deliver(ws, frames.csat.context);
    fireEvent.change(screen.getByTestId('webchat-csat-comment'), {
      target: { value: 'half typed' },
    });
    const storedBefore = JSON.stringify({ ...localStorage });

    post('close');
    post('open');
    // Platform answers the reopen's request with the same context: a duplicate changes nothing.
    deliver(ws, frames.csat.context);

    expect(screen.getAllByTestId('webchat-csat-panel')).toHaveLength(1);
    expect(screen.getByTestId('webchat-csat-panel')).toHaveAttribute('data-csat-state', 'idle');
    expect(screen.getByTestId('webchat-csat-comment')).toHaveValue('half typed');
    expect(captureCalls()).toHaveLength(0);
    expect(JSON.stringify({ ...localStorage })).toBe(storedBefore);
  });
});
