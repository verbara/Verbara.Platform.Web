import { beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_SETTLED,
  clearTenantSettled,
  clearVisitorSettled,
  loadSettled,
  saveSettled,
  withSettled,
} from './csat-settled';

// csat-reaches-the-customer task 2.3 (design W-settled; spec audit F3): "The settled record keeps the 20 most recent
// ids".
const KEY = 'verbara-webchat-csat-settled:t1:v1';

beforeEach(() => {
  localStorage.clear();
});

describe('csat settled record', () => {
  it('SaveSettled_ShouldEvictTheOldestAndKeepTheOther20_WhenA21stIdIsSettled', () => {
    const ids = Array.from({ length: 21 }, (_, i) => `conv-${i + 1}`);
    for (const id of ids) saveSettled('t1', 'v1', id);

    const kept = loadSettled('t1', 'v1');
    expect(MAX_SETTLED).toBe(20);
    expect(kept).toHaveLength(20);
    expect(kept).not.toContain('conv-1');
    expect(kept).toEqual(ids.slice(1));
  });

  it('WithSettled_ShouldLeaveTheOrderAsItIs_WhenTheIdIsAlreadySettled', () => {
    expect(withSettled(['a', 'b'], 'a')).toEqual(['a', 'b']);
  });

  it('SaveSettled_ShouldWriteNothing_WhenTheIdIsAlreadySettled', () => {
    localStorage.setItem(KEY, '["conv-8f2a1c4e"]');
    saveSettled('t1', 'v1', 'conv-8f2a1c4e');
    expect(localStorage.getItem(KEY)).toBe('["conv-8f2a1c4e"]');
  });

  it('LoadSettled_ShouldReadNothing_WhenTheStoredValueIsNotAListOfIds', () => {
    localStorage.setItem(KEY, 'not json');
    expect(loadSettled('t1', 'v1')).toEqual([]);
    localStorage.setItem(KEY, '{"a":1}');
    expect(loadSettled('t1', 'v1')).toEqual([]);
    localStorage.setItem(KEY, '["a",7,null]');
    expect(loadSettled('t1', 'v1')).toEqual(['a']);
  });

  it('LoadSettled_ShouldKeepVisitorsApart_WhenTwoShareATenant', () => {
    saveSettled('t1', 'v1', 'conv-a');
    expect(loadSettled('t1', 'v2')).toEqual([]);
    clearVisitorSettled('t1', 'v1');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('ClearTenantSettled_ShouldKeepAnotherTenant_WhenItsIdStartsWithThisTenants', () => {
    saveSettled('t1', 'v1', 'conv-a');
    saveSettled('t10', 'v1', 'conv-b');
    clearTenantSettled('t1');
    expect(loadSettled('t1', 'v1')).toEqual([]);
    expect(loadSettled('t10', 'v1')).toEqual(['conv-b']);
  });
});
