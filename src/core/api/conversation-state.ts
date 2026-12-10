import type { components } from '@/core/api/generated/openapi';

/** Platform's `ConversationState` enum name, as every conversation-state frame carries it (PascalCase). */
export type ConversationState = components['schemas']['ConversationState'];

/**
 * The `OnConversationStateChanged` hub frame. Platform's Realtime `PushToHubRelay`
 * (`ForwardCoreConversation`) copies its conversation state event to the `tenant:{tenantId}` group
 * verbatim, so both states are enum names of the generated union, never a lowercase or invented
 * value. The hub event has no OpenAPI schema of its own; typing the states with the generated union
 * is what makes a comparison with a literal Platform never sends (`'ended'`, Web #641) fail to
 * compile.
 */
export interface ConversationStateChangedPayload {
  conversationId: string;
  previousState: ConversationState;
  newState: ConversationState;
  changedAt: string;
  tenantId: string;
}

/**
 * The states in which a conversation has ended: nothing more happens in it, so its post-call
 * analysis can run. `Closed` is what the close paths publish; voice publishes `Abandoned` for a call
 * that was never answered, callback rescue publishes `Resolved`, and `Merged` and `Spam` end a
 * conversation too.
 *
 * `Escalated` is deliberately absent: an escalation hands the conversation back to a queue
 * (Active → Escalated → Queued), so it goes on and has no final analysis yet. The agent inbox drops
 * escalated conversations as well, because the agent loses them; that is a different question and
 * `conversation-store.ts` adds `Escalated` on top of this set for it.
 */
export const ENDED_CONVERSATION_STATES: ReadonlySet<ConversationState> = new Set<ConversationState>(
  ['Closed', 'Abandoned', 'Resolved', 'Merged', 'Spam'],
);

export function isConversationEnded(state: ConversationState): boolean {
  return ENDED_CONVERSATION_STATES.has(state);
}
