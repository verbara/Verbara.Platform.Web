import { parseAttachments, type IncomingAttachment } from './parse-attachments';

/**
 * The WebSocket contract with Platform's `/ws/webchat/{sessionId}` endpoint.
 *
 * Client → Platform: Platform reads `WebChatClientMessage(Type, Text)` and accepts `message` (with a non-empty
 * `text`) and `typing`. Platform → client: `WebChatWsMessage(Type, Data)`, where `Data` is a `MessageEnvelope` of
 * polymorphic `MessageBlock`s discriminated by `$type`. Platform sends `connected` once when the socket is
 * accepted and `message` for every agent reply. Verbatim frames live in `__fixtures__/ws-frames.json`.
 *
 * CSAT (host change csat-reaches-the-customer): the client sends `csat_context_request`; Platform sends the hint
 * `csat_requested` and the answer `csat_context`, whose payload members (`conversationId`, `context`) sit at the top
 * level of the frame, not under `data`. Their verbatim copies live under the fixture file's `csat` key.
 */

/** A visitor message, as Platform's `WebChatClientMessage` reads it. */
export interface ClientMessageFrame {
  type: 'message';
  text: string;
}

/**
 * Asks Platform for the CSAT context of the visitor's session (host change csat-reaches-the-customer,
 * `csat-webchat-frames.v1.json`, member `request`). It carries no member but `type`.
 */
export interface CsatContextRequestFrame {
  type: 'csat_context_request';
}

export type ClientFrame = ClientMessageFrame | CsatContextRequestFrame;

/** Any frame Platform sends. `data` is untrusted until read by {@link readAgentMessage}. */
export interface ServerFrame {
  type: string;
  data?: unknown;
}

/** What an agent reply renders as. */
export interface AgentMessage {
  text: string;
  attachments?: IncomingAttachment[];
}

export function messageFrame(text: string): ClientMessageFrame {
  return { type: 'message', text };
}

export function csatContextRequestFrame(): CsatContextRequestFrame {
  return { type: 'csat_context_request' };
}

/** The six fields of a CSAT context, as `csat-webchat-context.v1.json` names them. */
export interface CsatSocketContext {
  responseToken: string;
  surveyId: string;
  questionId: string;
  channel: string;
  queueName: string;
  conversationId: string;
}

/** The `csat_requested` hint: a conversation of this session was closed. It carries no token. */
export interface CsatRequested {
  conversationId: string;
}

/** The `csat_context` answer: `context` is `null` when there is nothing to rate (not sampled, no secret). */
export interface CsatContextAnswer {
  context: CsatSocketContext | null;
}

const CSAT_CONTEXT_FIELDS = [
  'responseToken',
  'surveyId',
  'questionId',
  'channel',
  'queueName',
  'conversationId',
] as const satisfies readonly (keyof CsatSocketContext)[];

/**
 * Reads the `csat_requested` hint. Its `conversationId` is a top-level member (not under `data`). Returns
 * `undefined` for any other frame and for a hint without a non-empty `conversationId`.
 */
export function readCsatRequested(frame: ServerFrame): CsatRequested | undefined {
  if (frame.type !== 'csat_requested') return undefined;
  const conversationId = str(frame as unknown as Block, 'conversationId');
  return conversationId ? { conversationId } : undefined;
}

/**
 * Reads the `csat_context` answer. `context` is a top-level member (not under `data`). Returns `{ context: null }`
 * for an explicit `null`, the six fields alone (nothing else is kept) when every one is a non-empty string, and
 * `undefined` for any other frame, a missing `context`, or a context missing one of the six.
 */
export function readCsatContext(frame: ServerFrame): CsatContextAnswer | undefined {
  if (frame.type !== 'csat_context') return undefined;
  if (!('context' in frame)) return undefined;
  const raw = (frame as { context?: unknown }).context;
  if (raw === null) return { context: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const block = raw as Block;
  const context = {} as CsatSocketContext;
  for (const field of CSAT_CONTEXT_FIELDS) {
    const value = str(block, field);
    if (!value) return undefined;
    context[field] = value;
  }
  return { context };
}

/** True when `value` is a JSON object with a string `type`, i.e. something that can be a {@link ServerFrame}. */
export function isServerFrame(value: unknown): value is ServerFrame {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { type?: unknown }).type === 'string'
  );
}

type Block = Record<string, unknown>;

function str(block: Block, key: string): string | undefined {
  const v = block[key];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** Only http(s) links, absolute or relative to the widget, become attachments. */
function safeUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const { protocol } = new URL(raw, 'https://relative.invalid/');
    return protocol === 'https:' || protocol === 'http:' ? raw : undefined;
  } catch {
    return undefined;
  }
}

function nameFromUrl(url: string, fallback: string): string {
  const last = url.split(/[?#]/)[0]?.split('/').pop();
  if (!last) return fallback;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

function toAttachment(block: Block, kind: string): Partial<IncomingAttachment> | undefined {
  const url = safeUrl(str(block, 'url'));
  if (!url) return undefined;
  const mimeType = str(block, 'mimeType');
  switch (kind) {
    case 'image':
    case 'video':
      return {
        url,
        name: str(block, 'caption') ?? nameFromUrl(url, kind),
        mimeType: mimeType ?? `${kind}/*`,
      };
    case 'audio':
      return { url, name: nameFromUrl(url, 'audio'), mimeType: mimeType ?? 'audio/*' };
    case 'file':
      return {
        url,
        name: str(block, 'fileName') ?? nameFromUrl(url, 'file'),
        mimeType: mimeType ?? 'application/octet-stream',
      };
    default:
      return undefined;
  }
}

/**
 * Reads an agent reply out of a Platform frame. Text and interactive blocks become the message text, joined in
 * order; image, video, audio and file blocks become attachments. Other block types (location, anything newer)
 * are skipped. Returns null for every frame that is not a `message`, and for a message with nothing to show.
 */
export function readAgentMessage(frame: ServerFrame): AgentMessage | null {
  if (frame.type !== 'message') return null;
  const data = frame.data;
  if (typeof data !== 'object' || data === null) return null;
  const blocks = (data as { blocks?: unknown }).blocks;
  if (!Array.isArray(blocks)) return null;

  const texts: string[] = [];
  const candidates: Partial<IncomingAttachment>[] = [];
  for (const raw of blocks as unknown[]) {
    if (typeof raw !== 'object' || raw === null) continue;
    const block = raw as Block;
    const kind = block['$type'];
    if (kind === 'text') {
      const text = block['text'];
      if (typeof text === 'string') texts.push(text);
    } else if (kind === 'interactive') {
      const body = block['body'];
      if (typeof body === 'string') texts.push(body);
    } else if (typeof kind === 'string') {
      const attachment = toAttachment(block, kind);
      if (attachment) candidates.push(attachment);
    }
  }

  const text = texts.join('\n');
  const attachments = parseAttachments(candidates);
  if (text.length === 0 && !attachments) return null;
  return attachments ? { text, attachments } : { text };
}
