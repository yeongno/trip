// 스모크 테스트: 고효율(HEIC) 사진 (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=heic
// 에뮬레이터 한 계정(하나, 주인). 크롬은 HEIC 를 스스로 못 열어서 vendor/libheif(워커)의 진짜 변환을 봄
// 견본(tests/fixtures/, 직접 만든 네 색 그림 320×240): plain.heic = 왼위 빨강 · 오른위 초록 · 왼아래 파랑 · 오른아래 노랑
//   rot6.heic = 같은 그림을 시계 방향 90도로 돌려 보여야 하는 파일(화면에서는 240×320) · p3.heic = 색 공간이 Display P3(아이폰처럼)
//   large.heic = 같은 네 색을 3300×2476 으로(줄이는 길) · multi.heic = 빨강 · 초록 · 파랑 세 장이 든 파일, 대표는 둘째(초록)
//   JPG 만 고르면 라이브러리를 받지 않음 → 연결이 끊긴 채 HEIC 를 고르면 안내 → 연결되면 같은 사진이 됨 → 피드에 JPEG 로(색 · 방향) · 여러 장은 고른 순서대로, 워커 하나로
//   → 이름이 .jpg 이고 형식이 빈 HEIC → 깨진 HEIC · 너무 큰 HEIC 안내, 그다음 사진은 됨 → 첨부 · 프로필 사진 → 안 쓰면 워커를 끝냄
import { readFileSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

export async function heicFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, text, signedIn, hasToast, goTab, closeSheets, onHub, openCard, toHub,
    shotsAt, noSideScroll, restGet, restList, fields, ymdOff, mkGroup, sleep, SHOTS, join, png } = h;
  const fixture = n => join(SHOTS, '..', 'fixtures', n);
  const RED = [220, 30, 30], GREEN = [30, 180, 60], BLUE = [30, 60, 220], YELLOW = [240, 200, 30];
  const PLAIN = [RED, GREEN, BLUE, YELLOW], ROT = [BLUE, RED, YELLOW, GREEN]; // 왼위 · 오른위 · 왼아래 · 오른아래
  const until = async (fn, what, ms = 25000) => {
    const t0 = Date.now();
    for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${what}`); await sleep(200); }
  };
  // 올릴 파일
  const dir = join(tmpdir(), 'uritrip-heic');
  mkdirSync(dir, { recursive: true });
  const plain = readFileSync(fixture('plain.heic'));
  const file = (name, buf) => { const p = join(dir, name); writeFileSync(p, buf); return p; };
  const pngPath = file('plain.png', png(1200, 800));
  const cutPath = file('cut.heic', plain.subarray(0, plain.length - 250));     // 그림 자료의 뒤가 잘림
  const textPath = file('text.heic', Buffer.from('not really an heic file, just some text')); // 머리부터 HEIC 가 아님
  const huge = Buffer.from(plain), at = huge.indexOf('ispe');                    // 크기 칸만 1억 800만 화소로: 풀기 전에 거절되는지
  huge.writeUInt32BE(12000, at + 8); huge.writeUInt32BE(9000, at + 12);
  const hugePath = file('huge.heic', huge);

  const ctx = await browser.createBrowserContext();
  const H = await open(ctx, `${BASE}?emu&as=hana`, 'HEIC');
  await signedIn(H);
  await onHub(H);
  const gid = await mkGroup(H, { 이름: '고효율 여행', kind: 'trip', 시작일: ymdOff(20), 종료일: ymdOff(22), 멤버: 'Hana', 외화: 'USD' });
  await H.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid);
  await openCard(H, gid);
  await goTab(H, 'feed');

  // 라이브러리 요청: 워커 스크립트(worker.js)가 늘 처음이라 그 요청으로 셈 (라이브러리 두 파일은 그 워커만 받음)
  const libReq = () => H.requests.filter(u => u.includes('vendor/libheif'));
  const workers = () => H.workers().filter(w => w.url().includes('vendor/libheif'));
  const clear = () => H.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  const fileInput = '.ov.open input[type=file]';
  const compose = async () => {
    await clear();
    await tap(H, (await H.$('#view .composer')) ? '#view .composer' : '#fab');
    await sheetReady(H, fileInput);
  };
  const cancel = () => tap(H, '.ov.open .sheet-f [data-close]'); // 취소: 뒤로 · Esc 와 달리 고른 사진을 남기지 않음
  const pick = async (...paths) => (await H.$(fileInput)).uploadFile(...paths);
  const ready = n => H.waitForFunction(k => document.querySelectorAll('.ov.open .cmp-ph img').length === k && !document.querySelector('.ov.open .cmp-ph .spin') && !document.querySelector('.ov.open [data-ok]').disabled, {}, n);
  /** 글을 올리고, 저장된 사진 문서(진짜 저장된 바이트)를 순서대로 */
  const post = async body => {
    await H.type('.ov.open textarea[name="text"]', body);
    await tap(H, '.ov.open [data-ok]');
    await H.waitForFunction(b => S.data.피드.some(r => r.본문 === b) && !UP.size, {}, body);
    const ids = await H.evaluate(b => photosOf(S.data.피드.find(r => r.본문 === b)).map(p => p.id), body);
    return Promise.all(ids.map(photoDoc));
  };
  const photoDoc = async id => { const { doc } = await until(async () => { const r = await restGet(`groups/${gid}/photos/${id}`); return r.status === 200 && r; }, `사진 문서 ${id}`); return { mime: doc.fields.mime.stringValue, b64: doc.fields.data.bytesValue, w: Number(doc.fields.w.integerValue), h: Number(doc.fields.h.integerValue) }; };
  /** 그림의 네 귀퉁이 안쪽 색 (저장된 것 그대로) */
  const corners = src => H.evaluate(async s => {
    const im = new Image(); im.src = s; await im.decode();
    const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
    return { w: c.width, h: c.height, px: [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]].map(([a, b]) => [...x.getImageData(Math.floor(c.width * a), Math.floor(c.height * b), 1, 1).data].slice(0, 3)) };
  }, src);
  const near = (px, want, d = 14) => px.every((p, i) => p.every((v, k) => Math.abs(v - want[i][k]) <= d));
  const isJpeg = d => d.mime === 'image/jpeg' && Buffer.from(d.b64, 'base64').subarray(0, 3).toString('hex') === 'ffd8ff';
  const url = d => `data:${d.mime};base64,${d.b64}`;

  /* ══════════ 1. 보통 사진만 고르면 라이브러리를 받지 않음 ══════════ */
  await compose();
  await pick(pngPath);
  await ready(1);
  await H.evaluate(async () => { // JPG 도
    const c = document.createElement('canvas'); c.width = 800; c.height = 600; c.getContext('2d').fillRect(0, 0, 800, 600);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.8)), t = new DataTransfer(), i = document.querySelector('.ov.open input[type=file]');
    t.items.add(new File([b], 'photo.jpg', { type: 'image/jpeg' })); i.files = t.files; i.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await ready(2);
  check(libReq().length === 0 && workers().length === 0 && await H.evaluate(() => !HEIF.w), 'JPG · PNG 만 고르면 vendor/libheif 요청 0건 · 워커 없음', libReq());

  /* ══════════ 2. 도구를 못 받을 때(연결 끊김) → 안내 → 다시 고르면 됨 ══════════ */
  H.offline = true;
  await H.setOfflineMode(true);
  await clear();
  await pick(fixture('plain.heic'));
  await hasToast(H, '여는 도구를 받지 못했어요');
  const t1 = await text(H, '#toasts');
  check(t1.includes('HEIC(고효율) 사진을 여는 도구를 받지 못했어요. 인터넷 연결을 확인하고') && !t1.includes('손상') && await H.evaluate(() => document.querySelectorAll('.ov.open .cmp-ph').length === 2 && !HEIF.w),
    '연결이 끊겨 변환 도구를 못 받으면: 도구를 못 받았다는 안내(파일 탓을 하지 않음), 앞서 고른 사진은 그대로', t1);
  await H.setOfflineMode(false);
  H.offline = false;
  await pick(fixture('plain.heic'));
  await ready(3);
  check(libReq().some(u => /vendor\/libheif\/worker\.js\?v=\d/.test(u)), '연결된 뒤 같은 사진을 다시 고르면 도구를 받아서 됨 (주소에 ?v=)', libReq());
  // 워커는 떴는데 라이브러리 파일을 못 받음 · 너무 오래 걸림 → 같은 안내, 워커는 끝내고 다음엔 새로
  for (const [what, on, off] of [
    ['라이브러리 파일을 못 받으면', () => { window.realWorker = Worker; window.Worker = class extends realWorker { constructor(u) { super(URL.createObjectURL(new Blob([`importScripts(${JSON.stringify(new URL(u, location.href).href)});self.fetch=()=>Promise.reject(new Error('x'))`]))); } }; heifStop(); }, () => { window.Worker = window.realWorker; }],
    ['시간이 너무 걸리면', () => { HEIF.wait = 1; heifStop(); }, () => { HEIF.wait = 60000; }]]) {
    await clear();
    await H.evaluate(on);
    await pick(fixture('plain.heic'));
    await hasToast(H, '여는 도구를 받지 못했어요');
    check(await H.evaluate(() => !HEIF.w), `${what}: 같은 안내 · 워커를 끝냄`);
    await H.evaluate(off);
  }
  await pick(fixture('plain.heic'));
  await ready(4);
  ok('그다음에는 새 워커로 다시 됨');
  await cancel();

  /* ══════════ 3. 피드: HEIC → JPEG, 색과 방향 · 여러 장은 순서대로 워커 하나로 ══════════ */
  await compose();
  let most = 0;
  const watch = setInterval(() => { most = Math.max(most, workers().length); }, 20);
  await pick(fixture('plain.heic'), fixture('rot6.heic'), pngPath, fixture('p3.heic'));
  const spin = await H.evaluate(() => ({ spin: document.querySelectorAll('.ov.open .cmp-ph .spin').length, ok: document.querySelector('.ov.open [data-ok]').disabled }));
  await ready(4);
  clearInterval(watch);
  check(spin.spin > 0 && spin.ok, '바꾸는 동안: 사진 칸에 도는 표시, 올리기 버튼은 잠김', spin);
  await shotsAt(H, 'heic-composer', 360, 640);
  const [a, b, c, d] = await post('고효율 네 장');
  const [ca, cb, cd] = await Promise.all([a, b, d].map(x => corners(url(x))));
  check([a, b, c, d].every(isJpeg) && a.w === 320 && a.h === 240 && ca.w === 320 && ca.h === 240 && near(ca.px, PLAIN), 'HEIC 사진이 JPEG 로 저장됨, 네 귀퉁이 색이 맞음 (320×240)', ca);
  check(b.w === 240 && b.h === 320 && near(cb.px, ROT), '돌려 찍은 HEIC(orientation 6): 바로 선 모양(240×320)으로, 두 번 돌리지 않음', cb);
  check(c.w === 1080 && c.h === 720, '섞어 고른 보통 사진도 고른 자리 그대로', { w: c.w, h: c.h });
  check(near(cd.px, [[217, 42, 51], [0, 182, 28], [61, 60, 208], [120, 120, 120]]), 'Display P3 사진(아이폰)은 색이 옅어지지 않게 sRGB 로 바꿈', cd);
  check(most === 1, 'HEIC 여러 장도 워커 하나로 한 장씩', most);
  await compose();
  await pick(fixture('large.heic'), fixture('multi.heic'));
  await ready(2);
  const [lg, mu] = await post('큰 사진과 여러 장 든 사진'), cl = await corners(url(lg)), cm = await corners(url(mu));
  check(lg.w === 1080 && lg.h === 810 && near(cl.px, PLAIN), '큰 HEIC(3300×2476): 긴 변 1080 으로 줄여도 색과 방향이 맞음', cl);
  check(near(cm.px, [GREEN, GREEN, GREEN, GREEN]), '여러 장이 든 HEIC: 대표 사진을 올림', cm);

  /* ══════════ 4. 이름이 .jpg 이고 형식이 빈 HEIC (안드로이드) · 깨진 HEIC · 너무 큰 HEIC ══════════ */
  const drop = (sel, name, type, b64) => H.evaluate((sel, name, type, b64) => {
    const bin = atob(b64), t = new DataTransfer(), i = document.querySelector(sel);
    t.items.add(new File([Uint8Array.from(bin, x => x.charCodeAt(0))], name, { type })); i.files = t.files; i.dispatchEvent(new Event('change', { bubbles: true }));
  }, sel, name, type, b64);
  await compose();
  await drop(fileInput, 'IMG_2041.jpg', '', plain.toString('base64'));
  await ready(1);
  await drop(fileInput, 'IMG_2042.jpg', 'image/jpeg', readFileSync(fixture('rot6.heic')).toString('base64'));
  await ready(2);
  ok('이름이 .jpg 이고 형식이 비었거나 image/jpeg 인 HEIC 도 열림 (파일 머리로 알아봄)');
  for (const [p, part, what] of [[cutPath, '손상됐을 수', '뒤가 잘린 HEIC'], [textPath, '손상됐을 수', '이름만 .heic 인 파일'], [hugePath, '너무 커서', '1억 800만 화소 HEIC']]) {
    await clear();
    await pick(p);
    await hasToast(H, part);
    const t = await text(H, '#toasts');
    check(t.includes('HEIC(고효율) 사진') && !/[·•—–]/.test(t) && await H.evaluate(() => document.querySelectorAll('.ov.open .cmp-ph').length === 2), `${what}: ‘${part}…’ 안내, 앞서 고른 사진은 그대로`, t);
  }
  await pick(fixture('plain.heic'));
  await ready(3);
  const after = await post('깨진 사진 다음');
  check(after.length === 3 && near((await corners(url(after[0]))).px, PLAIN) && near((await corners(url(after[1]))).px, ROT) && near((await corners(url(after[2]))).px, PLAIN), '깨진 HEIC · 너무 큰 HEIC 다음에 고른 정상 사진은 그대로 됨 (색 · 방향)');
  // 바꾸는 동안 뺀 사진이 깨진 것이어도 다른 사진이 빠지지 않음
  await compose();
  await pick(pngPath);
  await ready(1);
  await H.evaluate(() => { const r = HEIF; r.tail = new Promise(res => { r.go = res; }); }); // 앞 사진이 아직 안 끝난 것처럼 붙잡아 둠
  await clear();
  await pick(cutPath);
  await H.waitForFunction(() => document.querySelectorAll('.ov.open .cmp-ph').length === 2);
  await sleep(300);
  await H.evaluate(() => { document.querySelectorAll('.ov.open .cmp-ph [data-rm]')[1].click(); HEIF.go(); });
  await H.evaluate(() => HEIF.tail);
  await sleep(300);
  check(await H.evaluate(() => document.querySelectorAll('.ov.open .cmp-ph img').length === 1 && !document.querySelector('#toasts').textContent.trim()), '바꾸는 동안 뺀 사진이 깨졌어도 다른 사진은 그대로 · 안내 없음');
  await cancel();

  // 고른 파일이 도중에 없어짐 (안드로이드의 사진 고르기는 임시 파일을 주고, 시스템이 치우면 다시 못 읽음)
  const dead = i => H.evaluate(async i => { try { await picked[i].slice(0, 16).arrayBuffer(); return ''; } catch (e) { return e.name; } }, i);
  const again = (sel, i) => H.evaluate((sel, i) => { // 이미 못 읽는 파일을 고른 것처럼
    const t = new DataTransfer(), el = document.querySelector(sel);
    t.items.add(picked[i]); el.files = t.files; el.dispatchEvent(new Event('change', { bubbles: true }));
  }, sel, i);
  const gone = [file('gone1.heic', readFileSync(fixture('rot6.heic'))), file('gone2.heic', plain), file('gone3.png', readFileSync(pngPath))];
  await compose();
  await H.evaluate(() => {
    document.querySelector('.ov.open').addEventListener('change', e => { if (e.target.type === 'file' && !window.picked) window.picked = [...e.target.files]; }, true);
    HEIF.tail = new Promise(res => { HEIF.go = res; });
  });
  await pick(...gone);
  await H.waitForFunction(() => document.querySelectorAll('.ov.open .cmp-ph').length === 3);
  await sleep(500);
  gone.forEach(p => rmSync(p));
  const lost = [await dead(0), await dead(1), await dead(2)];
  await H.evaluate(() => HEIF.go());
  await ready(3);
  check(lost.every(Boolean), '(준비) 지운 파일은 고른 File 로도 못 읽음', lost);
  check(await H.evaluate(() => !document.querySelector('#toasts').textContent.includes('못했어요')), '차례를 기다리는 동안 원본 파일이 없어져도 고른 사진이 모두 준비됨');
  for (const [i, what] of [[0, 'HEIC'], [2, 'PNG']]) {
    await clear();
    await again(fileInput, i);
    await hasToast(H, '고른 파일을 읽지 못했어요. 다시 골라 주세요.');
    check(await H.evaluate(() => document.querySelectorAll('.ov.open .cmp-ph').length === 3 && !document.querySelector('#toasts').textContent.includes('손상')), `못 읽는 ${what} 파일: 다시 골라 달라는 안내(손상됐다고 하지 않음), 앞서 고른 사진은 그대로`);
  }
  await cancel();

  /* ══════════ 5. 첨부 (형식이 빈 .jpg 도) ══════════ */
  await goTab(H, 'plan');
  await H.evaluate(() => openForm('일정'));
  await sheetReady(H, '.ov.open [data-att-input]');
  await H.type('.ov.open input[name="제목"]', '고효율 첨부');
  await (await H.$('.ov.open [data-att-input]')).uploadFile(fixture('rot6.heic'));
  await drop('.ov.open [data-att-input]', 'IMG_2043.jpg', '', plain.toString('base64'));
  await H.waitForFunction(() => document.querySelectorAll('.ov.open .att-row').length === 2 && !document.querySelector('.ov.open .att-list .spin'));
  await tap(H, '.ov.open [data-save], .ov.open .sheet-f .btn.primary');
  await H.waitForFunction(() => { const r = S.data.일정.find(x => x.제목 === '고효율 첨부'); return !!r && attOf(r).length === 2 && !ATT_UP.size; });
  const atts = await H.evaluate(() => attOf(S.data.일정.find(x => x.제목 === '고효율 첨부')).map(x => ({ id: x.id, n: x.이름, w: x.w, h: x.h })));
  const [d1, d2] = await Promise.all(atts.map(x => photoDoc(x.id)));
  check(isJpeg(d1) && isJpeg(d2) && atts[0].n === 'rot6.jpg' && atts[0].w === 240 && atts[0].h === 320 && near((await corners(url(d1))).px, ROT) && near((await corners(url(d2))).px, PLAIN), '일정 첨부: HEIC 가 JPEG 로, 이름은 .jpg 로, 색과 방향이 맞음', atts);

  // 준비하는 동안 한 장 더 골라도 앞서 고른 것이 그대로
  await H.evaluate(() => openForm('일정'));
  await sheetReady(H, '.ov.open [data-att-input]');
  await clear();
  await again('.ov.open [data-att-input]', 1);
  await hasToast(H, '고른 파일을 읽지 못했어요. 다시 골라 주세요.');
  check(await H.evaluate(() => !document.querySelector('.ov.open .att-row')), '첨부: 못 읽는 파일은 같은 안내, 줄이 남지 않음');
  await clear();
  await H.evaluate(() => { HEIF.tail = new Promise(res => { HEIF.go = res; }); });
  await (await H.$('.ov.open [data-att-input]')).uploadFile(fixture('rot6.heic'), pngPath);
  await H.waitForFunction(() => document.querySelectorAll('.ov.open .att-row').length === 2);
  await (await H.$('.ov.open [data-att-input]')).uploadFile(pngPath);
  await H.waitForFunction(() => document.querySelectorAll('.ov.open .att-row').length === 3 && document.querySelectorAll('.ov.open .att-list .spin').length === 1);
  await H.evaluate(() => { HEIF.go(); return HEIF.tail; });
  await H.waitForFunction(() => !document.querySelector('.ov.open .att-list .spin'));
  await sleep(300);
  const more = await H.evaluate(() => ({ n: document.querySelectorAll('.ov.open .att-row').length, t: document.querySelector('#toasts').textContent.trim() }));
  check(more.n === 3 && !/Cannot|null|열 수 없/.test(more.t), '첨부를 준비하는 동안 한 장 더 골라도 세 장이 모두 남음', more);
  await closeSheets(H);

  /* ══════════ 6. 프로필 사진 (가운데 정사각형) ══════════ */
  await toHub(H);
  await tap(H, '#me-btn');
  await sheetReady(H, '.ov.open .av-grid');
  await (await H.$('.ov.open .prof-up input[type=file]')).uploadFile(fixture('rot6.heic'));
  await H.waitForSelector('.ov.open .av-o[data-pick="up"][aria-checked="true"] img');
  const av = await H.$eval('.ov.open .av-o[data-pick="up"] img', i => i.src), ac = await corners(av);
  check(/^data:image\/(webp|jpeg);/.test(av) && av.length <= 6000 && ac.w === ac.h && near(ac.px, ROT, 24), '프로필 사진: HEIC 도 정사각형 작은 사진으로, 방향이 맞음', { len: av.length, ...ac });
  await again('.ov.open .prof-up input[type=file]', 1);
  await H.waitForFunction(() => document.querySelector('.ov.open').textContent.includes('고른 파일을 읽지 못했어요. 다시 골라 주세요.'));
  check(await H.$eval('.ov.open .av-o[data-pick="up"]', b => b.getAttribute('aria-checked') === 'true'), '프로필: 못 읽는 파일도 같은 안내, 고른 사진은 그대로');
  await H.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); // 낮은 화면: 오류 글이 창의 맨 아래에 생김
  await (await H.$('.ov.open .prof-up input[type=file]')).uploadFile(cutPath);
  await H.waitForSelector('.ov.open .prof-err:not([hidden])');
  check((await text(H, '.ov.open .prof-err')).includes('HEIC(고효율) 사진을 열 수 없어요') && await H.$eval('.ov.open .av-o[data-pick="up"]', x => x.getAttribute('aria-checked') === 'true'), '프로필: 깨진 HEIC 는 안내만, 고른 사진은 그대로');
  const seen = await H.evaluate(() => { const e = document.querySelector('.ov.open .prof-err').getBoundingClientRect(), b = document.querySelector('.ov.open .sheet-b').getBoundingClientRect(); return [e.top - b.top, b.bottom - e.bottom].map(Math.round); });
  check(seen.every(n => n >= 0), '프로필: 오류 글이 아래 버튼 줄에 가리지 않고 보임', seen);
  await H.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await closeSheets(H);

  /* ══════════ 7. 안 쓰면 워커를 끝내 메모리를 돌려줌 · 다시 쓰면 새로 · 라이선스 안내 ══════════ */
  await H.evaluate(() => { HEIF.idle = 400; });
  await H.evaluate(async b64 => { const s = Uint8Array.from(atob(b64), x => x.charCodeAt(0)); for (let i = 0; i < 3; i++) (await decodeImage(new File([s], 'a.heic'))).done(); }, plain.toString('base64'));
  check(await H.evaluate(() => !!HEIF.w), '방금 쓴 워커는 다음 사진을 위해 잠깐 남겨 둠');
  await until(() => H.evaluate(() => !HEIF.w), '워커 끝내기', 5000);
  await until(() => workers().length === 0, '워커가 사라짐', 5000);
  ok('한동안 안 쓰면 워커를 끝냄 (메모리를 돌려줌)');
  check(await H.evaluate(async b64 => {
    HEIF.keep = 1;
    (await decodeImage(new File([Uint8Array.from(atob(b64), x => x.charCodeAt(0))], 'a.heic'))).done();
    const gone = !HEIF.w; HEIF.keep = 150e6; return gone;
  }, plain.toString('base64')), '메모리를 크게 쓴 워커는 바로 끝냄');
  await H.evaluate(() => openPrivacy());
  await sheetReady(H, '.ov.open .pv-lic');
  const lic = await H.$$eval('.ov.open .pv-lic a', as => as.map(x => ({ href: x.href, t: x.target, h: x.getBoundingClientRect().height })));
  check((await text(H, '.ov.open .doc')).includes('libheif와 libde265(LGPL-3.0)') && lic.length === 2 && lic.every(x => /^https:\/\/(github\.com|www\.gnu\.org)\//.test(x.href) && x.t === '_blank' && x.h >= 44), '개인정보와 데이터 안내 끝에 libheif · LGPL-3.0 과 원본 · 라이선스 링크 (바깥 주소, 44px)', lic);
  await noSideScroll(H, '개인정보와 데이터 안내');
  await H.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await H.$eval('.ov.open .pv-lic', e => e.scrollIntoView({ block: 'end' }));
  await clear();
  await sleep(300);
  await H.screenshot({ path: join(SHOTS, 'heic-license-360x640.png') });
  await closeSheets(H);
  await H.close();
  await ctx.close();
}
