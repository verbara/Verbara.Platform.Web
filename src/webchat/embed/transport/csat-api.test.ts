import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { captureCsatResponse } from './csat-api';
import type { CsatCaptureRequest } from '@/core/api/hooks/use-csat';
import { CsatPanel } from '../csat-panel';
import type { CsatEmbedContext } from '../chat-widget';
import frames from './__fixtures__/ws-frames.json';

/**
 * Verbatim-fixture-citation guard (csat-runner Phase C, task 3.1; csat-reaches-the-customer task 1.2).
 *
 * The webchat capture payload is a hard cross-repo boundary: its wire shape MUST
 * match the golden fixture `tests/fixtures/contracts/csat-response-capture.v2.json`
 * key-for-key (copied whole from the host change csat-reaches-the-customer, which supersedes the archived
 * csat-runner v1 for this route; the nine fields are unchanged, only the opaque token's payload gains `cid`). This
 * test loads that fixture at runtime and asserts the JSON body the embed transport actually serializes has EXACTLY
 * those keys — no missing field, no ad-hoc extra leaking onto the boundary. If either side drifts, this fails.
 *
 * The `_comment` and `_examples` keys of the fixture are excluded (metadata, not wire fields). The remaining nine are
 * the contract. The v1 copy next to it is no longer read.
 */

// Resolved from the repo root (vitest's cwd) — `import.meta.url` is not a
// `file:` URL under the jsdom environment.
const FIXTURE_PATH = resolve(
  process.cwd(),
  'tests/fixtures/contracts/csat-response-capture.v2.json',
);

/** The nine golden wire keys, embedded so the fixture file and the transport are
 * cross-checked against each other: drift on EITHER side fails the guard. */
const EMBEDDED_GOLDEN_KEYS = [
  'responseToken',
  'surveyId',
  'questionId',
  'channel',
  'queueName',
  'rating',
  'comment',
  'capturedAt',
  'conversationId',
] as const;

function loadGoldenKeys(): string[] {
  const raw = readFileSync(FIXTURE_PATH, 'utf-8');
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  const keys = Object.keys(parsed).filter((k) => k !== '_comment' && k !== '_examples');
  // Cross-check the on-disk fixture against the embedded list so drift on
  // EITHER side is caught, then use the on-disk keys as the source of truth.
  expect([...keys].sort()).toEqual([...EMBEDDED_GOLDEN_KEYS].sort());
  return keys;
}

const GOLDEN_KEYS = loadGoldenKeys();

/** A fully-populated request matching the fixture (comment present). */
const FULL_BODY: CsatCaptureRequest = {
  responseToken: 'v1.token.hmac-sha256-7d-ttl',
  surveyId: 'srv-csat-v1',
  questionId: 'csat-rating-v1',
  channel: 'webchat',
  queueName: 'support-tier1',
  rating: 5,
  comment: 'Fast and friendly, thanks!',
  capturedAt: '2026-07-07T09:15:00Z',
  conversationId: 'conv-8f2a1c4e',
};

/** Capture the exact JSON body the transport serializes onto the wire. */
async function captureSerializedBody(body: CsatCaptureRequest): Promise<Record<string, unknown>> {
  let sent: string | undefined;
  const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
    sent = init?.body as string;
    return { ok: true, status: 200 } as Response;
  });
  vi.stubGlobal('fetch', fetchSpy);
  await captureCsatResponse({ apiBase: '/api/v1', body });
  expect(fetchSpy).toHaveBeenCalledOnce();
  expect(sent).toBeDefined();
  return JSON.parse(sent!) as Record<string, unknown>;
}

describe('captureCsatResponse — wire-shape contract', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('SerializedBody_ShouldHaveExactlyGoldenFixtureKeys_WhenCommentPresent', async () => {
    const parsed = await captureSerializedBody(FULL_BODY);
    // Exact set equality — no missing keys, no extra keys.
    expect(Object.keys(parsed).sort()).toEqual([...GOLDEN_KEYS].sort());
  });

  it('SerializedBody_ShouldStillCarryCommentKey_WhenCommentIsNull', async () => {
    // A blank comment serializes as null (JSON.stringify keeps null-valued keys),
    // so the key set is invariant regardless of whether the visitor typed a note.
    const parsed = await captureSerializedBody({ ...FULL_BODY, comment: null });
    expect(Object.keys(parsed).sort()).toEqual([...GOLDEN_KEYS].sort());
    expect(parsed.comment).toBeNull();
  });

  it('SerializedBody_ShouldPreserveScalarValues_WhenPosted', async () => {
    const parsed = await captureSerializedBody(FULL_BODY);
    expect(parsed.rating).toBe(5);
    expect(parsed.channel).toBe('webchat');
    expect(parsed.responseToken).toBe(FULL_BODY.responseToken);
  });

  it('PostUrl_ShouldTargetCsatWebchatEndpoint_WhenApiBaseHasTrailingSlash', async () => {
    let calledUrl: string | undefined;
    const fetchSpy = vi.fn(async (url: string) => {
      calledUrl = url;
      return { ok: true, status: 200 } as Response;
    });
    vi.stubGlobal('fetch', fetchSpy);
    await captureCsatResponse({ apiBase: 'https://api.example.com/api/v1/', body: FULL_BODY });
    expect(calledUrl).toBe('https://api.example.com/api/v1/csat/responses/webchat');
  });

  it('Throws_WhenResponseNotOk', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 422 }) as Response),
    );
    await expect(captureCsatResponse({ apiBase: '/api/v1', body: FULL_BODY })).rejects.toThrow(
      /422/,
    );
  });
});

