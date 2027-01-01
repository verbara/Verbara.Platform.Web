import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** An answer as it goes over the wire: the body is sent as it is. */
export interface RawAnswer {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly rawBody: string;
}

/** `anonymous-auth-throttled.v1.json`: a captured 429 of Platform's request limiter. */
const CAPTURE = (
  JSON.parse(
    readFileSync(
      resolve(process.cwd(), 'tests/fixtures/contracts/anonymous-auth-throttled.v1.json'),
      'utf-8',
    ),
  ) as {
    throttled: { status: number; headers: Record<string, string>; body: Record<string, unknown> };
  }
).throttled;

/** A machine code the console does not know. Synthetic: no Platform release sends it. */
export const UNKNOWN_CODE = 'synthetic-capacity-exhausted';

/** Texts of the bodies below that must never reach the page. */
export const THROTTLED_BODY_TEXTS: readonly string[] = [
  String(CAPTURE.body.type),
  String(CAPTURE.body.title),
  String(CAPTURE.body.detail),
  UNKNOWN_CODE,
  'Synthetic prose',
  'Synthetic page',
];

/**
 * A 429 with each kind of body a form may meet, all with the same `Retry-After` (`null`: without the
 * header). The first body is the capture's. The others are synthetic, made up to show that the body
 * decides nothing.
 */
export function throttledAnswers(
  retryAfter: string | null,
): readonly (readonly [name: string, answer: RawAnswer])[] {
  const answer = (rawBody: string, contentType: string): RawAnswer => ({
    status: CAPTURE.status,
    headers: {
      'Content-Type': contentType,
      ...(retryAfter !== null && { 'Retry-After': retryAfter }),
    },
    rawBody,
  });
  const json = 'application/json';
  return [
    ['the captured body', answer(JSON.stringify(CAPTURE.body), json)],
    ['an unknown machine code', answer(JSON.stringify({ error: UNKNOWN_CODE }), json)],
    ['prose', answer(JSON.stringify({ error: 'Synthetic prose, slow down.' }), json)],
    ['HTML', answer('<html><body>Synthetic page</body></html>', 'text/html')],
    ['no body', answer('', json)],
  ];
}

/** The 429 whose `error` is a machine code the console does not know. */
export function throttledWithUnknownCode(retryAfter: string | null): RawAnswer {
  return throttledAnswers(retryAfter)[1]![1];
}

export function toResponse({ status, headers, rawBody }: RawAnswer): Response {
  return new Response(rawBody, { status, headers });
}
