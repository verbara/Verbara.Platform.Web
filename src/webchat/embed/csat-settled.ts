/**
 * The conversations whose CSAT panel the visitor already submitted or dismissed (design W-settled), so a later
 * `csat_context` frame or host-supplied context for one of them is not offered again, across reconnects and reloads.
 * Kept in this frame's storage under the tenant and the visitor id, next to the message cache; ids only, never the
 * capture token. Only the {@link MAX_SETTLED} most recent ids are kept: an evicted id can be offered once more.
 * A guest tab keeps its record in memory and never calls these (chat-widget.tsx).
 */

const PREFIX = 'verbara-webchat-csat-settled:';
const VISITOR_PREFIX = (tenantId: string) => `${PREFIX}${tenantId}:`;
const KEY = (tenantId: string, visitorId: string) => `${VISITOR_PREFIX(tenantId)}${visitorId}`;

/** How many settled conversation ids a visitor's record keeps, the most recent last. */
export const MAX_SETTLED = 20;

/** The ids with `conversationId` appended, the oldest dropped past {@link MAX_SETTLED}; unchanged when already in. */
export function withSettled(ids: readonly string[], conversationId: string): string[] {
  if (ids.includes(conversationId)) return [...ids];
  return [...ids, conversationId].slice(-MAX_SETTLED);
}

export function loadSettled(tenantId: string, visitorId: string): string[] {
  let raw: string | null;
  try {
    raw = localStorage.getItem(KEY(tenantId, visitorId));
  } catch {
    return [];
  }
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Records `conversationId` as settled for the visitor. Writes nothing when it already is. */
export function saveSettled(tenantId: string, visitorId: string, conversationId: string): void {
  const ids = loadSettled(tenantId, visitorId);
  if (ids.includes(conversationId)) return;
  try {
    localStorage.setItem(
      KEY(tenantId, visitorId),
      JSON.stringify(withSettled(ids, conversationId)),
    );
  } catch {
    // Storage unavailable or full: nothing is kept, so the panel may be offered again for it.
  }
}

/** Forgets the settled record of one visitor. */
export function clearVisitorSettled(tenantId: string, visitorId: string): void {
  try {
    localStorage.removeItem(KEY(tenantId, visitorId));
  } catch {
    // Storage unavailable: nothing was stored.
  }
}

/** Forgets the settled record of every visitor of the tenant. */
export function clearTenantSettled(tenantId: string): void {
  // The trailing colon keeps tenant `t1` off tenant `t10`.
  const visitorPrefix = VISITOR_PREFIX(tenantId);
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key !== null && key.startsWith(visitorPrefix)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    // Storage unavailable: nothing was stored.
  }
}
