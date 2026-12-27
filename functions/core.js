// 바깥(네트워크 · Firestore)에 닿지 않는 계산: 요청 확인과 만들기, 원가, 한국 시간
import { DEFAULT_TIER, EXTRA_TOKENS, HUB, IMAGE_TOKENS, KINDS, MAX_MESSAGES, MAX_OUTPUT_TOKENS, OUTPUT_BYTES_PER_TOKEN, OUTPUT_TOKENS_PER_S, PRICES, TIERS, TYPICAL } from './config.js';

/** 정해 둔 오류. message 는 개발자용 짧은 영어이고, 받은 값이나 제공사 원문을 넣지 않는다 */
export class Fail extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const bad = message => new Fail(400, 'invalid_request', message);

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const EPHEMERAL = { type: 'ephemeral' };

export const kstDay = ms => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
export const kstMonth = ms => kstDay(ms).slice(0, 7);

/** Firestore 문서 id 로 쓸 수 있는 글자인지 (모임 id · uid) */
export function docId(v, name) {
  if (typeof v !== 'string' || !v || v.length > 200 || v.includes('/') || /^\.\.?$|^__.*__$/.test(v)) throw bad(`${name} is invalid`);
  return v;
}
export const groupId = v => (v === HUB ? v : docId(v, 'group'));

/* ── 제공사로 보낼 요청: 아는 칸만 옮겨 담는다 ── */
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const BLOCKS = ['text', 'image', 'tool_use', 'tool_result', 'thinking', 'redacted_thinking'];

// 생각 블록은 받은 그대로 돌려보내야 해서 칸을 고르지 않고 cache_control 만 뺀다(캐시 자리는 서버가 정함)
function block(b, count, nested = false) {
  if (!isObj(b) || !BLOCKS.includes(b.type)) throw bad('unsupported content block');
  const { cache_control, ...rest } = b;
  if (b.type === 'image') {
    const s = b.source;
    if (!isObj(s) || s.type !== 'base64' || !IMAGE_TYPES.includes(s.media_type) || typeof s.data !== 'string') throw bad('images must be base64');
    count.images++; count.imageBytes += s.data.length;
    return { type: 'image', source: { type: 'base64', media_type: s.media_type, data: s.data } };
  }
  if (b.type === 'tool_result' && Array.isArray(b.content)) {
    if (nested) throw bad('unsupported content block');
    rest.content = b.content.map(x => block(x, count, true));
  }
  return rest;
}

function messagesOf(list, count) {
  if (!Array.isArray(list) || !list.length || list.length > MAX_MESSAGES) throw bad(`messages must have 1 to ${MAX_MESSAGES} items`);
  const out = list.map(m => {
    if (!isObj(m) || !['user', 'assistant'].includes(m.role)) throw bad('message role is invalid');
    if (typeof m.content === 'string') return { role: m.role, content: m.content };
    if (!Array.isArray(m.content)) throw bad('message content is invalid');
    return { role: m.role, content: m.content.map(b => block(b, count)) };
  });
  if (out[0].role !== 'user' || out[out.length - 1].role !== 'user') throw bad('messages must start and end with user');
  return out;
}

function systemOf(v) {
  if (v == null || v === '') return null;
  const list = typeof v === 'string' ? [{ type: 'text', text: v }] : v;
  if (!Array.isArray(list) || !list.every(b => isObj(b) && b.type === 'text' && typeof b.text === 'string')) throw bad('system is invalid');
  const out = list.filter(b => b.text).map(b => ({ type: 'text', text: b.text }));
  return out.length ? out : null;
}

function toolsOf(v) {
  if (v == null) return [];
  if (!Array.isArray(v)) throw bad('tools is invalid');
  return v.map(t => {
    if (!isObj(t)) throw bad('tools is invalid');
    if (t.type !== undefined && t.type !== 'custom') throw bad('server tools are not allowed');
    if (typeof t.name !== 'string' || !isObj(t.input_schema)) throw bad('tools need name and input_schema');
    const out = { name: t.name, input_schema: t.input_schema };
    if (typeof t.description === 'string') out.description = t.description;
    if (typeof t.eager_input_streaming === 'boolean') out.eager_input_streaming = t.eager_input_streaming;
    return out;
  });
}

function toolChoiceOf(v) {
  if (!isObj(v) || !['auto', 'any', 'tool', 'none'].includes(v.type) || (v.type === 'tool' && typeof v.name !== 'string')) throw bad('tool_choice is invalid');
  return {
    type: v.type,
    ...(v.type === 'tool' ? { name: v.name } : {}),
    ...(typeof v.disable_parallel_tool_use === 'boolean' && v.type !== 'none' ? { disable_parallel_tool_use: v.disable_parallel_tool_use } : {}),
  };
}

