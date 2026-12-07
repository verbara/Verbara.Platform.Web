import { useState, useEffect, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { PreChatForm } from './pre-chat-form';
import { Composer } from './composer';
import { CsatPanel } from './csat-panel';
import { MessageList } from './message-list';
import { StatusBanner, type Status } from './status-banner';
import {
  createSession,
  CreateSessionError,
  isChatUnavailable,
  type ChatMessage,
} from './transport/session-api';
import { createWsClient, type WsClient } from './transport/ws-client';
import {
  MAX_ATTACH_ATTEMPTS,
  clearStoredSession,
  loadStoredSession,
  saveStoredSession,
  touchStoredSession,
  type StoredSession,
} from './transport/session-store';
import {
  csatContextRequestFrame,
  messageFrame,
  readAgentMessage,
  readCsatContext,
  readCsatRequested,
  type ServerFrame,
} from './transport/ws-protocol';
import { createOfflineQueue, settleVisitorQueues } from './transport/offline-queue';
import { loadCachedMessages, saveCachedMessages } from './message-cache';
import { loadSettled, saveSettled, withSettled } from './csat-settled';
import { playNotificationSound, loadSoundPreference, setSoundEnabled } from './notifications';
import { breadcrumb } from './sentry-breadcrumbs';
import { embedApiBase, embedWsUrl, postToHost } from './origins';

/**
 * Server-issued CSAT survey context threaded through the embed session config.
 * These six fields are minted host-side (the `responseToken` is an opaque,
 * signed capture token) and passed opaquely to the rating panel — the panel
 * itself owns only `rating`, `comment`, and `capturedAt` (csat-runner 2.2).
 * When absent the panel is not offered.
 */
export interface CsatEmbedContext {
  responseToken: string;
  surveyId: string;
  questionId: string;
  channel: string;
  queueName: string;
  conversationId: string;
}

export interface InitConfigPayload {
  tenantId: string;
  apiBase?: string;
  visitorId: string;
  visitor?: { name?: string; email?: string };
  pageContext: { url: string; title: string; referrer: string };
  greeting?: string;
  theme?: { primaryColor?: string; fontFamily?: string };
  /** Optional CSAT survey context (server-issued); enables the rating panel. */
  csat?: CsatEmbedContext;
  /** The token the site signed, held in memory only. A later `set-visitor` replaces it (see `App`). */
  identityToken?: string;
  /** The SDK ended a running widget and asks for the next session now, without the pre-chat form. */
  startSession?: boolean;
  /**
   * This tab has no customer of its own while the browser has one, and `visitorId` is this frame's alone. What this
   * frame's storage holds is that customer's: a guest keeps its chat in memory and leaves that storage as it is.
   */
  guest?: boolean;
}

interface Props {
  readonly config: InitConfigPayload;
  /** The site's current token. A change is used by the next session create and leaves the live session alone. */
  readonly identityToken?: string | null;
  readonly onUnreadChange: (n: number) => void;
  /**
   * Counts the host page's bridge `open` messages (see `App`). Each change while the socket is online asks Platform
   * for the CSAT context of a closed conversation (design W-request, trigger 3).
   */
  readonly openCount?: number;
}

/**
 * The settled record of design W-settled: the conversations whose panel this visitor submitted or dismissed. A guest
 * keeps it in `memory` only, as its chat; any other visitor in this frame's storage, under tenant and visitor id.
 */
function isSettled(config: InitConfigPayload, memory: readonly string[], conversationId: string) {
  return config.guest
    ? memory.includes(conversationId)
    : loadSettled(config.tenantId, config.visitorId).includes(conversationId);
}

/** The context the host page supplied at init, unless its conversation is settled. */
function offeredHostCsat(config: InitConfigPayload, memory: readonly string[]) {
  return config.csat && !isSettled(config, memory, config.csat.conversationId) ? config.csat : null;
}

/** The close reason Platform gives a socket whose session it no longer knows (WebChatEndpoints.HandleWebSocket). */
const SESSION_EXPIRED_REASON = 'Session expired';

/** Delay before the next try after a refused session create: doubling from 2 s, at most 30 s, never sooner than
 * Platform's `Retry-After` (its session limit is per tenant and address, one-minute windows). */
function createRetryDelayMs(failures: number, err: unknown): number {
  const backoff = Math.min(2_000 * 2 ** failures, 30_000);
  const hinted = err instanceof CreateSessionError ? (err.retryAfterMs ?? 0) : 0;
  return Math.min(Math.max(backoff, hinted), 60_000);
}

export function ChatWidget({ config, identityToken, onUnreadChange, openCount = 0 }: Props) {
  const { t } = useTranslation('webchat');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<Status>('connecting');
  // Mirror `status` into a ref so long-lived WS callbacks (created once per socket
  // by ensureSession) read the *current* status instead of the value
  // captured at callback-creation time — fixes a stale closure that prevented
  // recovery from the 'timeout' state on an incoming message.
  const statusRef = useRef<Status>(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  const [profile, setProfile] = useState<{ name?: string; email?: string } | null>(
    config.visitor?.name && config.visitor?.email
      ? config.visitor
      : config.startSession
        ? (config.visitor ?? {})
        : null,
  );
  const identityTokenRef = useRef(identityToken);
  useEffect(() => {
    identityTokenRef.current = identityToken;
  }, [identityToken]);
  // The session machinery lives in refs: one socket per widget, whatever React re-renders.
  const clientRef = useRef<WsClient | null>(null);
  // The session the socket in clientRef belongs to (another tab may have stored a different one since).
  const sessionIdRef = useRef<string | null>(null);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const createFailuresRef = useRef(0);
  // Set when Platform says the tenant has no active WebChat channel: no further session is tried in this page load.
  const unavailableRef = useRef(false);
  const mountedRef = useRef(false);
  const profileRef = useRef(profile);
  const onUnreadChangeRef = useRef(onUnreadChange);
  useEffect(() => {
    onUnreadChangeRef.current = onUnreadChange;
  }, [onUnreadChange]);
  const [soundOn, setSoundOn] = useState(() => loadSoundPreference());
  // A guest's settled record (design W-settled): React state only, never browser storage. The ref is the copy the
  // socket's frame handler reads; both change together in settleCsat.
  const [guestSettled, setGuestSettled] = useState<string[]>([]);
  const guestSettledRef = useRef(guestSettled);
  // The one context the rating panel is shown for (design W-panel): seeded from the host-supplied `config.csat`,
  // replaced by a complete `csat_context` frame while no panel is shown, back to null only through the panel's
  // `onDismiss`. The settled record gates only these offers; the render condition is `csatContext !== null`.
  const [csatContext, setCsatContext] = useState<CsatEmbedContext | null>(() =>
    offeredHostCsat(config, []),
  );
  const csatContextRef = useRef(csatContext);
  useEffect(() => {
    csatContextRef.current = csatContext;
  }, [csatContext]);
  // A new host-supplied context is offered when no panel is shown, as a frame's would be.
  const [seededCsat, setSeededCsat] = useState(config.csat);
  if (seededCsat !== config.csat) {
    setSeededCsat(config.csat);
    if (csatContext === null) {
      const offered = offeredHostCsat(config, guestSettled);
      if (offered) setCsatContext(offered);
    }
  }
  // The API and the socket stay on this frame's own origin, whatever the host page passes (#426).
  const apiBase = embedApiBase(config.apiBase, location.origin);

  const TIMEOUT_MS = 5 * 60 * 1000;
  const lastAgentActivityRef = useRef<number | null>(null);

  // The first effect of the widget, so it runs before the effect below that creates the session, and so before any
  // queue is read.
  useEffect(() => {
    if (!config.guest) settleVisitorQueues(config.tenantId, config.visitorId);
  }, [config.tenantId, config.visitorId, config.guest]);

  // Initialize agent-activity timestamp on first mount.
  useEffect(() => {
    lastAgentActivityRef.current = Date.now();
  }, []);

  // Hydrate cached messages once profile is known (returning visitor).
  // Defer setMessages to a microtask so it's not synchronous within the effect body.
  useEffect(() => {
    if (profile && messages.length === 0) {
      const cached = loadCachedMessages(config.tenantId, config.visitorId);
      if (cached.length > 0) {
        queueMicrotask(() => setMessages(cached));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  // Persist on every messages update
  useEffect(() => {
    if (profile && !config.guest) {
      saveCachedMessages(config.tenantId, config.visitorId, messages);
    }
  }, [messages, profile, config.tenantId, config.visitorId, config.guest]);

  useEffect(() => {
    if (!profile) return;
    const interval = setInterval(() => {
      if (
        Date.now() - (lastAgentActivityRef.current ?? Date.now()) > TIMEOUT_MS &&
        status !== 'timeout' &&
        status !== 'unavailable'
      ) {
        setStatus('timeout');
        breadcrumb('timeout');
      }
    }, 30_000);
    return () => clearInterval(interval);
  }, [profile, status, TIMEOUT_MS]);

  /**
   * Gives the visitor a live session (#426): resumes the stored one when Platform can still know it, else creates
   * one. Runs at most once at a time; a second call while one is running (React StrictMode runs effects twice)
   * joins it. A stored session whose socket Platform refuses is dropped and replaced by a new one.
   */
  const ensureSession = useCallback((): Promise<void> => {
    const { tenantId, visitorId } = config;

    function connect(session: StoredSession, isNew: boolean): void {
      const queue = createOfflineQueue(tenantId, visitorId);
      let connectedCount = 0;
      // Closes in a row without Platform confirming the socket in between. Platform refuses an unknown session
      // before the upgrade, which the page sees only as a socket that closes unopened.
      let failures = 0;
      const client: WsClient = createWsClient({
        url: session.wsUrl,
        // An open socket is not yet a live session: Platform accepts the upgrade first and then attaches the
        // session, closing with "Session expired" when it cannot. Its `connected` frame is the confirmation.
        onOpen: () => {},
        onMessage: (frame: ServerFrame) => {
          if (clientRef.current !== client) return;
          if (frame.type === 'connected') {
            connectedCount++;
            failures = 0;
            setStatus('online');
            touchStoredSession(tenantId, session.sessionId);
            for (const m of queue.drain()) {
              client.send(messageFrame(m.text));
            }
            // After the drain (design W-request, trigger 2): a resumed session reaches Platform this way too.
            client.send(csatContextRequestFrame());
            if (connectedCount > 1) {
              breadcrumb('reconnected');
            }
            return;
          }
          if (readCsatRequested(frame)) {
            // The hint carries no token and shows nothing: it only says the context can be asked for (trigger 1).
            client.send(csatContextRequestFrame());
            return;
          }
          const answer = readCsatContext(frame);
          if (answer) {
            // A null or incomplete context shows nothing, and a shown panel is never replaced or hidden by a frame.
            const offered = answer.context;
            if (
              offered &&
              csatContextRef.current === null &&
              !isSettled(config, guestSettledRef.current, offered.conversationId)
            ) {
              csatContextRef.current = offered;
              setCsatContext(offered);
            }
            return;
          }
          // Platform sends `connected` on accept and `message` per agent reply; only a reply renders.
          const reply = readAgentMessage(frame);
          if (!reply) return;
          // Platform's frame carries no id or timestamp, so the widget stamps its own.
          const incoming: ChatMessage = {
            id: crypto.randomUUID(),
            text: reply.text,
            from: 'agent',
            timestamp: new Date().toISOString(),
            ...(reply.attachments ? { attachments: reply.attachments } : {}),
          };
          setMessages((prev) => [...prev, incoming]);
          onUnreadChangeRef.current(1);
          playNotificationSound();
          lastAgentActivityRef.current = Date.now();
          breadcrumb('message-received');
          if (statusRef.current === 'timeout') setStatus('online');
        },
        onClose: (reason) => {
          if (clientRef.current !== client) return;
          failures++;
          if (reason === SESSION_EXPIRED_REASON || failures >= MAX_ATTACH_ATTEMPTS) {
            // A dead session: stop reconnecting to it and start a new one.
            clientRef.current = null;
            client.disconnect();
            clearStoredSession(tenantId, session.sessionId);
            breadcrumb('session-abandoned', { sessionId: session.sessionId, reason });
            setStatus('connecting');
            void start();
            return;
          }
          setStatus('reconnecting');
        },
      });
      clientRef.current = client;
      sessionIdRef.current = session.sessionId;
      client.connect();

      if (isNew && config.greeting) {
        const greeting: ChatMessage = {
          id: 'greeting',
          text: config.greeting,
          from: 'agent',
          timestamp: new Date().toISOString(),
        };
        setMessages((prev) => (prev.some((m) => m.id === 'greeting') ? prev : [...prev, greeting]));
      }
    }

    async function run(): Promise<void> {
      // Let a StrictMode remount run its cleanup and setup before deciding anything.
      await Promise.resolve();
      if (!mountedRef.current || clientRef.current || unavailableRef.current) return;

      const stored = loadStoredSession(tenantId, visitorId);
      const token = identityTokenRef.current;
      // A tab holding a token does not resume a session created without one: it would never reach Platform.
      if (stored && (stored.createdWithToken || !token?.trim())) {
        breadcrumb('session-resumed', { sessionId: stored.sessionId });
        connect(stored, false);
        return;
      }

      try {
        const created = await createSession({
          apiBase,
          tenantId,
          visitorId,
          profile: profileRef.current ?? {},
          pageContext: config.pageContext,
          identityToken: token,
        });
        // Reported whatever happens next here: the session exists on Platform either way.
        postToHost('session-identity', {
          identityLevel: created.identityLevel,
          ...(created.identityTokenRefusal
            ? { identityTokenRefusal: created.identityTokenRefusal }
            : {}),
        });
        if (!mountedRef.current) return;
        createFailuresRef.current = 0;
        const now = Date.now();
        const session: StoredSession = {
          sessionId: created.sessionId,
          wsUrl: embedWsUrl(created.wsUrl, location.origin),
          visitorId,
          createdAt: now,
          lastActiveAt: now,
          ...(token?.trim() ? { createdWithToken: true } : {}),
        };
        if (!config.guest) saveStoredSession(tenantId, session);
        breadcrumb('session-created', { sessionId: session.sessionId });
        setStatus('connecting');
        connect(session, true);
      } catch (err) {
        if (!mountedRef.current) return;
        if (isChatUnavailable(err)) {
          // Terminal: what the visitor typed cannot be delivered, so it is not kept for a later session.
          unavailableRef.current = true;
          createOfflineQueue(tenantId, visitorId).clear();
          breadcrumb('session-unavailable');
          setStatus('unavailable');
          return;
        }
        // Visible, but the composer stays usable: what the visitor types waits in the queue for the session.
        setStatus('error');
        const delay = createRetryDelayMs(createFailuresRef.current, err);
        createFailuresRef.current++;
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          void start();
        }, delay);
      }
    }

    function start(): Promise<void> {
      if (inFlightRef.current) return inFlightRef.current;
      const running = run().finally(() => {
        if (inFlightRef.current === running) inFlightRef.current = null;
      });
      inFlightRef.current = running;
      return running;
    }

    return start();
  }, [apiBase, config]);

  // The widget mounts when the visitor first opens the bubble. A visitor the site identifies, or one who filled
  // the form on an earlier page, has a profile already and gets their session now.
  useEffect(() => {
    mountedRef.current = true;
    if (profileRef.current) void ensureSession();
    return () => {
      mountedRef.current = false;
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      const client = clientRef.current;
      clientRef.current = null;
      client?.disconnect();
    };
  }, [ensureSession]);

  // Trigger 3 of design W-request: each bridge `open` the host page sends asks once, when the socket is online.
  const handledOpenRef = useRef(openCount);
  useEffect(() => {
    if (handledOpenRef.current === openCount) return;
    handledOpenRef.current = openCount;
    const client = clientRef.current;
    if (client?.isConnected()) client.send(csatContextRequestFrame());
  }, [openCount]);

  const handlePreChatSubmit = useCallback(
    async (values: { name: string; email: string }) => {
      profileRef.current = values;
      setProfile(values);
      postToHost('visitor-updated', values);
      await ensureSession();
    },
    [ensureSession],
  );

  const handleSend = useCallback(
    (text: string) => {
      const queue = createOfflineQueue(config.tenantId, config.visitorId);
      const msg: ChatMessage = {
        id: crypto.randomUUID(),
        text,
        from: 'visitor',
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, msg]);
      const ok = clientRef.current?.send(messageFrame(text)) ?? false;
      if (ok) {
        if (sessionIdRef.current) touchStoredSession(config.tenantId, sessionIdRef.current);
      } else {
        queue.push({ id: msg.id, text, timestamp: msg.timestamp });
      }
      breadcrumb('message-sent');
      postToHost('message-sent', { text });
    },
    [config.tenantId, config.visitorId],
  );

  // Settling writes the record and leaves the panel as it is (design W-settled); a second call writes nothing new.
  function settleCsat(conversationId: string): void {
    if (config.guest) {
      const next = withSettled(guestSettledRef.current, conversationId);
      guestSettledRef.current = next;
      setGuestSettled(next);
    } else {
      saveSettled(config.tenantId, config.visitorId, conversationId);
    }
  }

  if (!profile) {
    return <PreChatForm defaultValues={config.visitor} onSubmit={handlePreChatSubmit} />;
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between border-b px-3 py-2 text-sm font-medium">
        <span>{t('preChat.title')}</span>
        <button
          type="button"
          aria-label={soundOn ? t('settings.soundOff') : t('settings.soundOn')}
          onClick={() => {
            const next = !soundOn;
            setSoundOn(next);
            setSoundEnabled(next);
          }}
          className="text-xs"
          data-testid="webchat-sound-toggle"
        >
          {soundOn ? '🔔' : '🔕'}
        </button>
      </header>
      <StatusBanner status={status} />
      <MessageList messages={messages} />
      {csatContext !== null ? (
        <div className="border-t">
          <CsatPanel
            key={csatContext.conversationId}
            context={csatContext}
            apiBase={apiBase}
            onSubmitted={() => settleCsat(csatContext.conversationId)}
            onDismiss={() => {
              settleCsat(csatContext.conversationId);
              csatContextRef.current = null;
              setCsatContext(null);
            }}
          />
        </div>
      ) : (
        <Composer
          disabled={status === 'offline' || status === 'unavailable'}
          onSend={handleSend}
          shouldFocus
        />
      )}
    </div>
  );
}
