// AI 서버 테스트용 가짜 Anthropic (functions/ 가 부르는 쪽). 진짜처럼 message_start · message_delta 에 사용량을 싣고, 받은 요청을 남긴다.
// next(모드…): 다음 요청부터 하나씩 꺼내 쓴다. 비면 ok
//   ok · fail500 · fail400(받은 키와 본문을 오류 글에 되돌려 줌) · first-error(200 뒤 첫 이벤트가 오류) · cut(글 도중 끊김) · mid-error(글 도중 오류 이벤트)
//   · silent(헤더도 안 옴) · slow(조각마다 100ms, 40조각) · long(10만 토큰 넘는 프롬프트의 사용량)
//   · { usage, output, before, wait, gate }(정한 사용량으로 답함. before = 답이 시작될 때까지, wait = 첫 글자와 끝 사이의 밀리초, gate = wait 대신 기다릴 약속)
import http from 'node:http';
import { gzipSync } from 'node:zlib';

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

/* ── 가짜 레시피 사이트 (functions/recipes.js 가 여는 쪽) ──
   에뮬레이터의 함수는 RECIPE_SITE_URL 이 있으면 *.test 로 가는 연결만 이리로 돌린다. 글은 모두 여기서 지은 것.
   어느 호스트든 /find/<이름> 은 아래 SCREENS 의 검색 화면, /recipe/<번호> 는 레시피, /post/<번호> 는 레시피 자료가 없는 글. ROBOTS 에 없는 호스트의 robots.txt 는 404 */
