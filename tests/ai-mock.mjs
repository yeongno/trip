// 우리 모임 — AI 제공사 가짜 서버 (테스트 전용)
//
// 세 제공사(Anthropic · OpenAI · Gemini)의 모델 목록과 스트리밍 응답(글 · 도구 호출)을 흉내 낸다. 실제 키·실제 호출 없음.
// ai.js 는 localhost/127.0.0.1 에서 ?aimock=<포트> 로 열었을 때만 이 서버로 요청을 보낸다.
//
//   혼자 띄우기:  node tests/ai-mock.mjs [포트=8787]
//   그다음:      http://127.0.0.1:<사이트 포트>/?aimock=8787
//   응답 바꾸기:  curl -X POST "http://127.0.0.1:8787/__mock/mode?m=429"
//   도구 호출:    curl -X POST "http://127.0.0.1:8787/__mock/script" -d '[{"calls":[{"name":"list_groups","args":{}}]},{"text":"끝"}]'
//   받은 요청:    curl "http://127.0.0.1:8787/__mock/requests"
//
// 모드(스트리밍 요청에 적용): ok · slow · xss · max · blocked · refusal · midstream · cut · drop
//                            · 400 · 401 · 402 · 403 · 404 · 413 · 429 · quota · 500 · 529
// 대본(script): 대화 요청마다 하나씩 꺼내 쓴다. { text?, calls?: [{ name, args }], slow? }
//   args 안의 "{{ref:찾을 글}}" 은 요청의 system 글에서 그 글이 있는 줄의 [이름표](예: 준비2)로 바꾼다.
//   도구 호출은 각 제공사의 실제 스트리밍 모양으로 보낸다(Anthropic: thinking+signature · tool_use/input_json_delta,
//   OpenAI: reasoning(encrypted_content) · function_call/arguments.delta, Gemini: functionCall + thoughtSignature).
// 되돌려 보내기 확인: 도구 결과가 실린 요청은 직전 차례가 그대로 되돌아왔는지 본다(생각 블록·서명·추론 항목·thoughtSignature).
//   어긋나면 400 으로 거절하고 요청 기록에 echoError 를 남긴다.
// 키에 BADKEY 가 들어 있으면 모드와 상관없이 401 (모델 목록 포함).
// 사진 입력(영수증): 요청에 사진이 있으면 제공사별 공식 모양인지 확인하고(아니면 400 + imageError),
//   요청 기록에 images: [{ mime, chars, head, mid(가운데 64자), w, h }] 를 남긴다(JPEG 이면 가로·세로).
// 웹 검색(후기 요약): 대본 한 칸에 web 을 주면 제공사 서버가 검색한 것처럼 답한다.
//   { web: { before?, results?: [{ url, title }], error?: '코드', pause?: true, segs?: [{ text, cite?: results 순번 }], noSearch? } }
//   Anthropic: server_tool_use → web_search_tool_result → 글 + citations_delta, pause 면 stop_reason pause_turn(다음 요청이 받은 content 를 그대로 되돌렸는지 확인)
//   OpenAI: web_search_call 항목 → url_citation 이 붙은 글
//
// 경로:  /anthropic/v1/models · /anthropic/v1/messages
//        /openai/v1/models    · /openai/v1/responses
//        /app/chat · /app/status (앱이 주는 AI: functions/README.md 의 약속. 무료 질문을 세고, 요청 모양이 틀리면 400 + 기록에 shapeError)
//          app.next('429:daily_cap', '503:'(코드 없음), 'cut'(글 도중 event: error) …) 다음 요청부터 하나씩 · app.quota(모임, left, limit) · app.paused · app.reject401 = 거절할 횟수 · app.statusFail = /status 가 실패할 횟수
//        /gemini/v1beta/models · /gemini/v1beta/models/{model}:streamGenerateContent?alt=sse
import http from 'node:http';
import { pathToFileURL } from 'node:url';

export const MODES = ['ok', 'slow', 'xss', 'max', 'blocked', 'refusal', 'midstream', 'cut', 'drop', '400', '401', '402', '403', '404', '413', '429', 'quota', '500', '529'];

