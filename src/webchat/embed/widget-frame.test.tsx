import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getVirtualItems: () =>
      Array.from({ length: count }, (_, i) => ({ index: i, start: i * 80, size: 80 })),
    getTotalSize: () => count * 80,
    scrollToIndex: () => {},
    measureElement: () => {},
  }),
}));

import { render, screen, act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18next, { type i18n } from 'i18next';
import enWebchat from '../../../public/locales/en-US/webchat.json';
import esWebchat from '../../../public/locales/es-419/webchat.json';
import ptWebchat from '../../../public/locales/pt-BR/webchat.json';
import { App } from './app';
import { WidgetFrame } from './widget-frame';
import type { InitConfigPayload } from './chat-widget';
import frames from './transport/__fixtures__/ws-frames.json';

// The "Powered by Verbara" line (console-verbara-attribution, design D7). jsdom does no layout, so the
// viewport scenario is asserted here as WidgetFrame's class contract; the end-to-end check measures the boxes.

type Locale = 'en-US' | 'es-419' | 'pt-BR';
const LOCALES: readonly Locale[] = ['en-US', 'es-419', 'pt-BR'];
const HOST = 'https://shop.example.com';

class FakeWebSocket {
  static last: FakeWebSocket | null = null;
  readyState = 0;
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  readonly url: string;
  sent: string[] = [];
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

/** No fallback language: a key missing from the active locale renders raw and fails the assertion. */
async function createWebchatI18n(lng: Locale): Promise<i18n> {
  const instance = i18next.createInstance();
  await instance.init({
    lng,
    fallbackLng: false,
    resources: {
      'en-US': { webchat: enWebchat },
      'es-419': { webchat: esWebchat },
      'pt-BR': { webchat: ptWebchat },
    },
    ns: ['webchat'],
    defaultNS: 'webchat',
    interpolation: { escapeValue: false },
    react: { useSuspense: false },
  });
  return instance;
}

async function renderApp(lng: Locale = 'en-US') {
  const instance = await createWebchatI18n(lng);
  render(
    <I18nextProvider i18n={instance}>
      <App />
    </I18nextProvider>,
  );
}

function postInitConfig(payload: Partial<InitConfigPayload>) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: HOST,
        data: {
          source: 'verbara-webchat-host',
          type: 'init-config',
          payload: {
            tenantId: 't1',
            visitorId: 'v1',
            pageContext: { url: `${HOST}/cart`, title: 'Cart', referrer: '' },
            ...payload,
          },
        },
      }),
    );
  });
}

const VISITOR = { name: 'Jane', email: 'jane@example.com' };

const CSAT = {
  responseToken: 'tok',
  surveyId: 's1',
  questionId: 'q1',
  channel: 'webchat',
  queueName: 'support',
  conversationId: 'c1',
};

function poweredBy() {
  return screen.getByTestId('webchat-powered-by');
}

