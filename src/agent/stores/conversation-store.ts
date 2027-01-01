import { create } from 'zustand';
import { onSseEvent } from '@/core/hooks/use-sse';
import {
  registerActiveWorkSource,
  type ActiveWorkSource,
} from '@/core/session/active-work-registry';
import { registerSessionWorkReset } from '@/core/session/session-work';
import { useVoiceCallStore } from '@/core/stores/voice-call-store';
import { useAgentAiStore } from '@/core/stores/agent-ai-store';
import { senderOf } from '@/core/api/platform-message';
import { refreshConversationHistory } from './history-refresh';
import {
  ENDED_CONVERSATION_STATES,
  type ConversationState as ServerConversationState,
} from '@/core/api/conversation-state';

export interface Conversation {
  id: string;
  contactId: string;
  contactName: string;
  channel: string;
  queueName: string;
  state:
    | 'offered'
    | 'active'
    | 'on_hold'
    | 'consulting'
    | 'queued'
    | 'waiting_for_customer'
    | 'snoozed'
    | 'wrap_up';
  lastMessage: string;
  lastMessageAt: string;
  unread: boolean;
  assignedAt: string;
  metadata?: Record<string, string>;
}

export interface Message {
  id: string;
  conversationId: string;
  sender: 'agent' | 'customer' | 'system';
  senderName: string;
  /** The stored sender id (`/history` `senderId`): compared, never shown. A live row has none. */
  senderId?: string;
  text: string;
  /**
   * A live row whose text is not known yet: the stream's `text` is the channel name for a customer or
   * agent message, so the row waits for the `/history` read that replaces it by id.
   */
  pending?: true;
  timestamp: string;
  status?: 'sending' | 'sent' | 'delivered' | 'read' | 'failed';
  type: 'text' | 'image' | 'file' | 'system';
  metadata?: Record<string, unknown>;
}

export type ConversationFilter = 'active' | 'waiting' | 'wrapup';

interface ConversationState {
  conversations: Record<string, Conversation>;
  messages: Record<string, Message[]>;
  selectedId: string | null;
  filter: ConversationFilter;
  select: (id: string) => void;
  setFilter: (f: ConversationFilter) => void;
  upsertConversation: (conv: Conversation) => void;
  /**
   * Folds a conversation loaded from `GET /api/v1/conversations` into the store. Platform's REST
   * record carries no contact name, queue name, last message or unread flag, so it never replaces
   * those once an SSE event has filled them; its state, channel, contact and time do win.
   */
  mergeFromRest: (conv: Conversation) => void;
  removeConversation: (id: string) => void;
  /**
   * The live path and the composer: appends, unless a row with the same id is already held (W8). A live
   * row is incomplete, so it never overwrites what a `/history` page supplied.
   */
  addMessage: (convId: string, message: Message) => void;
  /**
   * The `/history` path: a union by id, where a served row replaces the held row of its id, ordered by
   * time, so an older page lands above and a live row stays at its time (W8).
   */
  mergeMessages: (convId: string, messages: Message[]) => void;
  /**
   * The composer's reply could not be sent: its row stays, marked `failed`, and comes back if a history
   * read ended it meanwhile, so the agent's text is not lost. A conversation no longer held gets nothing.
   */
  markSendFailed: (convId: string, message: Message) => void;
  markRead: (convId: string) => void;
  filteredConversations: () => Conversation[];
}

const filterStates: Record<ConversationFilter, Conversation['state'][]> = {
  active: ['offered', 'active', 'on_hold', 'consulting'],
  waiting: ['queued', 'waiting_for_customer', 'snoozed'],
  wrapup: ['wrap_up'],
};