/** 클라이언트 본문 → { group, turn, kind, tier, body, maxInput, counts }. 모델은 질문의 등급이 정해진 뒤에 넣는다 */
export function readChat(input) {
  if (!isObj(input) || !isObj(input.request)) throw bad('body must be JSON with request');
  const group = groupId(input.group);
  if (typeof input.turn !== 'string' || !/^[A-Za-z0-9_-]{8,40}$/.test(input.turn)) throw bad('turn is invalid');
  const q = input.request, count = { images: 0, imageBytes: 0 };
  const system = systemOf(q.system), tools = toolsOf(q.tools), messages = messagesOf(q.messages, count);
  if (q.max_tokens !== undefined && !(Number.isInteger(q.max_tokens) && q.max_tokens > 0)) throw bad('max_tokens is invalid');

  // 캐시 자리 둘: 도구 정의의 끝, system 의 끝. 순서가 tools → system → messages 라 system 이 바뀌어도 도구 쪽은 다시 쓴다
  if (tools.length) tools[tools.length - 1].cache_control = EPHEMERAL;
  if (system) system[system.length - 1].cache_control = EPHEMERAL;

  const body = { max_tokens: Math.min(q.max_tokens ?? MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS), stream: true };
  if (tools.length) {
    body.tools = tools;
    if (q.tool_choice != null) body.tool_choice = toolChoiceOf(q.tool_choice);
  }
  if (system) body.system = system;
  body.messages = messages;
  return {
    group, turn: input.turn, kind: KINDS.includes(input.kind) ? input.kind : 'chat',
    tier: typeof input.tier === 'string' && Object.hasOwn(TIERS, input.tier) ? input.tier : DEFAULT_TIER, body,
    maxInput: Buffer.byteLength(JSON.stringify(body)) - count.imageBytes + count.images * IMAGE_TOKENS + EXTRA_TOKENS,
    counts: { images: count.images, tools: tools.length, messages: messages.length },
  };
}

/* ── 사용량과 원가 ── */
const USAGE = { input: 'input_tokens', output: 'output_tokens', cacheWrite: 'cache_creation_input_tokens', cacheRead: 'cache_read_input_tokens' };
export const noUsage = () => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0 });
/** message_start 와 message_delta 의 usage 를 겹쳐 쓴다 (message_delta 의 값은 누적이라 더하지 않음) */
export function mergeUsage(u, raw) {
  if (isObj(raw)) for (const [k, name] of Object.entries(USAGE)) if (Number.isFinite(raw[name])) u[k] = raw[name];
  return u;
}
/** 마이크로 달러(정수) */
export function costMicro(model, u) {
  const p = PRICES[model], r = p.over && u.input + u.cacheWrite + u.cacheRead > p.over ? p.long : p.base;
  return Math.round(u.input * r.input + u.output * r.output + u.cacheWrite * r.write + u.cacheRead * r.read);
}
/** 요청 하나가 쓸 수 있는 최대량: 입력은 가장 비싼 캐시 쓰기로, 출력은 상한까지 */
export const mostMicro = (tier, q) => costMicro(TIERS[tier], { input: 0, output: q.body.max_tokens, cacheWrite: q.maxInput, cacheRead: 0 });
/** 끝까지 받지 못한 지갑 길 요청: 받은 글의 바이트로 어림한 출력 토큰과, 걸린 시간에 더 썼을 수 있는 출력 토큰 */
export function guessOutput({ reported, bytes, ms, max }) {
  const output = Math.min(max, Math.max(reported, Math.ceil(bytes / OUTPUT_BYTES_PER_TOKEN)));
  return { output, most: Math.min(max, Math.max(output, Math.ceil(ms / 1000 * OUTPUT_TOKENS_PER_S))) };
}
/** 화면에 줄 지갑 모양 */
export function walletView(w) {
  const left = w?.micro || 0;
  const about = Object.fromEntries(Object.entries(TIERS).map(([tier, model]) => [tier, Math.floor(left / costMicro(model, { ...noUsage(), ...TYPICAL }))]));
  return { left, top: w?.top || 0, about };
}

/** 사람이 적은 코드 → 문서 id: 대문자로, 빈칸과 - 를 빼고, 헷갈리는 O 는 0 으로 I · L 은 1 로. 코드일 수 없는 글이면 '' */
export function codeId(v) {
  if (typeof v !== 'string' || v.length > 100) return '';
  const id = v.normalize('NFKC').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-Z]{8,32}$/.test(id) ? id : '';
}

/* ── SSE 를 프레임(빈 줄까지)으로 나누기. raw 는 받은 글자 그대로 ── */
export async function* sseFrames(stream) {
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of stream) {
    buf += dec.decode(chunk, { stream: true });
    for (let m; (m = /\r?\n\r?\n/.exec(buf));) {
      const raw = buf.slice(0, m.index + m[0].length);
      buf = buf.slice(raw.length);
      const data = raw.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('\n');
      let json = null;
      try { json = JSON.parse(data); } catch { /* 주석 줄 등 */ }
      yield { raw, data: isObj(json) ? json : {} };
    }
  }
}
