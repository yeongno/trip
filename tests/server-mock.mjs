// AI 서버 테스트용 가짜 Anthropic (functions/ 가 부르는 쪽). 진짜처럼 message_start · message_delta 에 사용량을 싣고, 받은 요청을 남긴다.
// next(모드…): 다음 요청부터 하나씩 꺼내 쓴다. 비면 ok
//   ok · fail500 · fail400(받은 키와 본문을 오류 글에 되돌려 줌) · first-error(200 뒤 첫 이벤트가 오류) · cut(글 도중 끊김) · mid-error(글 도중 오류 이벤트)
//   · silent(헤더도 안 옴) · slow(조각마다 100ms, 40조각) · long(10만 토큰 넘는 프롬프트의 사용량)
//   · { usage, output, before, wait, gate }(정한 사용량으로 답함. before = 답이 시작될 때까지, wait = 첫 글자와 끝 사이의 밀리초, gate = wait 대신 기다릴 약속)
import http from 'node:http';

export const USAGE = {
  start: { input_tokens: 321, cache_creation_input_tokens: 2048, cache_read_input_tokens: 1024, cache_creation: { ephemeral_5m_input_tokens: 2048, ephemeral_1h_input_tokens: 0 }, output_tokens: 3 },
  delta: { output_tokens: 157 }, // 누적값
  long: { input_tokens: 90_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 10_001, output_tokens: 3 },
};
const frame = o => `event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = t => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } });
const start = usage => [
  { type: 'message_start', message: { id: 'msg_mock', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [], stop_reason: null, stop_sequence: null, usage } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'ping' },
];
const finish = [
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: USAGE.delta },
  { type: 'message_stop' },
];
/** ok 모드가 보내는 글자 전체 (서버가 그대로 흘려 주는지 비교) */
export const OK_STREAM = [...start(USAGE.start), text('안녕하세요. 답입니다.'), text(' 끝 🙂'), ...finish].map(frame).join('');

export async function startUpstream(port) {
  const requests = [], modes = [];
  let closed = 0;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    const next = modes.shift() || 'ok', own = typeof next === 'object' ? next : null, mode = own ? 'own' : next;
    requests.push({ method: req.method, path: req.url, headers: req.headers, body: JSON.parse(raw), mode });
    res.on('close', () => { if (!res.writableFinished) closed++; });
    if (own) {
      await sleep(own.before || 0);
      if (res.destroyed) return;
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      res.write([...start(own.usage || USAGE.start), text('답')].map(frame).join(''));
      await (own.gate || sleep(own.wait || 0));
      if (!res.destroyed) res.end(finish.map(e => frame(e.usage && own.output ? { ...e, usage: { output_tokens: own.output } } : e)).join(''));
      return;
    }
    if (mode === 'silent') return;
    if (mode.startsWith('fail')) {
      const status = Number(mode.slice(4));
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: status === 500 ? 'api_error' : 'invalid_request_error', message: `mock failure for key ${req.headers['x-api-key']} body ${raw.slice(0, 400)}` } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    const leak = { type: 'error', error: { type: 'overloaded_error', message: `Overloaded ${req.headers['x-api-key']}` } };
    if (mode === 'first-error') { res.end(frame(leak)); return; }
    if (mode === 'slow') {
      for (const f of start(USAGE.start)) res.write(frame(f));
      for (let i = 0; i < 40 && !res.destroyed; i++) { res.write(frame(text(`조각${i} `))); await sleep(100); }
      if (!res.destroyed) res.end(finish.map(frame).join(''));
      return;
    }
    if (mode === 'cut' || mode === 'mid-error') {
      res.write([...start(USAGE.start), text('여기까지')].map(frame).join(''));
      await sleep(50);
      if (mode === 'mid-error') { res.end(frame(leak)); return; }
      res.write('event: content_block_delta\ndata: {"type":"content_bl'); // 프레임 가운데서
      await sleep(50);
      res.destroy(); return;
    }
    // ok · long: 한글 글자 가운데를 포함해 아무 데서나 잘라 보낸다
    const buf = Buffer.from(mode === 'long' ? [...start(USAGE.long), ...finish].map(frame).join('') : OK_STREAM);
    for (let i = 0; i < buf.length; i += 97) { res.write(buf.subarray(i, i + 97)); if (i % 5 === 0) await sleep(1); }
    res.end();
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); });
  return {
    requests, next: (...m) => modes.push(...m), drop: () => modes.splice(0), get last() { return requests[requests.length - 1]; }, get closed() { return closed; },
    close: () => { server.closeAllConnections(); return new Promise(r => server.close(r)); },
  };
}