export const useConversationStore = create<ConversationState>()((set, get) => ({
  conversations: {},
  messages: {},
  selectedId: null,
  filter: 'active',

  select: (id) => set({ selectedId: id }),

  setFilter: (f) => set({ filter: f }),

  upsertConversation: (conv) =>
    set((s) => ({
      conversations: { ...s.conversations, [conv.id]: conv },
    })),

  mergeFromRest: (conv) =>
    set((s) => {
      const existing = s.conversations[conv.id];
      return {
        conversations: {
          ...s.conversations,
          [conv.id]: existing ? mergeRestOverExisting(existing, conv) : conv,
        },
      };
    }),

  removeConversation: (id) =>
    set((s) => {
      const { [id]: _, ...rest } = s.conversations;
      const { [id]: __, ...restMessages } = s.messages;
      return {
        conversations: rest,
        messages: restMessages,
        selectedId: s.selectedId === id ? null : s.selectedId,
      };
    }),

  addMessage: (convId, message) =>
    set((s) => {
      const held = s.messages[convId] ?? [];
      if (held.some((m) => m.id === message.id)) return s;
      return { messages: { ...s.messages, [convId]: [...held, message] } };
    }),

  mergeMessages: (convId, messages) =>
    set((s) => {
      const served = new Set(messages.map((m) => m.id));
      const kept = (s.messages[convId] ?? []).filter(
        (m) => !isSupersededByHistory(m) && !served.has(m.id),
      );
      return {
        messages: {
          ...s.messages,
          [convId]: [...kept, ...messages].sort(byTime),
        },
      };
    }),

  markSendFailed: (convId, message) =>
    set((s) => {
      const held = s.messages[convId];
      if (!held) return s;
      const others = held.filter((m) => m.id !== message.id);
      const failed: Message = { ...message, status: 'failed' };
      return { messages: { ...s.messages, [convId]: [...others, failed].sort(byTime) } };
    }),

  markRead: (convId) =>
    set((s) => {
      const conv = s.conversations[convId];
      if (!conv) return s;
      return {
        conversations: {
          ...s.conversations,
          [convId]: { ...conv, unread: false },
        },
      };
    }),

  filteredConversations: () => {
    const { conversations, filter } = get();
    return selectFilteredConversations(conversations, filter);
  },
}));

registerSessionWorkReset(() =>
  useConversationStore.setState({
    conversations: {},
    messages: {},
    selectedId: null,
    filter: 'active',
  }),
);

const byTime = (a: Message, b: Message) => Date.parse(a.timestamp) - Date.parse(b.timestamp);

/**
 * A row no `/history` page will ever name, which a read of the page therefore ends, as it always has:
 * the composer's own row while its send is pending (the page holds the sent message under its real id,
 * so keeping this one would show every sent message twice).
 */
function isSupersededByHistory(message: Message): boolean {
  return message.status === 'sending';
}

/**
 * A REST record over what the store already holds (LAB-W1 N17 follow-up). An empty REST field is
 * "Platform's list does not carry this", not "it is now empty", so the existing value stays; a REST
 * record cannot clear the unread flag (only `markRead` does); the assignment time is the one first
 * seen, because Platform's `createdAt` is not when the agent got the conversation.
 */
function mergeRestOverExisting(existing: Conversation, rest: Conversation): Conversation {
  return {
    ...existing,
    id: rest.id,
    contactId: rest.contactId || existing.contactId,
    contactName: rest.contactName || existing.contactName,
    channel: rest.channel || existing.channel,
    queueName: rest.queueName || existing.queueName,
    state: rest.state,
    lastMessage: rest.lastMessage || existing.lastMessage,
    lastMessageAt: rest.lastMessageAt || existing.lastMessageAt,
    unread: rest.unread || existing.unread,
    assignedAt: existing.assignedAt || rest.assignedAt,
    ...(rest.metadata !== undefined ? { metadata: rest.metadata } : {}),
  };
}

/**
 * The conversations a filter shows, most recent first. A pure function of the two pieces of state,
 * so a component can subscribe to `conversations` and `filter` and derive the list itself:
 * subscribing to `filteredConversations` only subscribes to a function reference that never changes,
 * so the list did not re-render when an SSE event added a conversation (LAB-W1 N17).
 */
export function selectFilteredConversations(
  conversations: Record<string, Conversation>,
  filter: ConversationFilter,
): Conversation[] {
  const allowed = filterStates[filter];
  return Object.values(conversations)
    .filter((c) => allowed.includes(c.state))
    .sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''));
}

/** Conversation states that mean the agent is actively handling work. */
const ACTIVE_CONVERSATION_STATES = new Set<Conversation['state']>([
  'active',
  'on_hold',
  'consulting',
]);

