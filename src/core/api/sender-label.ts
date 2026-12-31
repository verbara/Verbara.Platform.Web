import type { Message } from '@/core/api/hooks/use-conversations';

/** What the console already holds about who is reading and whose conversation it is. */
export interface SenderLabelContext {
  /** The signed-in agent's id (`/agents/me`); absent in the supervisor monitor. */
  readonly ownAgentId?: string | undefined;
  /** The conversation's contact name; empty or absent when unknown. */
  readonly contactName?: string | undefined;
}

/**
 * The label above a message, from its side and what the console holds: never the raw stream `sender`
 * nor the stored `senderId` (an agent id, or the customer's channel address). `t` is bound to the `agent`
 * namespace. A system row has no label.
 */
export function senderLabel(
  message: Pick<Message, 'sender'> & Partial<Pick<Message, 'senderId' | 'senderName' | 'status'>>,
  context: SenderLabelContext,
  t: (key: string) => string,
): string | null {
  switch (message.sender) {
    case 'system':
      return null;
    case 'agent': {
      // The composer's own row, while its send is pending or once it failed, carries no stored id. A
      // stored message can be `failed` too, but only the composer's row has a name.
      const own =
        message.senderId !== undefined
          ? !!context.ownAgentId && message.senderId === context.ownAgentId
          : message.status === 'sending' || (message.status === 'failed' && !!message.senderName);
      return own ? t('composer.you') : t('history.direction.outbound');
    }
    default:
      return context.contactName || t('history.direction.inbound');
  }
}