export const MODELS = {
  anthropic: [ // 일부러 선호 모델을 뒤에 두고, 두 쪽으로 나눠 준다(페이지 넘김 확인)
    { type: 'model', id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', created_at: '2026-06-01T00:00:00Z', max_input_tokens: 200000, max_tokens: 64000 },
    { type: 'model', id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5', created_at: '2026-08-01T00:00:00Z', max_input_tokens: 1000000, max_tokens: 64000 },
    { type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-09-01T00:00:00Z', max_input_tokens: 1000000, max_tokens: 128000 },
    { type: 'model', id: 'claude-mock-tiny', display_name: 'Claude Mock Tiny', created_at: '2026-01-01T00:00:00Z', max_input_tokens: 100000, max_tokens: 4096 },
  ],
  openai: [
    { id: 'text-embedding-9-large', object: 'model', created: 1790000000, owned_by: 'openai' },
    { id: 'gpt-6-luna', object: 'model', created: 1770000000, owned_by: 'openai' },
    { id: 'gpt-6.2-sol', object: 'model', created: 1780000000, owned_by: 'openai' },
    { id: 'gpt-6.2-astra', object: 'model', created: 1785000000, owned_by: 'openai' },
    { id: 'whisper-9', object: 'model', created: 1760000000, owned_by: 'openai' },
    { id: 'gpt-image-9', object: 'model', created: 1760000001, owned_by: 'openai' },
  ],
  gemini: [
    { name: 'models/gemini-embedding-9', displayName: 'Gemini Embedding 9', supportedGenerationMethods: ['embedContent'] },
    { name: 'models/gemini-4-neon', displayName: 'Gemini 4 Neon', supportedGenerationMethods: ['generateContent', 'countTokens'], inputTokenLimit: 1048576, outputTokenLimit: 65536 },
    { name: 'models/gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen', supportedGenerationMethods: ['generateContent', 'countTokens'], inputTokenLimit: 1048576, outputTokenLimit: 65536 },
    { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent', 'countTokens'], inputTokenLimit: 1048576, outputTokenLimit: 65536 },
    { name: 'models/imagen-9', displayName: 'Imagen 9', supportedGenerationMethods: ['predict'] },
  ],
};

// 스트리밍으로 내보낼 글 (조각 단위)
const pieces = s => s.match(/[\s\S]{1,9}/g) || [];
export const TEXT = {
  ok: '세부 여행 일정을 살펴봤어요.\n\n**빈틈**\n- 1/15 저녁이 비어 있어요\n- 1/16 오후에 여유가 있어요\n\n1. 저녁 식당을 정해 보세요\n2. `이심`은 출국 전에 사 두세요\n\n자세한 내용은 https://example.com/cebu-guide 를 참고하세요. 끝.',
  slow: Array.from({ length: 60 }, (_, i) => `느린 답 ${i + 1}번째 줄입니다. `).join(''),
  xss: [
    '점검용 답입니다.',
    '',
    '<img src=x onerror="window.__xss=1"> <script>window.__xss=3</script> <b>굵게아님</b>',
    '[나쁜링크](javascript:window.__xss=2) [데이터링크](data:text/html,<script>window.__xss=4</script>) [http링크](http://example.com/plain)',
    '[좋은링크](https://example.com/a?b=1&c=2) 그리고 **굵게 <i>기울임아님</i>** 와 `코드 <u>밑줄아님</u>`',
    '<a href="javascript:window.__xss=5" onclick="window.__xss=6">클릭</a>',
    '',
    '## 제목 줄',
    '- 목록 하나',
    '- 목록 둘 **굵게**',
    '',
    '```html',
    '<img src=x onerror="window.__xss=7">',
    'const veryLongLineOfCodeThatShouldScrollInsideItsOwnBlockNotThePage = "0123456789012345678901234567890123456789012345678901234567890123456789";',
    '```',
    '',
    '긴주소: https://example.com/' + 'verylongpath/'.repeat(14) + 'end',
    '긴낱말: ' + 'ㅋ'.repeat(120) + ' ' + 'W'.repeat(160),
  ].join('\n'),
  partial: '여기까지는 받았고, ',
  refusal: '이 요청은 도와드릴 수 없어요.',
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const J = o => JSON.stringify(o);

function errBody(pid, status, kind, key, message) {
  // 일부러 받은 키를 메시지에 그대로 되돌려 준다: 화면·콘솔에 원문 메시지를 내보내지 않는지 확인하려고
  const echo = key ? ` (${key})` : '';
  if (pid === 'anthropic') {
    const type = { 401: 'authentication_error', 402: 'billing_error', 403: 'permission_error', 404: 'not_found_error', 413: 'request_too_large', 429: 'rate_limit_error', 500: 'api_error', 529: 'overloaded_error' }[status] || 'invalid_request_error';
    const error = { type, message: message || `mock ${type}${echo}` };
    if (kind === 'quota') error.details = { error_code: 'enforced_spend_limit_reached' };
    return { type: 'error', error, request_id: 'req_mock_0001' };
  }
  if (pid === 'openai') {
    const map = { 401: ['invalid_request_error', 'invalid_api_key'], 403: ['invalid_request_error', 'unsupported_country_region_territory'], 404: ['invalid_request_error', 'model_not_found'], 429: ['rate_limit_error', 'rate_limit_exceeded'], 500: ['server_error', 'server_error'], 529: ['service_unavailable_error', 'server_is_overloaded'] };
    const [type, code] = kind === 'quota' ? ['insufficient_quota', 'credit_balance_exhausted'] : (map[status] || ['invalid_request_error', null]);
    return { error: { message: message || `Mock ${code || type}. Incorrect API key provided${echo}.`, type, param: null, code } };
  }
  // Gemini: 문서의 새 모양(code 가 글자)과 예전 모양(code 가 숫자 + status)을 섞어서 준다
  if (kind === 'badkey') return { error: { code: 400, message: `API key not valid. Please pass a valid API key.${echo}`, status: 'INVALID_ARGUMENT', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }] } };
  if (kind === 'quota') return { error: { code: 'quota_exceeded', message: `mock quota${echo}` } };
  if (status === 429) return { error: { code: 429, message: `mock resource exhausted${echo}`, status: 'RESOURCE_EXHAUSTED' } };
  if (message) return { error: { code: 400, message, status: 'INVALID_ARGUMENT' } };
  const code = { 401: 'authentication', 402: 'payment_required', 403: 'permission_denied', 404: 'model_not_found', 500: 'api_error', 529: 'service_unavailable' }[status] || 'invalid_request';
  return { error: { code, message: `mock ${code}${echo}` } };
}

// 요청의 system 글 (이름표 찾기용)
const systemOf = (pid, body) => (pid === 'anthropic' ? String(body.system || '') : pid === 'openai' ? String(body.instructions || '') : String((body.system_instruction && body.system_instruction.parts && body.system_instruction.parts[0] && body.system_instruction.parts[0].text) || ''));
function resolveRefs(v, sys) {
  if (typeof v === 'string') {
    return v.replace(/\{\{ref:([^}]+)\}\}/g, (_, needle) => {
      const line = sys.split('\n').find(l => l.includes(needle) && /\[[^\]\s]+\d+\]/.test(l));
      const m = line && /\[([^\]\s]+\d+)\]/.exec(line);
      return m ? m[1] : `NOREF(${needle})`;
    });
  }
  if (Array.isArray(v)) return v.map(x => resolveRefs(x, sys));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolveRefs(x, sys)]));
  return v;
}