const ld = (...o) => o.map(x => `<script type="application/ld+json">${typeof x === 'string' ? x : JSON.stringify(x)}</script>`).join('\n');
const html = (body, head = '') => `<!doctype html><html><head><meta charset="utf-8"><title>가짜</title>${head}</head><body>${body}</body></html>`;
export const mockRecipe = (n, extra = {}) => ({
  '@context': 'http://schema.org/', '@type': 'Recipe', name: `시험 볶음밥 ${n}`, author: { '@type': 'Person', name: `요리사${n}` },
  aggregateRating: { '@type': 'AggregateRating', ratingValue: '5', reviewCount: '11' }, totalTime: 'PT15M', recipeYield: '2 servings',
  recipeIngredient: [`밥 ${n}공기`, '간장 1큰술'], recipeInstructions: [{ '@type': 'HowToStep', text: `밥 ${n}공기를 센 불에 2분 볶는다` }, { '@type': 'HowToStep', text: '간장을 넣는다' }], ...extra,
});
/** 사진이 있는 레시피: 대표는 상대 주소, 순서는 http 주소 · 사진 없는 단계 · 대표와 같은 사진 */
const PHOTOS = { image: ['/img/main.jpg', '/img/main-wide.jpg'], recipeInstructions: [{ '@type': 'HowToStep', text: '밥을 볶는다', image: 'http://img.cook.test/1.jpg' }, { '@type': 'HowToStep', text: '간장을 넣는다' }, { '@type': 'HowToStep', text: '접시에 담는다', image: '/img/main.jpg' }] };
const cards = (...ids) => ids.map(n => `<li><a href="/recipe/${n}"><img src="x.jpg"></a>\n<a class=t href='/recipe/${n}'>시험 볶음밥 ${n}</a></li>`).join('');
export const SCREENS = {
  basic: `<a href="/">볶음밥 집</a> <a href="/find/basic?q=김치볶음밥">김치볶음밥</a> <a href="/rank/rice">볶음밥 모음</a>
    <a href="/shop/goods.php?no=1&amp;a=b">볶음밥 그릇</a><a href="/shop/goods.php?no=2&amp;a=b">볶음밥 접시</a><a href="/shop/goods.php?no=3&amp;a=b">볶음밥 팬</a>
    <a href="/recipe/1"><img alt="시험 볶음밥" src="1.jpg"></a><a href="/recipe/2" title="새우 볶음밥"><b>보기</b></a> <a data-x="1" href="/recipe/3#c">새우 볶음 <em>밥</em></a><a href="https://www.s1.test/recipe/4"><img src="4.jpg"></a>
    <a href="/recipe/5">라면</a><a href="https://other.test/recipe/6">볶음밥</a><a href="http://s1.test/recipe/7">볶음밥</a><a href="https://127.0.0.1/recipe/7">볶음밥</a><a href="javascript:alert('볶음밥')">볶음밥</a><a name="볶음밥">볶음밥</a><a href="https://www.s1.test/recipe/4">시험 볶음밥 4</a>`,
  list: ld({ '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', name: '볶음밥', item: 'https://s1.test/rank/rice' }] }, { '@graph': [{ '@type': 'SearchResultsPage', mainEntity: { '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', position: 1, url: 'https://s1.test/recipe/11' }, { '@type': 'ListItem', item: { '@type': 'Recipe', name: '볶음밥', url: '/recipe/12' } }, { '@type': 'ListItem', name: '라면', url: '/recipe/13' }] } }] }) + cards(1, 2),
  empty: '<div id="root"></div><script>window.DATA = ["/recipe/1"]</script>', many: cards(1, 2, 3, 4, 5, 6, 7, 8), popular: cards(1, 2, 301, 302, 303), // 301 별점 4.8 후기 20,000 · 302 별점 2 후기 20,000 · 303 별점 5 후기 2
  names: '<a href="/recipe/501">허브오일 새우 올리브 볶음밥</a><a href="/recipe/502">참치볶음밥</a><a href="/recipe/503">볶음밥 만드는 법</a>',
  blog: [1, 2, 3, 4].map(n => `<a href="/post/${n}">볶음밥 이야기 ${n}</a>`).join('') + cards(9), posts: Array.from({ length: 12 }, (_, n) => `<a href="/post/${n}">볶음밥 이야기 ${n}</a>`).join(''), stuck: cards(1, 201),
  mixed: cards(203, 202, 204, 206, 207, 1), other: cards(208, 2), slow: cards(201, 1, 2), moved: cards(205), secret: '<a href="/secret/recipe/5">볶음밥</a><a href="/secret/recipe/6">볶음밥</a><a href="/to-closed">볶음밥</a><a href="/recipe/7">볶음밥</a>',
};
const ROBOTS = {
  'closed.test': 'User-agent: *\nDisallow: /', 'named.test': 'User-agent: *\nAllow: /\n\nUser-agent: OtherBot\nUser-agent: recipereader\nDisallow: /', 'down.test': 500, 'hidden.test': 403,
  'part.test': 'User-agent: *\r\nDisallow: /secret/ # 여기만', 'welcome.test': 'User-agent: *\nDisallow: /\nUser-agent: RecipeReader\nDisallow:',
};
export async function startRecipeSite(port) {
  const requests = [], robots = [];
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, `https://${req.headers.host}`);
    const send = (body, status = 200, head = {}) => { res.writeHead(status, { 'content-type': 'text/html; charset=UTF-8', ...head }); res.end(body); };
    const go = to => send('', 302, { location: to });
    const slow = async () => { res.writeHead(200, { 'content-type': 'text/html' }); while (!res.destroyed) { res.write('<p>느림</p>'); await sleep(200); } };
    if (u.pathname === '/robots.txt') {
      robots.push(u.hostname);
      const r = ROBOTS[u.hostname] ?? 404;
      return typeof r === 'string' ? send(r, 200, { 'content-type': 'text/plain' }) : send('없음', r);
    }
    requests.push({ host: u.hostname, path: u.pathname, url: req.url, headers: req.headers });
    const screen = /^\/find\/(\w+)$/.exec(u.pathname)?.[1];
    if (screen === 'hang') return slow();
    if (screen) return screen === 'broken' ? send('PRIVATE_SITE_ERROR', 500) : Object.hasOwn(SCREENS, screen) ? send(html(SCREENS[screen])) : send('없음', 404);
    if (u.pathname.startsWith('/post/')) return send(html('<p>레시피 자료 없음</p>'));
    const id = Number(/\/recipe\/(\d+)$/.exec(u.pathname)?.[1]), rated = (ratingValue, ratingCount) => ({ aggregateRating: { ratingValue, ratingCount } });
    if (id === 201) return slow();
    if (id === 202) return send(html(`${'가'.repeat(1_100_000)}${ld(mockRecipe(202))}`)); // 3MB 를 넘음
    if (id === 203) return send(html('<p>레시피 자료 없음</p>'));
    if (id === 204) return send('PRIVATE_SITE_ERROR', 500);
    if (id === 205) return go('/recipe/9');
    if (id === 206) return send('PRIVATE_SITE_ERROR', 403);
    const extra = { 207: { recipeInstructions: undefined }, 208: { name: '라면' }, 301: rated(4.8, 20000), 302: rated(2, 20000), 303: rated(5, 2), 401: PHOTOS, 501: { name: '허브오일 새우 올리브 볶음밥', ...rated(5, 20000) }, 502: { name: '참치볶음밥', ...rated(5, 900) }, 503: { name: '볶음밥 만드는 법', aggregateRating: undefined } }[id];
    if (id) return send(html(ld(mockRecipe(id, extra)), id === 8 ? '<meta content="맛 &amp; 집 > 부엌" property="og:site_name">' : ''));
    const made = {
      '/zip': () => send(gzipSync(html(ld(mockRecipe(7)))), 200, { 'content-encoding': 'gzip' }),
      '/bomb': () => send(gzipSync(Buffer.alloc(40_000_000, 32)), 200, { 'content-encoding': 'gzip' }),
      '/moved': () => go('/recipe/8'), '/loop': () => go('/loop'), '/slow': slow, '/forbidden': () => send('PRIVATE_SITE_ERROR', 403), '/to-closed': () => go('https://closed.test/recipe/8'),
      '/to-http': () => go('http://cook.test/recipe/8'), '/to-local': () => go('https://localhost/recipe/8'), '/to-meta': () => go('https://169.254.169.254/latest'), '/to-port': () => go('https://cook.test:8443/recipe/8'),
      '/json': () => send(JSON.stringify(mockRecipe(7)), 200, { 'content-type': 'application/json' }),
    }[u.pathname];
    return made ? made() : send('없음', 404);
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); });
  return { requests, robots, close: () => { server.closeAllConnections(); return new Promise(r => server.close(r)); } };
}
