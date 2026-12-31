import {
  useConversationStore,
  initConversationSSE,
  mapServerConversationState,
  applyVoiceScreenPop,
  type Conversation,
  type Message,
} from './conversation-store';
import { useVoiceCallStore } from '@/core/stores/voice-call-store';
import { mapPlatformMessage } from '@/core/api/platform-message';
import { queryClient } from '@/core/api/query-client';
import {
  conversationMessageFrame,
  historyFirstPage,
  historyOlderPage,
  transferNoteMessage,
  typingIndicatorFrame,
} from '@/tests/utils/contract-doubles';

const { sseHandlers } = vi.hoisted(() => ({
  sseHandlers: {} as Record<string, (data: unknown) => void>,
}));

// The stream itself is not under test: this hands the store's own handlers to the test.
vi.mock('@/core/hooks/use-sse', () => ({
  onSseEvent: (type: string, handler: (data: unknown) => void) => {
    sseHandlers[type] = handler;
    return () => undefined;
  },
}));

/** The `data` of the host fixture's `sseEvent`, with `sender` varied by the case. */
function conversationMessageEvent(sender: string) {
  return {
    tenantId: 'demo',
    conversationId: 'conv-1',
    messageId: 'e9f8d7c6b5a44f3e2d1c0b9a8f7e6d5c',
    sender,
    text: 'Customer disputes the October invoice',
    type: 'conversation.message',
    timestamp: '2026-10-30T15:04:05.130+00:00',
  };
}

const makeConversation = (overrides: Partial<Conversation> = {}): Conversation => ({
  id: 'conv-1',
  contactId: 'contact-1',
  contactName: 'John Doe',
  channel: 'whatsapp',
  queueName: 'support',
  state: 'active',
  lastMessage: 'Hello',
  lastMessageAt: '2026-03-22T10:00:00Z',
  unread: true,
  assignedAt: '2026-03-22T09:55:00Z',
  ...overrides,
});

const makeMessage = (overrides: Partial<Message> = {}): Message => ({
  id: 'msg-1',
  conversationId: 'conv-1',
  sender: 'customer',
  senderName: 'John Doe',
  text: 'Hello',
  timestamp: '2026-03-22T10:00:00Z',
  type: 'text',
  ...overrides,
});