/** The v2 fixture as stored on disk: the nine wire fields plus its `_examples`. */
interface CaptureFixtureV2 extends CsatCaptureRequest {
  readonly _comment: string;
  readonly _examples: { readonly rejectedSurveyMismatch: { readonly surveyId: string } };
}

function loadFixture(): CaptureFixtureV2 {
  return JSON.parse(readFileSync(FIXTURE_PATH, 'utf-8')) as CaptureFixtureV2;
}

/** The `context` of the `csat_context` frame of `csat-webchat-context.v1.json` (verbatim copy, task 1.2). */
function frameContext(): CsatEmbedContext {
  return (JSON.parse(frames.csat.context) as { context: CsatEmbedContext }).context;
}

/**
 * Renders the panel over the REAL transport (fetch stubbed), rates, optionally comments, submits at `at`, and returns
 * the JSON body that left on the wire.
 */
async function submitThroughPanel(
  context: CsatEmbedContext,
  rating: number,
  comment: string | null,
  at = '2026-07-07T09:15:00Z',
): Promise<Record<string, unknown>> {
  let sent: string | undefined;
  const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
    sent = init?.body as string;
    return { ok: true, status: 200 } as Response;
  });
  vi.stubGlobal('fetch', fetchSpy);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(at));
  render(createElement(CsatPanel, { context, apiBase: '/api/v1', onDismiss: () => undefined }));
  fireEvent.click(screen.getByTestId(`webchat-csat-star-${rating}`));
  if (comment !== null) {
    fireEvent.change(screen.getByTestId('webchat-csat-comment'), { target: { value: comment } });
  }
  fireEvent.click(screen.getByTestId('webchat-csat-submit'));
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());
  expect(sent).toBeDefined();
  return JSON.parse(sent!) as Record<string, unknown>;
}

describe('CsatPanel body — v2 fixture scenarios (csat-capture delta)', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('PanelBody_ShouldEqualTheNineV2FixtureFields_WhenTheFrameContextIsRatedFiveWithAComment', async () => {
    const fixture = loadFixture();
    const body = await submitThroughPanel(frameContext(), 5, 'Fast and friendly, thanks!');

    expect(Object.keys(body).sort()).toEqual([...GOLDEN_KEYS].sort());
    const { capturedAt, ...rest } = body;
    const {
      capturedAt: fixtureCapturedAt,
      _comment: _doc,
      _examples: _meta,
      ...fixtureRest
    } = fixture;
    expect(rest).toEqual(fixtureRest);
    // ISO-8601 UTC, the same instant as the fixture's `2026-07-07T09:15:00Z`.
    expect(capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/);
    expect(new Date(capturedAt as string).getTime()).toBe(new Date(fixtureCapturedAt).getTime());
    // The frame's token is byte for byte the capture fixture's: echoed, never re-derived.
    expect(body['responseToken']).toBe(frameContext().responseToken);
  });

  it('PanelBody_ShouldEchoTheHostSuppliedInitContextUnchanged_WhenNoFrameArrived', async () => {
    const hostSupplied: CsatEmbedContext = {
      responseToken: 'v1.host-supplied-token.sig',
      surveyId: 'srv-host-7',
      questionId: 'q-host-7',
      channel: 'webchat',
      queueName: 'host-queue',
      conversationId: 'conv-host-0007',
    };
    const body = await submitThroughPanel(hostSupplied, 4, null);

    expect({
      responseToken: body['responseToken'],
      surveyId: body['surveyId'],
      questionId: body['questionId'],
      channel: body['channel'],
      queueName: body['queueName'],
      conversationId: body['conversationId'],
    }).toEqual(hostSupplied);
    expect(body['rating']).toBe(4);
    expect(body['comment']).toBeNull();
  });

  it('PanelBody_ShouldNeverSendAChangedSurveyId_WhenTheFrameContextIsRated', async () => {
    const fixture = loadFixture();
    const mismatch = fixture._examples.rejectedSurveyMismatch.surveyId;
    expect(mismatch).toBe('srv-csat-v2');

    const body = await submitThroughPanel(frameContext(), 3, null);

    expect(body['surveyId']).toBe('srv-csat-v1');
    expect(body['surveyId']).toBe(fixture.surveyId);
    expect(body['surveyId']).not.toBe(mismatch);
  });
});
