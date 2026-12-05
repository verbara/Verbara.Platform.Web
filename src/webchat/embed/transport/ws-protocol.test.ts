import { describe, it, expect } from 'vitest';
import {
  csatContextRequestFrame,
  isServerFrame,
  messageFrame,
  readAgentMessage,
  readCsatContext,
  readCsatRequested,
  type ServerFrame,
} from './ws-protocol';
import frames from './__fixtures__/ws-frames.json';

function frame(blocks: unknown[]): ServerFrame {
  return { type: 'message', data: { blocks } };
}

describe('ws-protocol', () => {
  describe('messageFrame', () => {
    it('MessageFrame_ShouldMatchPlatformClientMessage_WhenSerialized', () => {
      expect(JSON.stringify(messageFrame('hola por socket'))).toBe(frames.client.visitorMessage);
    });
  });

  describe('readAgentMessage', () => {
    it('ReadAgentMessage_ShouldReturnBlockText_WhenFrameIsTheMeasuredAgentReply', () => {
      const parsed = JSON.parse(frames.server.agentTextReply) as ServerFrame;
      expect(readAgentMessage(parsed)).toEqual({ text: 'agent reply wcl71c00d.c2.1.1.' });
    });

    it('ReadAgentMessage_ShouldReturnNull_WhenFrameIsTheConnectedConfirmation', () => {
      expect(readAgentMessage(JSON.parse(frames.server.connected) as ServerFrame)).toBeNull();
    });

    it('ReadAgentMessage_ShouldReturnNull_WhenTypeIsNotMessage', () => {
      expect(
        readAgentMessage({ type: 'typing', data: { blocks: [{ $type: 'text', text: 'x' }] } }),
      ).toBeNull();
    });

    it('ReadAgentMessage_ShouldJoinTextBlocksInOrder_WhenSeveralArrive', () => {
      const msg = readAgentMessage(
        frame([
          { $type: 'text', text: 'one', type: 0 },
          { $type: 'text', text: 'two', type: 0 },
        ]),
      );
      expect(msg).toEqual({ text: 'one\ntwo' });
    });

    it('ReadAgentMessage_ShouldUseInteractiveBody_AsText', () => {
      const msg = readAgentMessage(
        frame([{ $type: 'interactive', body: 'Pick one', replies: [{ id: 'a', title: 'A' }] }]),
      );
      expect(msg).toEqual({ text: 'Pick one' });
    });

    it('ReadAgentMessage_ShouldMapMediaBlocks_ToAttachments', () => {
      const msg = readAgentMessage(
        frame([
          { $type: 'image', url: 'https://c/p.png', caption: 'plan', mimeType: 'image/png' },
          { $type: 'image', url: 'https://c/q.jpg', caption: null, mimeType: null },
          { $type: 'video', url: 'https://c/v.mp4', caption: null, mimeType: 'video/mp4' },
          { $type: 'audio', url: 'https://c/a.ogg', duration: '00:00:03', mimeType: null },
          {
            $type: 'file',
            url: 'https://c/r.pdf',
            fileName: 'report.pdf',
            mimeType: null,
            sizeBytes: 1,
          },
        ]),
      );
      expect(msg).toEqual({
        text: '',
        attachments: [
          { url: 'https://c/p.png', name: 'plan', mimeType: 'image/png' },
          { url: 'https://c/q.jpg', name: 'q.jpg', mimeType: 'image/*' },
          { url: 'https://c/v.mp4', name: 'v.mp4', mimeType: 'video/mp4' },
          { url: 'https://c/a.ogg', name: 'a.ogg', mimeType: 'audio/*' },
          { url: 'https://c/r.pdf', name: 'report.pdf', mimeType: 'application/octet-stream' },
        ],
      });
    });

    it('ReadAgentMessage_ShouldDropAttachment_WhenUrlIsNotHttp', () => {
      const msg = readAgentMessage(
        frame([
          { $type: 'text', text: 'see' },
          { $type: 'file', url: 'javascript:alert(1)', fileName: 'x', mimeType: null },
          { $type: 'image', url: 'data:image/png;base64,AAAA', caption: 'x', mimeType: null },
        ]),
      );
      expect(msg).toEqual({ text: 'see' });
    });

    it('ReadAgentMessage_ShouldIgnoreUnknownAndMalformedBlocks', () => {
      const msg = readAgentMessage(
        frame([
          { $type: 'location', latitude: 1, longitude: 2, name: 'HQ' },
          { $type: 'carousel', items: [] },
          { $type: 'text', text: 42 },
          { $type: 'image' },
          null,
          'text',
          { text: 'no discriminator' },
          { $type: 'text', text: 'kept' },
        ]),
      );
      expect(msg).toEqual({ text: 'kept' });
    });

    it('ReadAgentMessage_ShouldReturnNull_WhenNothingIsRenderable', () => {
      expect(
        readAgentMessage(frame([{ $type: 'location', latitude: 1, longitude: 2 }])),
      ).toBeNull();
      expect(readAgentMessage(frame([]))).toBeNull();
    });

    it('ReadAgentMessage_ShouldReturnNull_WhenDataIsMissingOrMalformed', () => {
      expect(readAgentMessage({ type: 'message' })).toBeNull();
      expect(readAgentMessage({ type: 'message', data: null })).toBeNull();
      expect(readAgentMessage({ type: 'message', data: { blocks: 'x' } })).toBeNull();
      expect(readAgentMessage({ type: 'message', data: 'x' })).toBeNull();
    });
  });

  describe('csat frames (host fixtures, csat key)', () => {
    function parsed(raw: string): ServerFrame {
      const value: unknown = JSON.parse(raw);
      if (!isServerFrame(value)) throw new Error(`not a server frame: ${raw}`);
      return value;
    }

    const contextFrame = () => parsed(frames.csat.context);
    const fixtureContext = () =>
      (JSON.parse(frames.csat.context) as { context: Record<string, string> }).context;

    function withContext(context: unknown): ServerFrame {
      return { type: 'csat_context', context } as ServerFrame;
    }

    it('CsatContextRequestFrame_ShouldMatchTheFixtureRequest_WhenSerialized', () => {
      expect(JSON.stringify(csatContextRequestFrame())).toBe(frames.csat.request);
    });

    it('ReadCsatRequested_ShouldReturnTheConversationId_WhenFrameIsTheFixtureHint', () => {
      expect(readCsatRequested(parsed(frames.csat.hint))).toEqual({
        conversationId: 'conv-8f2a1c4e',
      });
    });

    it('ReadCsatRequested_ShouldCarryNoToken_WhenFrameIsTheFixtureHint', () => {
      const hint = parsed(frames.csat.hint);
      const read = readCsatRequested(hint);
      expect(Object.keys(read ?? {})).toEqual(['conversationId']);
      expect(readCsatContext(hint)).toBeUndefined();
      expect(JSON.stringify(read)).not.toContain(fixtureContext()['responseToken']!);
    });

    it('ReadCsatRequested_ShouldReturnUndefined_WhenConversationIdIsMissingOrEmpty', () => {
      expect(readCsatRequested({ type: 'csat_requested' })).toBeUndefined();
      expect(
        readCsatRequested({ type: 'csat_requested', conversationId: '' } as ServerFrame),
      ).toBeUndefined();
      expect(
        readCsatRequested({ type: 'csat_requested', conversationId: 7 } as ServerFrame),
      ).toBeUndefined();
    });

    it('ReadCsatRequested_ShouldNotReadTheIdUnderData_WhenPlacedThere', () => {
      expect(
        readCsatRequested({ type: 'csat_requested', data: { conversationId: 'conv-8f2a1c4e' } }),
      ).toBeUndefined();
    });

    it('ReadCsatContext_ShouldReturnTheSixFields_WhenFrameIsTheFixtureContext', () => {
      expect(readCsatContext(contextFrame())).toEqual({ context: fixtureContext() });
      expect(readCsatContext(contextFrame())?.context?.conversationId).toBe('conv-8f2a1c4e');
    });

    it('ReadCsatContext_ShouldReturnANullContext_WhenFrameIsTheFixtureNone', () => {
      expect(readCsatContext(parsed(frames.csat.contextNone))).toEqual({ context: null });
    });

    it('ReadCsatContext_ShouldReturnUndefined_WhenTheContextHasNoResponseToken', () => {
      const { responseToken: _dropped, ...rest } = fixtureContext();
      expect(_dropped).toBeDefined();
      expect(readCsatContext(withContext(rest))).toBeUndefined();
    });

    it.each(['responseToken', 'surveyId', 'questionId', 'channel', 'queueName', 'conversationId'])(
      'ReadCsatContext_ShouldReturnUndefined_WhenField %s IsMissingEmptyOrNotAString',
      (field) => {
        const missing = { ...fixtureContext() };
        delete missing[field];
        expect(readCsatContext(withContext(missing))).toBeUndefined();
        expect(readCsatContext(withContext({ ...fixtureContext(), [field]: '' }))).toBeUndefined();
        expect(readCsatContext(withContext({ ...fixtureContext(), [field]: 1 }))).toBeUndefined();
      },
    );

    it('ReadCsatContext_ShouldKeepOnlyTheSixFields_WhenTheContextCarriesMore', () => {
      const read = readCsatContext(withContext({ ...fixtureContext(), extra: 'x' }));
      expect(read).toEqual({ context: fixtureContext() });
    });

    it('ReadCsatContext_ShouldReturnUndefined_WhenContextIsMissingOrNotAnObject', () => {
      expect(readCsatContext({ type: 'csat_context' })).toBeUndefined();
      expect(readCsatContext(withContext(undefined))).toBeUndefined();
      expect(readCsatContext(withContext('x'))).toBeUndefined();
      expect(readCsatContext(withContext([]))).toBeUndefined();
      expect(readCsatContext({ type: 'csat_context', data: { context: fixtureContext() } })).toBe(
        undefined,
      );
    });

    it('ReadCsatContext_ShouldReturnUndefined_WhenTypeIsNotCsatContext', () => {
      const ctx = JSON.parse(frames.csat.context) as Record<string, unknown>;
      expect(readCsatContext({ ...ctx, type: 'message' } as ServerFrame)).toBeUndefined();
    });

    it.each([
      ['fixture', frames.csat.connected],
      ['with a null data member', '{"type":"connected","data":null}'],
      ['with an object data member', '{"type":"connected","data":{}}'],
    ])('Connected_ShouldBeAServerFrameReadAsNeitherCsatFrame_When %s', (_name, raw) => {
      const frame = parsed(raw);
      expect(frame.type).toBe('connected');
      expect(readCsatRequested(frame)).toBeUndefined();
      expect(readCsatContext(frame)).toBeUndefined();
      expect(readAgentMessage(frame)).toBeNull();
    });

    it('ReadAgentMessage_ShouldReturnNull_WhenFrameIsACsatFrame', () => {
      expect(readAgentMessage(parsed(frames.csat.hint))).toBeNull();
      expect(readAgentMessage(contextFrame())).toBeNull();
      expect(readAgentMessage(parsed(frames.csat.contextNone))).toBeNull();
    });
  });
});
