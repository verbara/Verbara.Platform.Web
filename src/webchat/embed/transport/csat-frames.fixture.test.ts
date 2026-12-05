import { describe, it, expect } from 'vitest';
import frames from './__fixtures__/ws-frames.json';

/**
 * The CSAT socket frames, copied verbatim as JSON strings from the host change csat-reaches-the-customer
 * (`csat-webchat-frames.v1.json`, `csat-webchat-context.v1.json`; see `csat._source`). These tests pin the wire names
 * the widget reads and sends, so a re-copy that changes one fails here before any reader test.
 */

const CONTEXT_FIELDS = [
  'responseToken',
  'surveyId',
  'questionId',
  'channel',
  'queueName',
  'conversationId',
] as const;

function parse(raw: string): Record<string, unknown> {
  return JSON.parse(raw) as Record<string, unknown>;
}

describe('csat socket frame fixtures', () => {
  it('Hint_ShouldCarryTypeAndConversationIdOnly_WhenParsed', () => {
    const hint = parse(frames.csat.hint);
    expect(Object.keys(hint)).toEqual(['type', 'conversationId']);
    expect(hint['type']).toBe('csat_requested');
    expect(hint['conversationId']).toBe('conv-8f2a1c4e');
  });

  it('Request_ShouldCarryTypeOnly_WhenParsed', () => {
    const request = parse(frames.csat.request);
    expect(Object.keys(request)).toEqual(['type']);
    expect(request['type']).toBe('csat_context_request');
  });

  it('Connected_ShouldBeExactlyTheTypeOnlyFrame_WhenCopied', () => {
    expect(frames.csat.connected).toBe('{"type":"connected"}');
    expect(frames.csat.connected).toBe(frames.server.connected);
  });

  it('ContextFrame_ShouldCarryTopLevelTypeAndContextWithSixFields_WhenParsed', () => {
    const frame = parse(frames.csat.context);
    expect(Object.keys(frame)).toEqual(['type', 'context']);
    expect(frame['type']).toBe('csat_context');
    const context = frame['context'] as Record<string, unknown>;
    expect(Object.keys(context)).toEqual([...CONTEXT_FIELDS]);
    for (const field of CONTEXT_FIELDS) {
      expect(typeof context[field]).toBe('string');
      expect((context[field] as string).length).toBeGreaterThan(0);
    }
    expect(context['conversationId']).toBe('conv-8f2a1c4e');
    expect(context['surveyId']).toBe('srv-csat-v1');
    expect(context['channel']).toBe('webchat');
  });

  it('ContextNone_ShouldCarryANullContext_WhenParsed', () => {
    const none = parse(frames.csat.contextNone);
    expect(Object.keys(none)).toEqual(['type', 'context']);
    expect(none['type']).toBe('csat_context');
    expect(none['context']).toBeNull();
  });

  it('Hint_ShouldCarryNoToken_WhenComparedWithTheContext', () => {
    const token = (parse(frames.csat.context)['context'] as Record<string, string>)[
      'responseToken'
    ];
    expect(token).toBeDefined();
    expect(frames.csat.hint).not.toContain(token!);
  });
});