function hasActiveConversation(conversations: Record<string, Conversation>): boolean {
  return Object.values(conversations).some((c) => ACTIVE_CONVERSATION_STATES.has(c.state));
}

/** Keeps the session alive while a conversation is actively handled. */
export const conversationActiveWorkSource: ActiveWorkSource = {
  isActive: () => hasActiveConversation(useConversationStore.getState().conversations),
  subscribe: (onBecameActive) =>
    useConversationStore.subscribe((state, prev) => {
      if (
        hasActiveConversation(state.conversations) &&
        !hasActiveConversation(prev.conversations)
      ) {
        onBecameActive();
      }
    }),
};

let sseInitialized = false;

export function initConversationSSE() {
  if (sseInitialized) return;
  sseInitialized = true;

  registerActiveWorkSource(conversationActiveWorkSource);

  const store = useConversationStore.getState();

  onSseEvent('conversation.assigned', (data) => {
    const event = data as {
      conversationId: string;
      contactName: string;
      channel: string;
      queueName: string;
    };
    store.upsertConversation({
      id: event.conversationId,
      contactId: '',
      contactName: event.contactName,
      channel: event.channel,
      queueName: event.queueName,
      state: 'offered',
      lastMessage: '',
      lastMessageAt: new Date().toISOString(),
      unread: true,
      assignedAt: new Date().toISOString(),
    });
  });

  onSseEvent('conversation.offered', (data) => {
    const event = data as { conversationId: string; channel: string };
    const existing = useConversationStore.getState().conversations[event.conversationId];
    store.upsertConversation({
      id: event.conversationId,
      contactId: existing?.contactId ?? '',
      contactName: existing?.contactName ?? '',
      channel: event.channel,
      queueName: existing?.queueName ?? '',
      state: 'offered',
      lastMessage: existing?.lastMessage ?? '',
      lastMessageAt: existing?.lastMessageAt ?? new Date().toISOString(),
      unread: true,
      assignedAt: new Date().toISOString(),
    });
  });

  // Inbound voice call answered (3B.1): upsert the tracked voice Conversation so the panel +
  // ContextPanel (contact/history) hydrate, and correlate the live softphone call. Spread-merge
  // over any existing record so we never wipe contactId/queueName (the P1 blank-inbox lesson).
  onSseEvent('voice.screenpop', (data) =>
    applyVoiceScreenPop(
      data as {
        conversationId: string;
        contactId: string;
        contactName: string;
        callerNumber: string;
        queueAutoAnswerDefault?: boolean;
      },
    ),
  );

  onSseEvent('conversation.message', (data) => {
    const event = data as {
      conversationId: string;
      messageId: string;
      sender: string;
      text: string;
      timestamp: string;
    };
    // A typing frame stores no message (`messageId` "", host fixture `identityWithHistory.exception`):
    // it is not a row. The side comes from the same table as `/history`'s `direction`; a sender outside
    // it is not a message any page will name, so it adds no row either.
    if (event.sender === 'TypingIndicator') return;
    const side = senderOf(event.sender);
    if (side === undefined) return;
    // A `System` message is an internal row, as `mapPlatformMessage` makes it from history: both
    // members move together, because the thread chooses a bubble by `type`, not by `sender`. Its `text`
    // is real (the transfer note, the coaching note).
    if (side === 'system') {
      store.addMessage(event.conversationId, {
        id: event.messageId,
        conversationId: event.conversationId,
        sender: side,
        senderName: '',
        text: event.text,
        timestamp: event.timestamp,
        type: 'system',
      });
      return;
    }
    // A customer or agent message: the stream's `text` is the channel name, never the message. The row
    // waits, pending, for the `/history` read that holds the stored text under the same id.
    store.addMessage(event.conversationId, {
      id: event.messageId,
      conversationId: event.conversationId,
      sender: side,
      senderName: '',
      text: '',
      pending: true,
      timestamp: event.timestamp,
      type: 'text',
    });
    refreshConversationHistory(event.conversationId);
  });

  onSseEvent('conversation.state_changed', (data) => {
    const event = data as { conversationId: string; newState: string };
    const existing = useConversationStore.getState().conversations[event.conversationId];
    if (!existing) return;

    // The server sends the ConversationState enum name (PascalCase, e.g. "Active"/"WrapUp"); the
    // store uses lowercase/snake states. Map it (a raw cast would store an invalid state that no
    // filter matches — a latent bug the voice WrapUp transition would otherwise hit). Terminal
    // states (Closed/Abandoned/…) drop the conversation from the agent's working set.
    const mapped = mapServerConversationState(event.newState);
    if (mapped === 'terminal') {
      store.removeConversation(event.conversationId);
      // Release the per-conversation agent-assist session too (3B.1 Phase C). Without this the
      // keyed store would accumulate the suggestions/sentiment/transcript of every closed
      // conversation for the lifetime of the tab. WrapUp is NOT terminal, so the transcript stays
      // available while the agent dispositions the call.
      useAgentAiStore.getState().clearSession(event.conversationId);
    } else if (mapped) {
      store.upsertConversation({ ...existing, state: mapped });
    }
  });
}

