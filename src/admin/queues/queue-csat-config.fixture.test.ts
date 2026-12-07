import { describe, it, expect } from 'vitest';
import fixture from './__fixtures__/queue-csat-config.json';

/**
 * The queue's CSAT settings, copied verbatim as JSON strings from the host change csat-reaches-the-customer
 * (`queue-csat-config.v1.json`; see `_source`). These tests pin the four wire names of the `csat` member of
 * CreateQueueRequest, UpdateQueueRequest and QueueDto that the queue form maps to and from.
 */

const CSAT_FIELDS = [
  'enabled',
  'preferredChannel',
  'promptTemplateId',
  'samplingRatePercent',
] as const;

function parse(raw: string): Record<string, unknown> {
  return JSON.parse(raw) as Record<string, unknown>;
}

describe('queue csat config fixture', () => {
  it('Csat_ShouldCarryExactlyTheFourFields_WhenParsed', () => {
    const body = parse(fixture.csat);
    expect(Object.keys(body)).toEqual(['csat']);
    const csat = body['csat'] as Record<string, unknown>;
    expect(Object.keys(csat)).toEqual([...CSAT_FIELDS]);
    expect(csat).toEqual({
      enabled: true,
      preferredChannel: 'email',
      promptTemplateId: null,
      samplingRatePercent: 30,
    });
  });

  it('QueueDtoWithoutCsat_ShouldCarryANullCsat_WhenParsed', () => {
    const dto = parse(fixture.queueDtoWithoutCsat);
    expect(Object.keys(dto)).toEqual(['csat']);
    expect(dto['csat']).toBeNull();
  });

  it('Rejected_ShouldKeepTheFourFieldsAndA400_WhenParsed', () => {
    expect(fixture.rejected).toHaveLength(2);
    const parsed = fixture.rejected.map((raw) => parse(raw));
    for (const entry of parsed) {
      expect(Object.keys(entry)).toEqual(['csat', 'status']);
      expect(Object.keys(entry['csat'] as Record<string, unknown>)).toEqual([...CSAT_FIELDS]);
      expect(entry['status']).toBe(400);
    }
    expect((parsed[0]!['csat'] as Record<string, unknown>)['samplingRatePercent']).toBe(101);
    expect((parsed[1]!['csat'] as Record<string, unknown>)['preferredChannel']).toBe('fax');
  });
});