beforeEach(() => {
  window.history.replaceState(null, '', `/?tenantId=t1&hostOrigin=${encodeURIComponent(HOST)}`);
  vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
  FakeWebSocket.last = null;
  globalThis.WebSocket = FakeWebSocket as never;
  globalThis.fetch = vi.fn(
    async () =>
      new Response(JSON.stringify({ sessionId: 's1', wsUrl: 'wss://x/ws/y' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  ) as never;
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  document.documentElement.style.removeProperty('--vw-primary');
  document.documentElement.style.removeProperty('--vw-font');
  vi.restoreAllMocks();
});

describe('WidgetFrame — the line stays inside the widget viewport', () => {
  it('WidgetFrame_ShouldKeepTheLineInAShrinkFreeLastFooter_WhenAnyStateRenders', async () => {
    await renderApp();
    const footer = poweredBy().parentElement as HTMLElement;
    const root = footer.parentElement as HTMLElement;
    const content = root.firstElementChild as HTMLElement;

    expect(root).toHaveClass('flex', 'h-full', 'flex-col');
    expect(root.lastElementChild).toBe(footer);
    expect(footer).toHaveClass('shrink-0');
    expect(content).not.toBe(footer);
    expect(content).toHaveClass('flex', 'flex-col', 'flex-1', 'min-h-0', 'overflow-y-auto');
    expect(content).toContainElement(screen.getByTestId('webchat-embed-loading'));
  });

  it('WidgetFrame_ShouldFillTheContentRegion_WhenTheLoadingStateRenders', async () => {
    await renderApp();
    const loading = screen.getByTestId('webchat-embed-loading');
    expect(loading).not.toHaveClass('h-screen');
    expect(loading).toHaveClass('h-full');
  });
});

describe('WidgetFrame — every widget state shows the line', () => {
  it('App_ShouldShowTheLineAndKeepTheLoadingMarker_WhenNoInitConfigHasArrived', async () => {
    await renderApp();
    expect(screen.getByTestId('webchat-embed-loading')).toBeInTheDocument();
    expect(poweredBy()).toHaveTextContent('Powered by Verbara');
  });

  it('App_ShouldShowTheLine_WhenThePreChatFormRenders', async () => {
    await renderApp();
    postInitConfig({});
    expect(screen.queryByTestId('webchat-embed-loading')).toBeNull();
    expect(screen.getByRole('button', { name: enWebchat.preChat.submit })).toBeInTheDocument();
    expect(poweredBy()).toHaveTextContent('Powered by Verbara');
  });

  it('App_ShouldShowTheLine_WhenTheConversationRenders', async () => {
    await renderApp();
    postInitConfig({ visitor: VISITOR });
    expect(screen.getByTestId('webchat-sound-toggle')).toBeInTheDocument();
    expect(screen.queryByTestId('webchat-csat-panel')).toBeNull();
    expect(poweredBy()).toHaveTextContent('Powered by Verbara');
  });

  it('App_ShouldShowTheLine_WhenTheSurveyRenders', async () => {
    await renderApp();
    postInitConfig({ visitor: VISITOR, csat: CSAT });
    expect(screen.getByTestId('webchat-csat-panel')).toBeInTheDocument();
    expect(poweredBy()).toHaveTextContent('Powered by Verbara');
  });

  // csat-reaches-the-customer task 2.2: the host-supplied path still captures and keeps its thank-you.
  it('App_ShouldShowTheThankYou_WhenAHostSuppliedSurveyIsSubmitted', async () => {
    const capture = vi.fn(async () => new Response(null, { status: 202 }));
    const session = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: unknown, init?: RequestInit) =>
      String(input).includes('/csat/responses/webchat')
        ? capture()
        : session(input as string, init),
    ) as never;
    await renderApp();
    postInitConfig({ visitor: VISITOR, csat: CSAT });

    fireEvent.click(screen.getByTestId('webchat-csat-star-5'));
    fireEvent.click(screen.getByTestId('webchat-csat-submit'));

    await waitFor(() =>
      expect(screen.getByTestId('webchat-csat-panel')).toHaveAttribute('data-csat-state', 'done'),
    );
    expect(screen.getByTestId('webchat-csat-thankyou')).toBeVisible();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(poweredBy()).toHaveTextContent('Powered by Verbara');
  });

  it('App_ShouldKeepTheLineVisible_WhenTheWidgetIsThemed', async () => {
    await renderApp();
    postInitConfig({ theme: { primaryColor: '#ff0000', fontFamily: 'Comic Sans MS' } });
    expect(document.documentElement.style.getPropertyValue('--vw-primary')).toBe('#ff0000');
    expect(poweredBy()).toBeVisible();
    expect(poweredBy()).toHaveTextContent('Powered by Verbara');
  });
});

describe('WidgetFrame — the line in each locale', () => {
  const FILES: Record<Locale, typeof enWebchat> = {
    'en-US': enWebchat,
    'es-419': esWebchat,
    'pt-BR': ptWebchat,
  };

  it.each(LOCALES)('App_ShouldShowPoweredByVerbara_WhenTheLocaleIs %s', async (lng) => {
    await renderApp(lng);
    expect(FILES[lng].branding.poweredBy).toBe('Powered by Verbara');
    expect(poweredBy()).toHaveTextContent(/^Powered by Verbara$/);
  });
});

describe('WidgetFrame — no locale bundle rewords the line', () => {
  // "No runtime input removes the attribution": the widget loads its bundle over HTTP at runtime, so a
  // missing bundle must not show a raw key and an edited one must not reword the line.
  async function renderFrameWith(webchat: Record<string, unknown>) {
    const instance = i18next.createInstance();
    await instance.init({
      lng: 'en-US',
      fallbackLng: false,
      resources: { 'en-US': { webchat } },
      ns: ['webchat'],
      defaultNS: 'webchat',
      react: { useSuspense: false },
    });
    render(
      <I18nextProvider i18n={instance}>
        <WidgetFrame>
          <div />
        </WidgetFrame>
      </I18nextProvider>,
    );
  }

  it('WidgetFrame_ShouldShowPoweredByVerbara_WhenNoLocaleBundleIsLoaded', async () => {
    await renderFrameWith({});
    expect(poweredBy()).toHaveTextContent(/^Powered by Verbara$/);
  });

  it('WidgetFrame_ShouldShowPoweredByVerbara_WhenTheBundleRewordsTheLine', async () => {
    await renderFrameWith({ branding: { poweredBy: 'Powered by Acme' } });
    expect(poweredBy()).toHaveTextContent(/^Powered by Verbara$/);
  });
});

// csat-reaches-the-customer task 2.3 (design W-settled; spec audit round 1, F1 and missed P2): the settled record
// gates only the offer of a context, never the render, so a submit keeps its thank-you until the visitor closes it.
describe('ChatWidget — Panel is not offered again for a settled conversation (task 2.3)', () => {
  const CAPTURE_PATH = '/csat/responses/webchat';
  const SETTLED_KEY = 'verbara-webchat-csat-settled:t1:v1';
  const FRAME_TOKEN = (JSON.parse(frames.csat.context) as { context: { responseToken: string } })
    .context.responseToken;

  function routeCapture() {
    const session = globalThis.fetch;
    const capture = vi.fn(async () => new Response(null, { status: 202 }));
    globalThis.fetch = vi.fn(async (input: unknown, init?: RequestInit) =>
      String(input).includes(CAPTURE_PATH) ? capture() : session(input as string, init),
    ) as never;
    return capture;
  }

  /** App with the init config, its socket brought online with the fixture `connected`. */
  async function renderAppOnline(payload: Partial<InitConfigPayload> = {}) {
    await renderApp();
    postInitConfig({ visitor: VISITOR, ...payload });
    await waitFor(() => expect(FakeWebSocket.last).not.toBeNull());
    const ws = FakeWebSocket.last!;
    act(() => {
      ws.readyState = 1;
      ws.onopen?.(new Event('open'));
      ws.onmessage?.(new MessageEvent('message', { data: frames.csat.connected }));
    });
    return ws;
  }

  function deliver(ws: FakeWebSocket, data: string) {
    act(() => {
      ws.onmessage?.(new MessageEvent('message', { data }));
    });
  }

  function storageSnapshot(): string {
    return JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
  }

  function storedValues(): string[] {
    return [...Object.values({ ...localStorage }), ...Object.values({ ...sessionStorage })];
  }

  async function submitFiveStars() {
    fireEvent.click(screen.getByTestId('webchat-csat-star-5'));
    fireEvent.click(screen.getByTestId('webchat-csat-submit'));
    await waitFor(() =>
      expect(screen.getByTestId('webchat-csat-panel')).toHaveAttribute('data-csat-state', 'done'),
    );
  }

  it('ChatWidget_ShouldKeepTheThankYouUntilClosed_WhenTheSubmitSettlesTheConversation', async () => {
    const capture = routeCapture();
    const ws = await renderAppOnline();
    deliver(ws, frames.csat.context);

    await submitFiveStars();

    // The record is written at once, and the same panel stays mounted in its done state, also through a later
    // render of the widget (an agent reply arrives while the thank-you shows).
    expect(JSON.parse(localStorage.getItem(SETTLED_KEY) ?? '[]')).toEqual(['conv-8f2a1c4e']);
    deliver(ws, frames.server.agentTextReply);
    expect(screen.getByText('agent reply wcl71c00d.c2.1.1.')).toBeInTheDocument();
    expect(screen.getByTestId('webchat-csat-panel')).toHaveAttribute('data-csat-state', 'done');
    expect(screen.getByTestId('webchat-csat-thankyou')).toBeVisible();
    expect(capture).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('webchat-csat-close'));

    expect(screen.queryByTestId('webchat-csat-panel')).toBeNull();
    expect(screen.getByPlaceholderText(enWebchat.composer.placeholder)).toBeInTheDocument();
  });

  it('ChatWidget_ShouldOfferNoPanel_WhenTheSubmittedConversationsContextArrivesAfterAReload', async () => {
    const capture = routeCapture();
    const first = await renderAppOnline();
    deliver(first, frames.csat.context);
    await submitFiveStars();
    cleanup();

    // The reload: a new widget over the same storage, the stored session resumed.
    FakeWebSocket.last = null;
    const ws = await renderAppOnline();
    deliver(ws, frames.csat.context);

    expect(screen.queryByTestId('webchat-csat-panel')).toBeNull();
    expect(screen.getByPlaceholderText(enWebchat.composer.placeholder)).toBeInTheDocument();
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('ChatWidget_ShouldOfferNoPanel_WhenTheDismissedConversationsContextArrivesAfterAReconnect', async () => {
    const ws = await renderAppOnline();
    deliver(ws, frames.csat.context);
    fireEvent.click(screen.getByTestId('webchat-csat-dismiss'));

    deliver(ws, frames.csat.connected);
    deliver(ws, frames.csat.context);

    expect(screen.queryByTestId('webchat-csat-panel')).toBeNull();
    expect(JSON.parse(localStorage.getItem(SETTLED_KEY) ?? '[]')).toEqual(['conv-8f2a1c4e']);
  });

  it('ChatWidget_ShouldNotSeedAHostSuppliedPanel_WhenItsConversationIsSettled', async () => {
    localStorage.setItem(SETTLED_KEY, JSON.stringify(['c1']));

    await renderAppOnline({ csat: CSAT });

    expect(screen.queryByTestId('webchat-csat-panel')).toBeNull();
  });

  it('ChatWidget_ShouldWriteNoSettledRecordToStorage_WhenTheTabIsAGuest', async () => {
    const ws = await renderAppOnline({ guest: true });
    deliver(ws, frames.csat.context);
    expect(screen.getByTestId('webchat-csat-panel')).toBeInTheDocument();
    const before = storageSnapshot();

    fireEvent.click(screen.getByTestId('webchat-csat-dismiss'));
    deliver(ws, frames.csat.context);

    expect(screen.queryByTestId('webchat-csat-panel')).toBeNull();
    expect(storageSnapshot()).toBe(before);
  });

  it('ChatWidget_ShouldKeepTheCaptureTokenOutOfStorage_WhenTheVisitorSubmits', async () => {
    const capture = routeCapture();
    const ws = await renderAppOnline();
    deliver(ws, frames.csat.context);

    await submitFiveStars();
    fireEvent.click(screen.getByTestId('webchat-csat-close'));

    expect(capture).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(SETTLED_KEY)).not.toBeNull();
    expect(storedValues().filter((v) => v.includes(FRAME_TOKEN))).toEqual([]);
    // The capture POST is the only request that carries the token: no socket frame, no other fetch, no rendered text.
    expect(ws.sent.filter((frame) => frame.includes(FRAME_TOKEN))).toEqual([]);
    const otherRequests = vi
      .mocked(globalThis.fetch)
      .mock.calls.filter(([input]) => !String(input).includes(CAPTURE_PATH));
    expect(otherRequests.filter((call) => JSON.stringify(call).includes(FRAME_TOKEN))).toEqual([]);
    expect(document.body.textContent ?? '').not.toContain(FRAME_TOKEN);
  });

  it('ChatWidget_ShouldEvictTheOldestId_WhenA21stConversationIsSettled', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => `conv-old-${i + 1}`);
    localStorage.setItem(SETTLED_KEY, JSON.stringify(twenty));
    const ws = await renderAppOnline();
    deliver(ws, frames.csat.context);

    fireEvent.click(screen.getByTestId('webchat-csat-dismiss'));

    expect(JSON.parse(localStorage.getItem(SETTLED_KEY) ?? '[]')).toEqual([
      ...twenty.slice(1),
      'conv-8f2a1c4e',
    ]);
    // The evicted id is no longer settled, so its context is offered again (the cost the cap has, spec audit F3).
    const evicted = JSON.parse(frames.csat.context) as { context: Record<string, unknown> };
    evicted.context['conversationId'] = 'conv-old-1';
    deliver(ws, JSON.stringify(evicted));
    expect(screen.getByTestId('webchat-csat-panel')).toBeInTheDocument();
  });
});