describe('ConversationStore', () => {
  beforeEach(() => {
    useConversationStore.setState({
      conversations: {},
      messages: {},
      selectedId: null,
      filter: 'active',
    });
  });

  it('upsertConversation_ShouldAddConversation_WhenNew', () => {
    const conv = makeConversation();
    useConversationStore.getState().upsertConversation(conv);
    expect(useConversationStore.getState().conversations['conv-1']).toEqual(conv);
  });

  it('upsertConversation_ShouldUpdateExisting_WhenIdMatches', () => {
    useConversationStore.getState().upsertConversation(makeConversation());
    useConversationStore
      .getState()
      .upsertConversation(makeConversation({ lastMessage: 'Updated' }));
    expect(useConversationStore.getState().conversations['conv-1']!.lastMessage).toBe('Updated');
    expect(Object.keys(useConversationStore.getState().conversations)).toHaveLength(1);
  });

  it('select_ShouldSetSelectedId_WhenCalled', () => {
    useConversationStore.getState().select('conv-1');
    expect(useConversationStore.getState().selectedId).toBe('conv-1');
  });

  it('setFilter_ShouldChangeFilter_WhenCalled', () => {
    useConversationStore.getState().setFilter('waiting');
    expect(useConversationStore.getState().filter).toBe('waiting');
  });

  it('addMessage_ShouldAppendMessage_WhenConversationExists', () => {
    const msg1 = makeMessage();
    const msg2 = makeMessage({ id: 'msg-2', text: 'World' });
    useConversationStore.getState().addMessage('conv-1', msg1);
    useConversationStore.getState().addMessage('conv-1', msg2);
    const messages = useConversationStore.getState().messages['conv-1']!;
    expect(messages).toHaveLength(2);
    expect(messages[0]!.text).toBe('Hello');
    expect(messages[1]!.text).toBe('World');
  });

  it('markRead_ShouldSetUnreadToFalse_WhenConversationExists', () => {
    useConversationStore.getState().upsertConversation(makeConversation({ unread: true }));
    useConversationStore.getState().markRead('conv-1');
    expect(useConversationStore.getState().conversations['conv-1']!.unread).toBe(false);
  });

  it('markRead_ShouldNoOp_WhenConversationNotFound', () => {
    const before = useConversationStore.getState().conversations;
    useConversationStore.getState().markRead('nonexistent');
    expect(useConversationStore.getState().conversations).toBe(before);
  });

  it('removeConversation_ShouldRemoveConversationAndMessages_WhenCalled', () => {
    useConversationStore.getState().upsertConversation(makeConversation());
    useConversationStore.getState().addMessage('conv-1', makeMessage());
    useConversationStore.getState().removeConversation('conv-1');
    expect(useConversationStore.getState().conversations['conv-1']).toBeUndefined();
    expect(useConversationStore.getState().messages['conv-1']).toBeUndefined();
  });

  it('removeConversation_ShouldClearSelectedId_WhenSelectedMatches', () => {
    useConversationStore.getState().upsertConversation(makeConversation());
    useConversationStore.getState().select('conv-1');
    useConversationStore.getState().removeConversation('conv-1');
    expect(useConversationStore.getState().selectedId).toBeNull();
  });

  it('removeConversation_ShouldKeepSelectedId_WhenSelectedDiffers', () => {
    useConversationStore.getState().upsertConversation(makeConversation());
    useConversationStore.getState().upsertConversation(makeConversation({ id: 'conv-2' }));
    useConversationStore.getState().select('conv-2');
    useConversationStore.getState().removeConversation('conv-1');
    expect(useConversationStore.getState().selectedId).toBe('conv-2');
  });

  it('filteredConversations_ShouldReturnOnlyMatchingFilter_WhenFilterIsActive', () => {
    useConversationStore
      .getState()
      .upsertConversation(makeConversation({ id: 'c1', state: 'active' }));
    useConversationStore
      .getState()
      .upsertConversation(makeConversation({ id: 'c2', state: 'queued' }));
    useConversationStore
      .getState()
      .upsertConversation(makeConversation({ id: 'c3', state: 'wrap_up' }));
    useConversationStore.getState().setFilter('active');
    const result = useConversationStore.getState().filteredConversations();
    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe('c1');
  });

  it('mapServerConversationState_ShouldMapLiveStates_WhenPascalCase', () => {
    expect(mapServerConversationState('Active')).toBe('active');
    expect(mapServerConversationState('WrapUp')).toBe('wrap_up');
    expect(mapServerConversationState('Queued')).toBe('queued');
    expect(mapServerConversationState('OnHold')).toBe('on_hold');
  });

  it('mapServerConversationState_ShouldReturnTerminal_WhenTerminalState', () => {
    expect(mapServerConversationState('Abandoned')).toBe('terminal');
    expect(mapServerConversationState('Closed')).toBe('terminal');
  });

  it('mapServerConversationState_ShouldReturnNull_WhenUnknown', () => {
    expect(mapServerConversationState('Bogus')).toBeNull();
  });

  it('mapServerConversationState_ShouldTreatEscalatedAsTerminal', () => {
    expect(mapServerConversationState('Escalated')).toBe('terminal');
  });

  it('applyVoiceScreenPop_ShouldUpsertVoiceConversation_AndAssociateCall', () => {
    useVoiceCallStore.getState().incoming('', '');
    applyVoiceScreenPop({
      conversationId: 'voice-conv',
      contactId: 'contact-7',
      contactName: 'Ada Lovelace',
      callerNumber: '+15551234',
    });
    const conv = useConversationStore.getState().conversations['voice-conv'];
    expect(conv).toBeDefined();
    expect(conv!.channel).toBe('voice');
    expect(conv!.state).toBe('active');
    expect(conv!.contactId).toBe('contact-7');
    expect(conv!.contactName).toBe('Ada Lovelace');
    // Live softphone call correlated to the conversation.
    expect(useVoiceCallStore.getState().associatedConversationId).toBe('voice-conv');
  });

  it('applyVoiceScreenPop_ShouldSpreadMerge_NotWipeExistingFields', () => {
    // P1 blank-inbox lesson: a thin screen-pop must not clobber an already-hydrated record.
    useConversationStore.getState().upsertConversation(
      makeConversation({
        id: 'voice-conv',
        channel: 'voice',
        queueName: 'Sales',
        contactName: 'Existing Name',
      }),
    );
    applyVoiceScreenPop({
      conversationId: 'voice-conv',
      contactId: '',
      contactName: '',
      callerNumber: '',
    });
    const conv = useConversationStore.getState().conversations['voice-conv'];
    expect(conv!.queueName).toBe('Sales'); // preserved
    expect(conv!.contactName).toBe('Existing Name'); // preserved (event carried empty)
  });

  // LAB-W1 N17 follow-up: Platform's REST `Conversation` carries no contact name, queue name, last
  // message or unread flag, so the mapped record has them empty. A REST refetch must not wipe what
  // an SSE event already delivered; the REST state and time still win.
  it('mergeFromRest_ShouldKeepTheSseFields_WhenTheRestRecordHasNone', () => {
    useConversationStore.getState().upsertConversation(
      makeConversation({
        id: 'c-sse',
        contactId: '',
        contactName: 'Ana',
        queueName: 'Soporte',
        state: 'offered',
        lastMessage: 'Hola',
        lastMessageAt: '2026-10-04T10:00:00Z',
        unread: true,
        assignedAt: '2026-10-04T10:00:00Z',
        metadata: { source: 'sse' },
      }),
    );
    useConversationStore.getState().mergeFromRest(
      makeConversation({
        id: 'c-sse',
        contactId: 'contact-9',
        contactName: '',
        queueName: '',
        state: 'active',
        lastMessage: '',
        lastMessageAt: '2026-10-04T10:05:00Z',
        unread: false,
        assignedAt: '2026-10-04T09:59:00Z',
      }),
    );

    expect(useConversationStore.getState().conversations['c-sse']).toEqual({
      id: 'c-sse',
      contactId: 'contact-9',
      contactName: 'Ana',
      channel: 'whatsapp',
      queueName: 'Soporte',
      state: 'active',
      lastMessage: 'Hola',
      lastMessageAt: '2026-10-04T10:05:00Z',
      unread: true,
      assignedAt: '2026-10-04T10:00:00Z',
      metadata: { source: 'sse' },
    });
  });

  it('mergeFromRest_ShouldTakeTheRestValues_WhenTheRestRecordHasThem', () => {
    useConversationStore
      .getState()
      .upsertConversation(makeConversation({ id: 'c1', contactName: 'Old', unread: false }));
    useConversationStore
      .getState()
      .mergeFromRest(makeConversation({ id: 'c1', contactName: 'New', unread: true }));

    const conv = useConversationStore.getState().conversations['c1'];
    expect(conv!.contactName).toBe('New');
    expect(conv!.unread).toBe(true);
  });

  it('mergeFromRest_ShouldFillEmptyExistingFields_FromTheRestRecord', () => {
    useConversationStore.getState().upsertConversation(
      makeConversation({
        id: 'c2',
        contactId: '',
        channel: '',
        lastMessageAt: '',
        assignedAt: '',
        unread: false,
      }),
    );
    useConversationStore.getState().mergeFromRest(
      makeConversation({
        id: 'c2',
        contactId: 'contact-2',
        channel: 'email',
        lastMessageAt: '',
        assignedAt: '2026-10-04T09:00:00Z',
        metadata: { origin: 'rest' },
      }),
    );

    expect(useConversationStore.getState().conversations['c2']).toMatchObject({
      contactId: 'contact-2',
      channel: 'email',
      lastMessageAt: '',
      assignedAt: '2026-10-04T09:00:00Z',
      metadata: { origin: 'rest' },
    });
  });

  it('mergeFromRest_ShouldAddTheRestRecord_WhenTheStoreDoesNotHaveIt', () => {
    const rest = makeConversation({ id: 'c-rest', contactName: '', queueName: '', unread: false });
    useConversationStore.getState().mergeFromRest(rest);

    expect(useConversationStore.getState().conversations['c-rest']).toEqual(rest);
  });

  it('filteredConversations_ShouldSortByLastMessageAtDesc_WhenMultipleMatch', () => {
    useConversationStore
      .getState()
      .upsertConversation(
        makeConversation({ id: 'c1', state: 'active', lastMessageAt: '2026-03-22T08:00:00Z' }),
      );
    useConversationStore
      .getState()
      .upsertConversation(
        makeConversation({ id: 'c2', state: 'active', lastMessageAt: '2026-03-22T12:00:00Z' }),
      );
    useConversationStore
      .getState()
      .upsertConversation(
        makeConversation({ id: 'c3', state: 'active', lastMessageAt: '2026-03-22T10:00:00Z' }),
      );
    const result = useConversationStore.getState().filteredConversations();
    expect(result.map((c) => c.id)).toEqual(['c2', 'c3', 'c1']);
  });

  describe('conversation.message', () => {
    beforeAll(() => initConversationSSE());

    function receive(sender: string): Message {
      sseHandlers['conversation.message']!(conversationMessageEvent(sender));
      return useConversationStore.getState().messages['conv-1']!.at(-1)!;
    }

    it('LiveMessage_ShouldBecomeASystemRow_WhenTheSenderIsSystem', () => {
      expect(receive('System')).toMatchObject({
        id: 'e9f8d7c6b5a44f3e2d1c0b9a8f7e6d5c',
        sender: 'system',
        type: 'system',
        text: 'Customer disputes the October invoice',
        timestamp: '2026-10-30T15:04:05.130+00:00',
      });
    });

    it('LiveMessage_ShouldMatchTheHistoryMapping_WhenTheSenderIsSystem', () => {
      const live = receive('System');
      const stored = mapPlatformMessage(transferNoteMessage);
      expect({ sender: live.sender, type: live.type }).toEqual({
        sender: stored.sender,
        type: stored.type,
      });
    });

    it.each([
      ['Outbound', 'agent'],
      ['Inbound', 'customer'],
    ])('LiveMessage_ShouldTakeTheSideOfHistorysDirection_WhenTheSenderIs_%s', (sender, mapped) => {
      expect(receive(sender)).toMatchObject({ sender: mapped, type: 'text' });
    });

    it.each(['agent', 'Ana Pereira'])(
      'LiveMessage_ShouldAddNoRow_WhenTheSenderIsNotOneHistoryUses_%s',
      (sender) => {
        sseHandlers['conversation.message']!(conversationMessageEvent(sender));
        expect(useConversationStore.getState().messages['conv-1'] ?? []).toEqual([]);
      },
    );
  });

  /** W8: the `/history` rows and the live frames of one message, in both arrival orders. */
  describe('one message from /history and from the stream', () => {
    beforeAll(() => initConversationSSE());

    const CONVERSATION_ID = conversationMessageFrame.conversationId;
    const NEWEST_ID = conversationMessageFrame.messageId;
    const firstPage = historyFirstPage.items.map(mapPlatformMessage).reverse();
    const [secondRow, newestRow] = firstPage as [Message, Message];
    const olderRow = mapPlatformMessage(historyOlderPage.items[0]!);

    const frame = (data: unknown) => sseHandlers['conversation.message']!(data);
    const rest = (messages: Message[]) =>
      useConversationStore.getState().mergeMessages(CONVERSATION_ID, messages);
    const rows = () => useConversationStore.getState().messages[CONVERSATION_ID] ?? [];
    const ids = () => rows().map((m) => m.id);

    it('addMessage_ShouldKeepOneRowWithTheHistoryContent_WhenTheFrameFollowsTheHistoryRow', () => {
      rest(firstPage);

      frame(conversationMessageFrame);

      expect(rows().filter((m) => m.id === NEWEST_ID)).toEqual([newestRow]);
      expect(ids()).toEqual([secondRow.id, NEWEST_ID]);
    });

    it('Handler_ShouldAddAPendingRowAndRefreshTheHistory_WhenTheFrameIsNotASystemMessage', async () => {
      const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

      frame(conversationMessageFrame);

      expect(rows()).toHaveLength(1);
      expect(rows()[0]).toMatchObject({ id: NEWEST_ID, text: '', pending: true, sender: 'agent' });
      await vi.waitFor(() =>
        expect(invalidate).toHaveBeenCalledWith(
          expect.objectContaining({ queryKey: ['messages', CONVERSATION_ID, 'history'] }),
          expect.anything(),
        ),
      );
      invalidate.mockRestore();
    });

    it('Handler_ShouldKeepTheTextAndRefreshNothing_WhenTheFrameIsASystemMessage', async () => {
      const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

      frame({ ...conversationMessageFrame, sender: 'System', text: 'Coaching' });

      expect(rows()[0]).toMatchObject({ id: NEWEST_ID, text: 'Coaching', type: 'system' });
      expect(rows()[0]?.pending).toBeUndefined();
      // eslint-disable-next-line no-restricted-syntax -- a real sleep from before the rule (verbara-meta/ADR-0030 addendum 2026-12-12)
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(invalidate).not.toHaveBeenCalled();
      invalidate.mockRestore();
    });

    it('mergeMessages_ShouldReplaceTheLiveRow_WhenTheHistoryRowFollowsTheFrame', () => {
      frame(conversationMessageFrame);
      expect(rows()[0]).toMatchObject({ id: NEWEST_ID, text: '', pending: true, sender: 'agent' });

      rest(firstPage);

      expect(ids()).toEqual([secondRow.id, NEWEST_ID]);
      expect(rows()[1]).toEqual(newestRow);
      expect(rows()[1]?.sender).toBe('agent');
    });

    it('mergeMessages_ShouldPlaceAnOlderPageAbove_WhenItIsLoadedLater', () => {
      rest(firstPage);

      rest([olderRow, ...firstPage]);

      expect(ids()).toEqual([olderRow.id, secondRow.id, NEWEST_ID]);
    });

    it('mergeMessages_ShouldKeepALiveRowThePageDoesNotHold_AtItsTime', () => {
      const live = makeMessage({
        id: 'live-1',
        conversationId: CONVERSATION_ID,
        timestamp: '2026-11-03T10:42:07.512+00:00',
      });
      useConversationStore.getState().addMessage(CONVERSATION_ID, live);

      rest(firstPage);

      expect(ids()).toEqual([secondRow.id, NEWEST_ID, 'live-1']);
      expect(rows()[2]).toBe(live);
    });

    it('mergeMessages_ShouldDuplicateNothing_WhenTheSamePageArrivesAgain', () => {
      rest(firstPage);

      rest(firstPage);

      expect(ids()).toEqual([secondRow.id, NEWEST_ID]);
    });

    it('mergeMessages_ShouldOrderByInstant_WhenTheOffsetsDiffer', () => {
      const ten = makeMessage({ id: 'at-ten', timestamp: '2026-11-03T10:00:00.000+00:00' });
      const nine = makeMessage({ id: 'at-nine', timestamp: '2026-11-03T10:00:00.000+01:00' });

      rest([ten, nine]);

      expect(ids()).toEqual(['at-nine', 'at-ten']);
    });

    it('mergeMessages_ShouldNotLeaveTheComposersPendingRow_WhenThePageHoldsTheSentMessage', () => {
      const pending = makeMessage({
        id: 'msg-1762167727000-abcde',
        conversationId: CONVERSATION_ID,
        sender: 'agent',
        status: 'sending',
        timestamp: '2026-11-03T10:42:07.000+00:00',
      });
      useConversationStore.getState().addMessage(CONVERSATION_ID, pending);
      frame(conversationMessageFrame);

      rest(firstPage);

      expect(ids()).toEqual([secondRow.id, NEWEST_ID]);
    });

    it('markSendFailed_ShouldAddNothing_WhenTheConversationIsNoLongerHeld', () => {
      // A sign-out or the end of the conversation cleared it while the send was out.
      useConversationStore
        .getState()
        .markSendFailed(CONVERSATION_ID, makeMessage({ status: 'sending' }));

      expect(useConversationStore.getState().messages).toEqual({});
    });

    it('Handler_ShouldAddNoRow_WhenTwoTypingFramesArrive', () => {
      rest(firstPage);
      const before = rows();

      frame(typingIndicatorFrame);
      frame(typingIndicatorFrame);

      expect(ids()).toEqual([secondRow.id, NEWEST_ID]);
      expect(rows()).toBe(before);
    });

    it('Handler_ShouldAddNoRowWithAnEmptyId_WhenOnlyTypingFramesArrive', () => {
      frame(typingIndicatorFrame);
      frame(typingIndicatorFrame);

      expect(ids()).not.toContain('');
      expect(rows()).toEqual([]);
    });
  });

  /** W13: what the filtered server delivers, per the `recipients` table of the message fixture. */
  describe('on the filtered stream', () => {
    beforeAll(() => initConversationSSE());

    it('Store_ShouldHoldTheOfferedConversationsMessage_WhenTheOfferedAgentReceivesIt', () => {
      sseHandlers['conversation.offered']!({
        conversationId: conversationMessageFrame.conversationId,
        channel: 'WhatsApp',
      });

      sseHandlers['conversation.message']!(conversationMessageFrame);

      const { conversations, messages } = useConversationStore.getState();
      expect(conversations[conversationMessageFrame.conversationId]?.state).toBe('offered');
      expect(messages[conversationMessageFrame.conversationId]).toHaveLength(1);
    });

    it('Store_ShouldHoldMessagesOfNoOtherConversation_WhenOnlyOwnedAndOfferedFramesArrive', () => {
      const owned = 'owned-conversation';
      const offered = conversationMessageFrame.conversationId;
      useConversationStore.setState({
        conversations: { [owned]: makeConversation({ id: owned }) },
      });
      sseHandlers['conversation.offered']!({ conversationId: offered, channel: 'WhatsApp' });

      sseHandlers['conversation.message']!({ ...conversationMessageFrame, conversationId: owned });
      sseHandlers['conversation.message']!(conversationMessageFrame);

      expect(Object.keys(useConversationStore.getState().messages).sort()).toEqual(
        [owned, offered].sort(),
      );
    });
  });
});