/**
 * Applies a voice screen-pop event: spread-merge-upserts the tracked voice Conversation (so the panel
 * + ContextPanel hydrate, never wiping an existing record's contactId/queueName — the P1 blank-inbox
 * lesson) and correlates the live softphone call. Exported for direct unit testing (the SSE handlers
 * are registered once behind initConversationSSE's module guard). The right ContextPanel is synced
 * via the route→selectedId effect in conversation-view (the auto-nav fires after this).
 */
export function applyVoiceScreenPop(event: {
  conversationId: string;
  contactId: string;
  contactName: string;
  callerNumber: string;
  queueAutoAnswerDefault?: boolean;
}): void {
  const store = useConversationStore.getState();
  const existing = store.conversations[event.conversationId];
  store.upsertConversation({
    id: event.conversationId,
    contactId: event.contactId || existing?.contactId || '',
    contactName: event.contactName || existing?.contactName || '',
    channel: 'voice',
    queueName: existing?.queueName ?? '',
    state: 'active',
    lastMessage: existing?.lastMessage ?? '',
    lastMessageAt: existing?.lastMessageAt ?? new Date().toISOString(),
    unread: existing?.unread ?? false,
    assignedAt: existing?.assignedAt ?? new Date().toISOString(),
    metadata: existing?.metadata,
  });
  useVoiceCallStore.getState().associateConversation({
    conversationId: event.conversationId,
    callerName: event.contactName,
    callerNumber: event.callerNumber,
    queueAutoAnswerDefault: event.queueAutoAnswerDefault,
  });
}

/** Maps the server ConversationState enum name (PascalCase) to the client store state. */
const SERVER_STATE_TO_CLIENT: Record<string, Conversation['state'] | undefined> = {
  Queued: 'queued',
  Offered: 'offered',
  Active: 'active',
  OnHold: 'on_hold',
  Consulting: 'consulting',
  WaitingForCustomer: 'waiting_for_customer',
  Snoozed: 'snoozed',
  WrapUp: 'wrap_up',
};

/**
 * Server states that take the conversation OUT of the agent's working set: every state in which the
 * conversation has ended, plus Escalated, which is not "live" for the agent either (the agent loses
 * ownership: Active→Escalated→Queued) even though the conversation itself goes on. Dropping them
 * keeps the inbox filters correct (a raw cast of an unmapped name would store a state no filter
 * matches — review finding #16).
 */
const TERMINAL_SERVER_STATES: ReadonlySet<string> = new Set<ServerConversationState>([
  ...ENDED_CONVERSATION_STATES,
  'Escalated',
]);

/**
 * Normalizes a server ConversationState enum name to the client store state: a mapped live state,
 * `'terminal'` (the conversation should be dropped), or `null` (unknown — ignore). The server sends
 * PascalCase enum names; a raw cast would store an invalid state that no inbox filter matches.
 */
export function mapServerConversationState(
  serverState: string,
): Conversation['state'] | 'terminal' | null {
  const mapped = SERVER_STATE_TO_CLIENT[serverState];
  if (mapped) return mapped;
  if (TERMINAL_SERVER_STATES.has(serverState)) return 'terminal';
  return null;
}
