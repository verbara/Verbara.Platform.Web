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
import { render, screen, act, cleanup, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18next, { type i18n } from 'i18next';
import enWebchat from '../../../public/locales/en-US/webchat.json';
import { ChatWidget, type InitConfigPayload } from './chat-widget';
import frames from './transport/__fixtures__/ws-frames.json';

/**
 * The CSAT panel over the visitor socket (csat-reaches-the-customer, Web child, task 2.1 regression). The panel
 * belongs at the end of the conversation: a widget initialized without `csat` shows it only when Platform answers
 * a `csat_context` frame with a complete context, and shows the composer while the conversation is open. Frames
 * are the host fixtures copied verbatim into `transport/__fixtures__/ws-frames.json` (`csat` key).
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

/** Renders a widget with no host-supplied `csat` and brings its socket online with the fixture `connected`. */
async function renderOnline(): Promise<FakeWebSocket> {
  const instance = await createWebchatI18n();
  render(
    <I18nextProvider i18n={instance}>
      <ChatWidget config={CONFIG} onUnreadChange={vi.fn()} />
    </I18nextProvider>,
  );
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

function composer() {
  return screen.queryByPlaceholderText(enWebchat.composer.placeholder);
}

beforeEach(() => {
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
  vi.restoreAllMocks();
});

describe('ChatWidget — CSAT panel over the socket (regression, task 2.1)', () => {
  // Red on the unfixed widget, which renders the panel from `config.csat` only and ignores `csat_context`.
  // `it.fails` keeps CI green until task 2.2 wires the frame into the widget; 2.2 turns it into `it`.
  it.fails(
    'ChatWidget_ShouldShowThePanel_WhenACsatContextFrameArrivesWithoutAHostCsat',
    async () => {
      const ws = await renderOnline();
      expect(screen.queryByTestId('webchat-csat-panel')).toBeNull();

      deliver(ws, frames.csat.context);

      expect(screen.getByTestId('webchat-csat-panel')).toBeInTheDocument();
    },
  );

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