/** 가짜 서버를 띄운다. { port, url, requests, mode, setMode(), script(), reset(), close() } */
export async function startMock({ port = 0, quiet = true } = {}) {
  const state = { mode: 'ok', requests: [], preflights: [], aborted: 0, script: [], n: 0, issued: { sig: new Set(), tool: new Set(), enc: new Map(), gsig: new Set(), paused: new Set() } };
  const app = { recipes: () => [], recipesFail: [], recipesLag: 0, quotas: new Map(), turns: new Map(), nexts: [], paused: false, reject401: 0, lag: 0, statusFail: 0,
    // 지갑: 계정마다 하나. cost = 요청 하나의 원가, freeOff = 무료 수가 남았어도 잔액으로 (하루 수 · 예산), codes = 코드 → 넣어 줄 양
    purses: new Map(), cost: { basic: 2200, smart: 44000 }, freeOff: false, codes: new Map(), used: new Set(), locked: false, redeemLag: 0, dropRedeem: false, closeFail: 0, closed: [],
    purse(uid, left, top = left) { this.purses.set(uid, { left, top }); },
    wallet(uid) { const w = this.purses.get(uid) || { left: 0, top: 0 }; return { ...w, about: { basic: Math.floor(w.left / 2200), smart: Math.floor(w.left / 44000) } }; },
    // 모임 지갑: 모임마다 하나. old = 모임 지갑을 모르는 예전 서버. busy = 진행 중인 질문이 잡은 양(give.max 에서 빠짐), gives = 된 보태기와 선물(열쇠 → 갈 곳 양). 횟수 · 최소량 · 오류는 둘이 함께
    pots: new Map(), old: false, busy: 0, gives: new Map(), giveLeft: 5, giveLag: 0, dropGive: 0, giveFail: [],
    pot(g, left, top = left) { this.pots.set(g, { left, top }); },
    groupWallet(g) { const w = this.pots.get(g) || { left: 0, top: 0 }; return { ...w, about: { basic: Math.floor(w.left / 2200), smart: Math.floor(w.left / 44000) } }; },
    give(uid) { return { min: 20000, max: Math.max(0, this.wallet(uid).left - this.busy), left: this.giveLeft }; },
    money(uid, g, give) { return { wallet: this.wallet(uid), ...(this.old || g === '_hub' ? {} : { groupWallet: this.groupWallet(g) }), ...(give && !this.old ? { give: this.give(uid) } : {}) }; },
    friends: new Set(), // 서로 친구 (선물할 수 있는 사람의 uid)
    of(g) { if (!this.quotas.has(g)) this.quotas.set(g, { left: 3, limit: 3 }); return this.quotas.get(g); },
    quota(g, left, limit = 3) { this.quotas.set(g, { left, limit }); }, next(...a) { this.nexts.push(...a); } };
  const log = (...a) => { if (!quiet) console.log('[ai-mock]', ...a); };

  const cors = (req, extra = {}) => ({
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': req.headers['access-control-request-headers'] || '*',
    'access-control-allow-private-network': 'true',
    'access-control-max-age': '600',
    'cache-control': 'no-store',
    ...extra,
  });
  const json = (req, res, status, obj, extra) => { res.writeHead(status, cors(req, { 'content-type': 'application/json; charset=utf-8', ...extra })); res.end(J(obj)); };

  // 직전 차례를 그대로 되돌려 보냈는지 (도구 결과가 실린 요청만)
  function echoCheck(pid, body) {
    if (pid === 'anthropic') {
      const ms = Array.isArray(body.messages) ? body.messages : [];
      const last = ms[ms.length - 1];
      const results = last && Array.isArray(last.content) ? last.content.filter(b => b && b.type === 'tool_result') : [];
      if (Array.isArray(body.tools) && body.tools.some(t => !/^web_search_/.test(t.type || '') && t.eager_input_streaming !== true)) return 'tools without eager_input_streaming';
      if (last && last.role === 'assistant') { // pause_turn 이어 받기: 받은 content 그대로 (순서 · 생각 블록 · 검색 결과까지)
        if (state.issued.paused.size && !state.issued.paused.has(J(last.content))) return 'paused assistant content not echoed exactly';
        return state.issued.paused.size ? '' : 'assistant turn last without pause_turn';
      }
      if (!results.length) return '';
      const prev = ms[ms.length - 2];
      if (!prev || prev.role !== 'assistant' || !Array.isArray(prev.content)) return 'no assistant turn before tool_result';
      const th = prev.content[0];
      // 사진을 지운 질문: 앞 내용이 달라졌으니 그 뒤의 생각 블록은 모두 빠져 있어야 함 (남아 있으면 진짜 서버는 400)
      const asked = [...ms].reverse().find(m => m.role === 'user' && (typeof m.content === 'string' || m.content.some(b => b.type === 'text')));
      const gone = !!asked && J(asked.content).includes('영수증 사진은 첫 요청에만');
      if (gone && ms.some(m => Array.isArray(m.content) && m.content.some(b => b.type === 'thinking'))) return 'thinking block bound to a different conversation (image removed)';
      if (!gone && (!th || th.type !== 'thinking' || !state.issued.sig.has(th.signature))) return 'thinking block with signature not echoed first';
      const uses = prev.content.filter(b => b.type === 'tool_use');
      if (!uses.length || !uses.every(u => state.issued.tool.has(u.id) && results.some(r => r.tool_use_id === u.id))) return 'tool_use / tool_result ids do not match';
      if (!results.every(r => uses.some(u => u.id === r.tool_use_id))) return 'tool_result without tool_use';
      return '';
    }
    if (pid === 'openai') {
      const inp = Array.isArray(body.input) ? body.input : [];
      let i = inp.length;
      while (i > 0 && inp[i - 1] && inp[i - 1].type === 'function_call_output') i--;
      const outs = inp.slice(i);
      if (!outs.length) return '';
      for (const o of outs) {
        const fc = inp.findIndex(x => x && x.type === 'function_call' && x.call_id === o.call_id);
        if (fc < 0) return `function_call ${o.call_id} not echoed`;
        const enc = state.issued.enc.get(o.call_id);
        if (enc) {
          const rs = inp.findIndex(x => x && x.type === 'reasoning' && x.encrypted_content === enc);
          if (rs < 0 || rs > fc) return 'reasoning item (encrypted_content) not echoed before function_call';
        }
      }
      return '';
    }
    const cs = Array.isArray(body.contents) ? body.contents : [];
    const last = cs[cs.length - 1];
    const frs = last && Array.isArray(last.parts) ? last.parts.filter(p => p && p.functionResponse) : [];
    if (!frs.length) return '';
    const prev = cs[cs.length - 2];
    if (!prev || prev.role !== 'model' || !Array.isArray(prev.parts)) return 'no model turn before functionResponse';
    const fcs = prev.parts.filter(p => p && p.functionCall);
    if (!fcs.length || !state.issued.gsig.has(fcs[0].thoughtSignature)) return 'first functionCall part without its thoughtSignature';
    if (!frs.every(f => fcs.some(c => c.functionCall.id === f.functionResponse.id && c.functionCall.name === f.functionResponse.name))) return 'functionResponse id/name do not match';
    if (last.role !== 'user') return 'functionResponse not in a user turn';
    return '';
  }

  // 사진 입력(영수증) 모양 확인 — 각 제공사 공식 문서의 모양만 받는다. 어긋나면 400 + 요청 기록에 imageError
  //  Anthropic: messages[].content 의 { type:'image', source:{ type:'base64', media_type, data } } (같은 메시지의 글 블록보다 앞)
  //  OpenAI:    input[] 의 user 메시지 content 배열에 { type:'input_image', image_url:'data:<mime>;base64,…' } + input_text
  //  Gemini:    contents[].parts 의 { inline_data:{ mime_type, data } } + text part
  const B64 = /^[A-Za-z0-9+/]+=*$/;
  // JPEG 의 SOF 표시에서 가로·세로 (줄였는지 확인용)
  function jpegSize(b64) {
    const b = Buffer.from(b64, 'base64');
    if (b[0] !== 0xFF || b[1] !== 0xD8) return {};
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xFF) return {};
      const m = b[i + 1], len = b.readUInt16BE(i + 2);
      if (m >= 0xC0 && m <= 0xC3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      i += 2 + len;
    }
    return {};
  }
  const MIMES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
  function imageCheck(pid, body) {
    const out = [];
    const bad = msg => ({ images: out, err: msg });
    if (pid === 'anthropic') {
      for (const m of Array.isArray(body.messages) ? body.messages : []) {
        const cs = Array.isArray(m.content) ? m.content : [];
        for (const [i, b] of cs.entries()) {
          if (!b || (b.type !== 'image' && !('image_url' in b) && !('inline_data' in b) && !('source' in b))) continue;
          if (b.type !== 'image' || !b.source || b.source.type !== 'base64') return bad('anthropic image block must be { type:image, source:{ type:base64 } }');
          if (!MIMES.includes(b.source.media_type)) return bad(`anthropic media_type ${b.source.media_type}`);
          if (typeof b.source.data !== 'string' || !B64.test(b.source.data) || /^data:/.test(b.source.data)) return bad('anthropic data must be bare base64');
          if (m.role !== 'user') return bad('anthropic image outside user turn');
          if (!cs.slice(i + 1).some(x => x && x.type === 'text')) return bad('anthropic image should come before the text block');
          out.push({ mime: b.source.media_type, data: b.source.data });
        }
      }
    } else if (pid === 'openai') {
      for (const m of Array.isArray(body.input) ? body.input : []) {
        if (!m || !Array.isArray(m.content)) continue;
        for (const b of m.content) {
          if (!b || (b.type !== 'input_image' && !('image_url' in b) && b.type !== 'image')) continue;
          if (b.type !== 'input_image' || typeof b.image_url !== 'string') return bad('openai image must be { type:input_image, image_url }');
          const mm = /^data:(image\/[a-z]+);base64,(.+)$/.exec(b.image_url);
          if (!mm || !MIMES.includes(mm[1]) || !B64.test(mm[2])) return bad('openai image_url must be a base64 data URL');
          if (b.detail && !['auto', 'low', 'high', 'original'].includes(b.detail)) return bad(`openai detail ${b.detail}`);
          if (m.role !== 'user' || !m.content.some(x => x && x.type === 'input_text')) return bad('openai image needs a user message with input_text');
          out.push({ mime: mm[1], data: mm[2] });
        }
      }
    } else {
      for (const c of Array.isArray(body.contents) ? body.contents : []) {
        for (const p of Array.isArray(c.parts) ? c.parts : []) {
          if (!p || (!('inline_data' in p) && !('inlineData' in p))) continue;
          const d = p.inline_data || p.inlineData;
          const mime = d && (d.mime_type || d.mimeType);
          if (!d || !MIMES.includes(mime) || typeof d.data !== 'string' || !B64.test(d.data)) return bad('gemini inline_data must be { mime_type, data(base64) }');
          if (c.role !== 'user' || !c.parts.some(x => x && typeof x.text === 'string')) return bad('gemini image needs a user turn with a text part');
          out.push({ mime, data: d.data });
        }
      }
    }
    return { images: out, err: '' };
  }

  // 프레임을 일부러 어중간한 곳(한글 글자 중간 포함)에서 잘라 보낸다: 받는 쪽 버퍼 처리를 확인
  async function writeFrame(res, frame, n) {
    const buf = Buffer.from(frame, 'utf8');
    if (n % 3 === 1 && buf.length > 12) {
      const cut = Math.floor(buf.length / 2) + 1;
      res.write(buf.subarray(0, cut)); await sleep(4); res.write(buf.subarray(cut));
    } else res.write(buf);
  }

  /** 앱이 주는 AI 의 서버 흉내 (functions/README.md) */
  async function appRoute(req, res, u, path, raw) {
    const body = raw ? JSON.parse(raw) : null, rec = { provider: 'app', method: req.method, path, query: Object.fromEntries(u.searchParams), headers: { ...req.headers }, body };
    state.requests.push(rec);
    const fail = (status, code) => { rec.status = status; return json(req, res, status, code ? { error: { code, message: `MOCK-ENGLISH ${code} claude` } } : { oops: 'MOCK-ENGLISH' }); };
    if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]*$/.test(String(req.headers.authorization || ''))) return fail(401, 'unauthenticated');
    if (app.reject401 > 0) { app.reject401--; return fail(401, 'unauthenticated'); }
    const me = JSON.parse(Buffer.from(req.headers.authorization.split('.')[1], 'base64url')).user_id;
    rec.uid = me;
    if (path === '/status' && app.statusFail > 0) { app.statusFail--; return fail(500, 'internal'); }
    if (req.method === 'GET' && path === '/status') { const g = u.searchParams.get('group'), out = { ...app.of(g), tier: 'basic', paused: app.paused, ...app.money(me, g, true) }; if (app.lag) await sleep(app.lag); return json(req, res, 200, out); }
    if (req.method === 'POST' && path === '/redeem') {
      if (Object.keys(body || {}).join() !== 'code') { rec.shapeError = 'redeem body'; return fail(400, 'invalid_request'); }
      if (app.redeemLag) await sleep(app.redeemLag);
      const id = String(body.code).toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
      if (app.locked) return fail(429, 'code_locked');
      if (app.used.has(`${me} ${id}`)) return fail(409, 'code_used');
      if (!app.codes.has(id)) return fail(404, 'code_invalid');
      const left = app.wallet(me).left + app.codes.get(id);
      app.used.add(`${me} ${id}`); app.purse(me, left);
      if (app.dropRedeem) { app.dropRedeem = false; res.writeHead(200, cors(req, { 'content-type': 'application/json' })); res.write('{"wal'); await sleep(50); res.destroy(); return; } // 들어갔는데 답이 오지 못함
      return json(req, res, 200, { wallet: app.wallet(me) });
    }
    if (req.method === 'POST' && (path === '/group/give' || path === '/gift')) {
      const gift = path === '/gift', { micro: n, key: k } = body || {}, g = (body || {})[gift ? 'to' : 'group'];
      if (Object.keys(body || {}).sort().join() !== (gift ? 'key,micro,to' : 'group,key,micro') || !g || g === '_hub' || !Number.isInteger(n) || n < 1 || !/^[A-Za-z0-9_-]{8,40}$/.test(k)) { rec.shapeError = 'give body'; return fail(400, 'invalid_request'); }
      if (app.giveLag) await sleep(app.giveLag);
      const [status, code] = String(app.giveFail.shift() || '').split(':');
      if (status) return fail(Number(status), code);
      const id = `${me} ${k}`, was = app.gives.get(id), give = app.give(me);
      if (was && was !== `${g} ${n}`) return fail(409, 'give_conflict');
      if (!was) {
        if (gift && !app.friends.has(g)) return fail(403, 'not_friend');
        if (n < give.min) return fail(400, 'give_too_small');
        if (give.left < 1) return fail(429, 'give_daily_cap');
        if (n > app.wallet(me).left) return fail(402, 'give_short');
        if (n > give.max) return fail(429, 'wallet_busy');
        const w = app.wallet(me), p = app.groupWallet(g);
        app.gives.set(id, `${g} ${n}`); app.giveLeft--;
        app.purse(me, w.left - n, w.top); if (gift) app.purse(g, app.wallet(g).left + n); else app.pot(g, p.left + n);
      }
      if (app.dropGive > 0) { app.dropGive--; res.writeHead(200, cors(req, { 'content-type': 'application/json' })); res.write('{"wal'); await sleep(50); res.destroy(); return; } // 옮겼는데 답이 오지 못함
      return json(req, res, 200, app.money(me, gift || app.left ? '_hub' : g, true)); // left: 그사이 모임에서 나감 (groupWallet 칸이 없음)
    }
    if (req.method === 'POST' && path === '/wallet/close') {
      if (raw) rec.shapeError = 'close body';
      if (app.closeFail > 0) { app.closeFail--; return fail(500, 'internal'); }
      app.purses.delete(me); app.closed.push(me);
      return json(req, res, 200, { wallet: app.wallet(me) });
    }
    if (req.method === 'POST' && path === '/recipes') { // 레시피 찾기: q + 선택 칸(pages 검색 화면 0~3개 · lang · only 는 true 이고 pages 가 있을 때만) 이나 url. app.recipes(body) 가 돌려주는 것들, recipesFail: ['502:recipes_unavailable', …] 차례로
      const ks = Object.keys(body || {}).sort().join(), { q = '', pages = [], url = '', lang = '', only } = body || {}, web = v => typeof v === 'string' && /^https:\/\//.test(v);
      if (!(ks === 'url' ? web(url) : /^(lang,)?(only,)?(pages,)?q$/.test(ks) && typeof q === 'string' && q.length >= 1 && q.length <= 40 && Array.isArray(pages) && pages.length <= 3 && pages.every(web) && typeof lang === 'string' && lang.length <= 40 && (only === undefined || (only === true && pages.length > 0)))) { rec.shapeError = 'recipes body'; return fail(400, 'bad_request'); }
      if (app.recipesLag) await sleep(app.recipesLag);
      const [status, code] = String(app.recipesFail.shift() || '').split(':');
      if (status) return fail(Number(status), code);
      return json(req, res, 200, { items: app.recipes(body) || [] });
    }
    if (req.method !== 'POST' || path !== '/chat') return fail(404, 'not_found');
    const r = body.request || {}, ms = Array.isArray(r.messages) ? r.messages : [];
    const wrong = Object.keys(body).sort().join() !== 'group,kind,request,tier,turn' || !['basic', 'smart'].includes(body.tier) ? 'body keys'
      : body.tier === 'smart' && r.tool_choice && !['auto', 'none'].includes(r.tool_choice.type) ? 'smart tool_choice'
      : !/^[A-Za-z0-9_-]{8,40}$/.test(body.turn) ? 'turn' : !['chat', 'draft', 'receipt', 'places', 'trip'].includes(body.kind) || (body.group === '_hub') !== (body.kind === 'trip') ? 'kind'
      : Object.keys(r).some(k => !['system', 'messages', 'tools', 'tool_choice', 'max_tokens'].includes(k)) ? 'request keys'
      : !ms.length || ms.length > 60 || ms[0].role !== 'user' || ms[ms.length - 1].role !== 'user' ? 'messages'
      : (r.tools || []).some(t => 'type' in t || !t.name || !t.input_schema) ? 'tools' : echoCheck('anthropic', r);
    const ic = imageCheck('anthropic', r);
    rec.images = ic.images.map(x => ({ mime: x.mime, mid: x.data.slice(Math.floor(x.data.length / 2), Math.floor(x.data.length / 2) + 64), ...(x.mime === 'image/jpeg' ? jpegSize(x.data) : {}) }));
    if (wrong || ic.err) { rec.shapeError = wrong || ic.err; return fail(400, 'invalid_request'); }
    const q = app.of(body.group), was = app.turns.get(body.turn), next = app.nexts.shift() || '';
    if (was && (was.group !== body.group || was.n >= 8)) return fail(409, 'turn_conflict');
    const pot = app.old || body.group === '_hub' ? 0 : app.groupWallet(body.group).left, w = { left: app.wallet(me).left + pot }, free = q.left > 0 && !app.paused && !app.freeOff;
    if (!was && body.tier === 'smart' && !w.left) return fail(402, 'wallet_empty');
    if (!was && body.tier === 'basic' && !free && !w.left && next !== '402:free_exhausted' && app.paused) return fail(503, 'budget_paused');
    if (!was && body.tier === 'basic' && !free && !w.left) return fail(402, 'free_exhausted');
    const [status, code] = next.split(':');
    if (/^\d+$/.test(status)) return fail(Number(status), code); // 502 · 504 는 뺀 것을 돌려주므로 세지 않은 것과 같음
    const t = was || { group: body.group, n: 0, tier: body.tier, pay: body.tier === 'basic' && free ? 'free' : pot ? 'group' : 'wallet' };
    t.n++; app.turns.set(body.turn, t);
    if (!was && t.pay === 'free') q.left--;
    rec.charged = !was; rec.pay = t.pay;
    const quota = last => `event: quota\ndata: ${J({ ...q, tier: t.tier, pay: t.pay, ...app.money(me, body.group, last) })}\n\nevent: something_new\ndata: {"x":1}\n\n`;
    const step0 = next === 'cut' ? null : state.script.shift();
    const step = step0 && { ...step0, calls: (step0.calls || []).map(c => ({ ...c, args: resolveRefs(c.args || {}, String(r.system || '')) })) };
    // 가짜 제공사의 스트림 앞뒤에 quota 를 붙임
    const head = res.writeHead.bind(res), end = res.end.bind(res);
    res.writeHead = (...a) => { head(...a); res.write(quota()); };
    res.end = () => {
      if (t.pay === 'group') app.pot(body.group, Math.max(0, app.groupWallet(body.group).left - app.cost[t.tier]), app.groupWallet(body.group).top);
      if (t.pay === 'wallet') app.purse(me, Math.max(0, app.wallet(me).left - app.cost[t.tier]), app.wallet(me).top);
      return next === 'cut' ? end() : end(quota(true));
    };
    await stream(req, res, 'anthropic', 'claude-mock-hidden', next === 'cut' ? 'midstream' : state.mode, step);
  }

  // 웹 검색이 섞인 답 (모양은 각 제공사 공식 문서대로)
  async function webStream({ res, pid, model, id, web, slow, send, isClosed }) {
    const results = web.results || [], segs = web.segs || [];
    if (slow) await sleep(1500);
    if (isClosed()) return;
    if (pid === 'anthropic') {
      const out = [], put = async (start, deltas, full) => {
        const index = out.length; out.push(full);
        await send('content_block_start', { type: 'content_block_start', index, content_block: start });
        for (const d of deltas) await send('content_block_delta', { type: 'content_block_delta', index, delta: d });
        await send('content_block_stop', { type: 'content_block_stop', index });
      };
      await send('message_start', { type: 'message_start', message: { id: `msg_web_${id}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } });
      const sig = `sig-web-${id}`;
      await put({ type: 'thinking', thinking: '', signature: '' }, [{ type: 'signature_delta', signature: sig }], { type: 'thinking', thinking: '', signature: sig });
      if (web.before) await put({ type: 'text', text: '' }, pieces(web.before).map(t => ({ type: 'text_delta', text: t })), { type: 'text', text: web.before });
      if (!web.noSearch) {
        const tid = `srvtoolu_${id}`, input = { query: '방문 후기' };
        await put({ type: 'server_tool_use', id: tid, name: 'web_search', input: {} }, pieces(J(input)).map(p => ({ type: 'input_json_delta', partial_json: p })), { type: 'server_tool_use', id: tid, name: 'web_search', input });
        const content = web.error ? { type: 'web_search_tool_result_error', error_code: web.error } : results.map((x, k) => ({ type: 'web_search_result', url: x.url, title: x.title, encrypted_content: `ENC-${id}-${k}`, page_age: null }));
        const rb = { type: 'web_search_tool_result', tool_use_id: tid, content };
        await put(rb, [], rb);
      }
      for (const s of segs) {
        const cites = s.cite == null ? [] : [{ type: 'web_search_result_location', url: results[s.cite].url, title: results[s.cite].title, encrypted_index: `IDX-${id}`, cited_text: 'CITEDTEXT' }];
        await put({ type: 'text', text: '', ...(cites.length ? { citations: [] } : {}) }, [...cites.map(c => ({ type: 'citations_delta', citation: c })), ...pieces(s.text).map(t => ({ type: 'text_delta', text: t }))], { type: 'text', text: s.text, ...(cites.length ? { citations: cites } : {}) });
      }
      state.issued.paused.clear();
      if (web.pause) state.issued.paused.add(J(out));
      await send('message_delta', { type: 'message_delta', delta: { stop_reason: web.pause ? 'pause_turn' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 42 } });
      await send('message_stop', { type: 'message_stop' });
      res.end(); return;
    }
    let seq = 0, oi = 0;
    const base = { id: `resp_web_${id}`, object: 'response', model, output: [] }, done = [];
    const ev = (t, o) => send(t, { type: t, sequence_number: seq++, ...o });
    await ev('response.created', { response: { ...base, status: 'in_progress' } });
    if (!web.noSearch) {
      const ws = { id: `ws_${id}`, type: 'web_search_call', status: 'completed', action: { type: 'search', query: '방문 후기' } };
      await ev('response.output_item.added', { output_index: oi, item: { ...ws, status: 'in_progress' } });
      await ev('response.web_search_call.searching', { output_index: oi, item_id: ws.id });
      await ev('response.web_search_call.completed', { output_index: oi, item_id: ws.id });
      await ev('response.output_item.done', { output_index: oi++, item: ws }); done.push(ws);
    }
    const mid = `msg_web_${id}`, annotations = [];
    let text = '';
    for (const s of segs) { const at = text.length; text += s.text; if (s.cite != null) annotations.push({ type: 'url_citation', start_index: at, end_index: text.length, url: results[s.cite].url, title: results[s.cite].title }); }
    await ev('response.output_item.added', { output_index: oi, item: { id: mid, type: 'message', role: 'assistant', status: 'in_progress', content: [] } });
    for (const p of pieces(text)) await ev('response.output_text.delta', { item_id: mid, output_index: oi, content_index: 0, delta: p });
    for (const [k, a] of annotations.entries()) await ev('response.output_text.annotation.added', { item_id: mid, output_index: oi, content_index: 0, annotation_index: k, annotation: a });
    const msg = { id: mid, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations }] };
    await ev('response.output_item.done', { output_index: oi, item: msg }); done.push(msg);
    await ev('response.completed', { response: { ...base, status: 'completed', output: done } });
    res.end();
  }

  async function stream(req, res, pid, model, mode, step) {
    res.writeHead(200, cors(req, { 'content-type': 'text/event-stream; charset=utf-8', connection: 'keep-alive', 'x-accel-buffering': 'no' }));
    let closed = false, n = 0, seq = 0;
    res.on('close', () => { if (!res.writableEnded) { closed = true; state.aborted++; } });
    const nl = pid === 'gemini' ? '\r\n' : '\n';
    const send = async (event, data) => { if (closed) return; await writeFrame(res, `${event && pid !== 'gemini' ? `event: ${event}${nl}` : ''}data: ${J(data)}${nl}${nl}`, n++); };
    const text = step ? String(step.text || '') : mode === 'slow' ? TEXT.slow : mode === 'xss' ? TEXT.xss : mode === 'midstream' || mode === 'cut' ? TEXT.partial : mode === 'refusal' ? TEXT.refusal : mode === 'blocked' ? '' : TEXT.ok;
    const gap = (step ? step.slow : mode === 'slow') ? 110 : 35;
    const chunks = pieces(text);
    const calls = step && Array.isArray(step.calls) ? step.calls : [];
    const id = ++state.n;
    if (step && step.web) return webStream({ res, pid, model, id, web: step.web, slow: !!step.slow, send, isClosed: () => closed });

    if (pid === 'anthropic') {
      const sig = `sig-mock-${id}`;
      state.issued.sig.add(sig);
      await send('message_start', { type: 'message_start', message: { id: `msg_mock_${id}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
      await send('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } });
      await send('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'MOCK-THINKING-보이면-안됨' } });
      await send('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: sig } });
      await send('content_block_stop', { type: 'content_block_stop', index: 0 });
      let idx = 1;
      if (text || !calls.length) {
        await send('content_block_start', { type: 'content_block_start', index: idx, content_block: { type: 'text', text: '' } });
        await send('ping', { type: 'ping' });
        for (const c of chunks) { if (closed) return; await send('content_block_delta', { type: 'content_block_delta', index: idx, delta: { type: 'text_delta', text: c } }); await sleep(gap); }
        if (!step && mode === 'cut') { res.destroy(); return; }
        if (!step && mode === 'midstream') { await send('error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }); res.end(); return; }
        await send('content_block_stop', { type: 'content_block_stop', index: idx });
        idx++;
      }
      for (const [k, c] of calls.entries()) {
        const tid = `toolu_mock_${id}_${k}`;
        state.issued.tool.add(tid);
        await send('content_block_start', { type: 'content_block_start', index: idx, content_block: { type: 'tool_use', id: tid, name: c.name, input: {} } });
        await send('content_block_delta', { type: 'content_block_delta', index: idx, delta: { type: 'input_json_delta', partial_json: '' } });
        for (const p of pieces(c.raw != null ? c.raw : J(c.args || {}))) { if (closed) return; await send('content_block_delta', { type: 'content_block_delta', index: idx, delta: { type: 'input_json_delta', partial_json: p } }); await sleep(5); }
        await send('content_block_stop', { type: 'content_block_stop', index: idx });
        idx++;
      }
      const stop = calls.length ? 'tool_use' : (!step && mode === 'max') ? 'max_tokens' : (!step && (mode === 'refusal' || mode === 'blocked')) ? 'refusal' : 'end_turn';
      await send('message_delta', { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 42 } });
      await send('message_stop', { type: 'message_stop' });
      res.end(); return;
    }

    if (pid === 'openai') {
      const base = { id: `resp_mock_${id}`, object: 'response', model, output: [] };
      const done = [];
      let oi = 0;
      await send('response.created', { type: 'response.created', sequence_number: seq++, response: { ...base, status: 'in_progress' } });
      await send('response.in_progress', { type: 'response.in_progress', sequence_number: seq++, response: { ...base, status: 'in_progress' } });
      if (!closed) res.write(': keep-alive\n\n');
      if (step) { // 추론 항목: 끝난 항목에만 encrypted_content 가 다 들어 있음
        const enc = `enc-mock-${id}`;
        await send('response.output_item.added', { type: 'response.output_item.added', sequence_number: seq++, output_index: oi, item: { id: `rs_mock_${id}`, type: 'reasoning', summary: [], encrypted_content: 'enc-PARTIAL' } });
        const rs = { id: `rs_mock_${id}`, type: 'reasoning', summary: [], encrypted_content: enc };
        await send('response.output_item.done', { type: 'response.output_item.done', sequence_number: seq++, output_index: oi, item: rs });
        done.push(rs); oi++;
        calls.forEach((c, k) => state.issued.enc.set(`call_mock_${id}_${k}`, enc));
      }
      if (text || !calls.length) {
        const mid = `msg_mock_${id}`;
        await send('response.output_item.added', { type: 'response.output_item.added', sequence_number: seq++, output_index: oi, item: { id: mid, type: 'message', role: 'assistant', status: 'in_progress', content: [] } });
        await send('response.content_part.added', { type: 'response.content_part.added', sequence_number: seq++, item_id: mid, output_index: oi, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } });
        const ev = !step && mode === 'refusal' ? 'response.refusal.delta' : 'response.output_text.delta';
        for (const c of chunks) { if (closed) return; await send(ev, { type: ev, sequence_number: seq++, item_id: mid, output_index: oi, content_index: 0, delta: c }); await sleep(gap); }
        if (!step && mode === 'cut') { res.destroy(); return; }
        if (!step && mode === 'midstream') { await send('error', { type: 'error', sequence_number: seq++, code: 'server_error', message: 'The server had an error', param: null }); res.end(); return; }
        if (step || mode !== 'refusal') await send('response.output_text.done', { type: 'response.output_text.done', sequence_number: seq++, item_id: mid, output_index: oi, content_index: 0, text });
        const msg = { id: mid, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] };
        if (step) await send('response.output_item.done', { type: 'response.output_item.done', sequence_number: seq++, output_index: oi, item: msg });
        done.push(msg); oi++;
      }
      for (const [k, c] of calls.entries()) {
        const fc = { id: `fc_mock_${id}_${k}`, type: 'function_call', call_id: `call_mock_${id}_${k}`, name: c.name, arguments: '', status: 'in_progress' };
        await send('response.output_item.added', { type: 'response.output_item.added', sequence_number: seq++, output_index: oi, item: fc });
        const args = c.raw != null ? c.raw : J(c.args || {});
        for (const p of pieces(args)) { if (closed) return; await send('response.function_call_arguments.delta', { type: 'response.function_call_arguments.delta', sequence_number: seq++, item_id: fc.id, output_index: oi, delta: p }); await sleep(5); }
        await send('response.function_call_arguments.done', { type: 'response.function_call_arguments.done', sequence_number: seq++, item_id: fc.id, output_index: oi, arguments: args });
        const full = { ...fc, arguments: args, status: 'completed' };
        await send('response.output_item.done', { type: 'response.output_item.done', sequence_number: seq++, output_index: oi, item: full });
        done.push(full); oi++;
      }
      if (!step && (mode === 'max' || mode === 'blocked')) {
        await send('response.incomplete', { type: 'response.incomplete', sequence_number: seq++, response: { ...base, status: 'incomplete', incomplete_details: { reason: mode === 'max' ? 'max_output_tokens' : 'content_filter' } } });
      } else {
        await send('response.completed', { type: 'response.completed', sequence_number: seq++, response: { ...base, status: 'completed', output: step ? done : [], usage: { input_tokens: 100, output_tokens: 42, total_tokens: 142 } } });
      }
      res.end(); return;
    }

    // Gemini: event 줄 없이 data 만, 줄 끝은 \r\n
    const cand = (parts, finish) => ({ candidates: [{ content: { parts, role: 'model' }, ...(finish ? { finishReason: finish } : {}), index: 0 }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 42, totalTokenCount: 142 }, modelVersion: model });
    if (!step && mode === 'blocked') { await send('', { promptFeedback: { blockReason: 'SAFETY' }, usageMetadata: { promptTokenCount: 100 } }); res.end(); return; }
    await send('', { candidates: [{ content: { parts: [{ text: 'MOCK-THINKING-보이면-안됨', thought: true }], role: 'model' }, index: 0 }] });
    for (const c of chunks) { if (closed) return; await send('', cand([{ text: c }])); await sleep(gap); }
    if (!step && mode === 'cut') { res.destroy(); return; }
    if (!step && mode === 'midstream') { await send('', { error: { code: 503, message: 'The model is overloaded.', status: 'UNAVAILABLE' } }); res.end(); return; }
    if (calls.length) {
      const gsig = `gsig-mock-${id}`;
      state.issued.gsig.add(gsig);
      // 병렬 호출: 서명은 첫 functionCall part 에만
      await send('', cand(calls.map((c, k) => ({ functionCall: { id: `fc-g-${id}-${k}`, name: c.name, args: c.args || {} }, ...(k === 0 ? { thoughtSignature: gsig } : {}) }))));
      await send('', cand([{ text: '' }], 'STOP'));
      res.end(); return;
    }
    // 끝 조각: 빈 글자 + 서명 (문서: 서명이 빈 글자 part 에 올 수 있음)
    await send('', cand(!step && mode === 'refusal' ? [] : [{ text: '', thoughtSignature: `gsig-text-${id}` }], !step && mode === 'max' ? 'MAX_TOKENS' : !step && mode === 'refusal' ? 'SAFETY' : 'STOP'));
    res.end();
  }

  const server = http.createServer(async (req, res) => {
    req.setEncoding('utf8'); // 본문을 조각마다 글자로 바꾸면 조각 경계에 걸린 한글이 깨짐 (system 글이 요청마다 달라 보이던 간헐 실패)
    const u = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method === 'OPTIONS') {
        state.preflights.push({ path: u.pathname, headers: String(req.headers['access-control-request-headers'] || ''), method: String(req.headers['access-control-request-method'] || '') });
        res.writeHead(204, cors(req)); res.end(); return;
      }
      // 제어용
      if (u.pathname === '/__mock/mode') { const m = u.searchParams.get('m') || 'ok'; if (!MODES.includes(m)) return json(req, res, 400, { ok: false, modes: MODES }); state.mode = m; return json(req, res, 200, { ok: true, mode: m }); }
      if (u.pathname === '/__mock/requests') return json(req, res, 200, { mode: state.mode, aborted: state.aborted, preflights: state.preflights, requests: state.requests });
      if (u.pathname === '/__mock/reset') { state.requests.length = 0; state.preflights.length = 0; state.aborted = 0; state.mode = 'ok'; state.script.length = 0; return json(req, res, 200, { ok: true }); }
      if (u.pathname === '/__mock/script') {
        let raw = ''; for await (const c of req) raw += c;
        try { const steps = JSON.parse(raw || '[]'); if (!Array.isArray(steps)) throw new Error('array'); state.script.push(...steps); return json(req, res, 200, { ok: true, queued: state.script.length }); } catch (e) { return json(req, res, 400, { ok: false }); }
      }

      if (u.pathname.startsWith('/app/')) { let raw = ''; for await (const c of req) raw += c; await appRoute(req, res, u, u.pathname.slice(4), raw); return; }
      const m = /^\/(anthropic|openai|gemini)(\/.*)$/.exec(u.pathname);
      if (!m) return json(req, res, 404, { error: { message: 'mock: unknown path' } });
      const pid = m[1], path = m[2];
      let raw = '';
      for await (const c of req) raw += c;
      let body = null;
      if (raw) { try { body = JSON.parse(raw); } catch (e) { body = { __invalid_json: raw.slice(0, 200) }; } }
      const hdr = req.headers;
      const key = pid === 'anthropic' ? String(hdr['x-api-key'] || '') : pid === 'openai' ? String(hdr.authorization || '').replace(/^Bearer /, '') : String(hdr['x-goog-api-key'] || '');
      const rec = { provider: pid, method: req.method, path, query: Object.fromEntries(u.searchParams), headers: { ...hdr }, body, mode: state.mode };
      state.requests.push(rec);
      log(req.method, u.pathname, state.mode);

      // 키는 헤더로만: 주소에 실려 오면 거절
      if (u.searchParams.has('key') || u.searchParams.has('api_key')) return json(req, res, 400, { error: { message: 'mock: key must not be in the URL' } });
      // 제공사별 필수 헤더
      const missing = !key
        || (pid === 'anthropic' && (!hdr['anthropic-version'] || hdr['anthropic-dangerous-direct-browser-access'] !== 'true'))
        || (pid === 'openai' && !/^Bearer \S+$/.test(String(hdr.authorization || '')));
      if (missing) return json(req, res, 401, errBody(pid, 401, '', ''));
      if (key.includes('BADKEY')) return pid === 'gemini' ? json(req, res, 400, errBody(pid, 400, 'badkey', key)) : json(req, res, 401, errBody(pid, 401, '', key));

      // 모델 목록
      if (req.method === 'GET' && pid === 'anthropic' && path === '/v1/models') {
        const all = MODELS.anthropic, after = u.searchParams.get('after_id');
        const page = after ? all.slice(all.findIndex(x => x.id === after) + 1) : all.slice(0, 2);
        const more = !after && all.length > 2;
        return json(req, res, 200, { data: page, first_id: page[0] ? page[0].id : null, has_more: more, last_id: page.length ? page[page.length - 1].id : null });
      }
      if (req.method === 'GET' && pid === 'openai' && path === '/v1/models') return json(req, res, 200, { object: 'list', data: MODELS.openai });
      if (req.method === 'GET' && pid === 'gemini' && path === '/v1beta/models') return json(req, res, 200, { models: MODELS.gemini });

      // 대화(스트리밍)
      let model = '';
      if (req.method === 'POST' && pid === 'anthropic' && path === '/v1/messages') model = body && body.model;
      else if (req.method === 'POST' && pid === 'openai' && path === '/v1/responses') model = body && body.model;
      else {
        const g = pid === 'gemini' && req.method === 'POST' ? /^\/v1beta\/models\/([^/:]+):streamGenerateContent$/.exec(path) : null;
        if (!g) return json(req, res, 404, { error: { message: 'mock: unknown endpoint' } });
        if (u.searchParams.get('alt') !== 'sse') return json(req, res, 400, { error: { code: 'invalid_request', message: 'mock: alt=sse required' } });
        model = decodeURIComponent(g[1]);
      }
      if (!body || body.__invalid_json) return json(req, res, 400, errBody(pid, 400, '', ''));
      if (pid !== 'gemini' && body.stream !== true) return json(req, res, 400, errBody(pid, 400, '', ''));
      const bad = echoCheck(pid, body);
      if (bad) { rec.echoError = bad; return json(req, res, 400, errBody(pid, 400, '', '', `mock: ${bad}`)); }
      const ic = imageCheck(pid, body);
      rec.images = ic.images.map(x => ({ mime: x.mime, chars: x.data.length, head: x.data.slice(0, 48), mid: x.data.slice(Math.floor(x.data.length / 2), Math.floor(x.data.length / 2) + 64), ...(x.mime === 'image/jpeg' ? jpegSize(x.data) : {}) }));
      if (ic.err) { rec.imageError = ic.err; return json(req, res, 400, errBody(pid, 400, '', '', `mock: ${ic.err}`)); }

      // 대본이 있으면 대본 먼저 (모드는 무시)
      if (state.script.length) {
        const step0 = state.script.shift();
        const step = { ...step0, calls: (step0.calls || []).map(c => ({ ...c, args: resolveRefs(c.args || {}, systemOf(pid, body)) })) };
        rec.step = step;
        await stream(req, res, pid, String(model || ''), 'ok', step);
        return;
      }
      const mode = state.mode;
      if (mode === 'drop') { req.socket.destroy(); return; } // 응답 없이 끊음 → 브라우저에서는 fetch TypeError
      if (mode === 'quota') return json(req, res, 429, errBody(pid, 429, 'quota', key));
      if (/^\d+$/.test(mode)) return json(req, res, Number(mode), errBody(pid, Number(mode), '', key), mode === '429' ? { 'retry-after': '20' } : {});
      await stream(req, res, pid, String(model || ''), mode, null);
    } catch (e) {
      try { if (!res.headersSent) json(req, res, 500, { error: { message: 'mock crashed' } }); else res.destroy(); } catch (e2) { /* 닫힘 */ }
      log('error', e && e.message);
    }
  });

  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const actual = server.address().port;
  return {
    port: actual,
    url: `http://127.0.0.1:${actual}`,
    app,
    requests: state.requests,
    preflights: state.preflights,
    get mode() { return state.mode; },
    get aborted() { return state.aborted; },
    get pending() { return state.script.length; },
    setMode(m) { if (!MODES.includes(m)) throw new Error(`unknown mock mode: ${m}`); state.mode = m; },
    script(steps) { state.script.push(...steps); },
    clearScript() { state.script.length = 0; },
    reset() { state.requests.length = 0; state.preflights.length = 0; state.aborted = 0; state.mode = 'ok'; state.script.length = 0; },
    close() { return new Promise(r => { server.closeAllConnections && server.closeAllConnections(); server.close(() => r()); }); },
  };
}

// 직접 실행했을 때
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2] || process.env.AI_MOCK_PORT || 8787);
  const mock = await startMock({ port, quiet: false });
  console.log(`ai-mock listening on ${mock.url}`);
  console.log(`  open the app on localhost/127.0.0.1 with ?aimock=${mock.port}`);
  console.log(`  modes: ${MODES.join(' ')}   (POST ${mock.url}/__mock/mode?m=<mode>)`);
  console.log(`  tool calls: POST ${mock.url}/__mock/script  body: [{"calls":[{"name":"list_groups","args":{}}]},{"text":"..."}]`);
}
