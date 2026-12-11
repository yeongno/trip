// 스모크 테스트: 예약 비용 구역 · 일정 · 예약 첨부(사진 · PDF) · 메모와 주소 링크 (tests/smoke.mjs 가 부름 · 같은 브라우저 · 같은 도우미). 개발 중: SMOKE_ONLY=attach
// 에뮬레이터 두 계정: 아나(Ana, 주인) · 벤(Ben, 초대 링크로 → 보기 전용). 지도 · 바깥 서버로는 나가지 않음 (링크는 주소만 확인)
//   새 숙소 · 항공 · 투어 날짜 기본값(여행 첫날, 체크아웃은 다음 날) → 숙소 폼의 ‘비용’ 구역(상태 뒤 · 메모 앞, 가격을 넣어야 나머지) · 메모 주소 링크
//   → 첨부: 사진 · PDF 담기, 700KB 넘는 PDF · 다른 파일은 거부 → 저장하면 한 장씩 올림(파일 문서 · 장수 · 행의 첨부 목록)
//   → 카드: 클립 + 수 · 금액 · 낸 사람 · 정산 표시 · 탭 위 가격 합계(통화마다) · 메모 링크 · 주소 지도 찾기(문맥으로 카카오맵 · 구글 지도) · 정산이 꺼진 여행은 ‘정산에 안 들어감’
//   → 폼에서 첨부 열기(PDF 는 blob 주소로 열기 · 내려받기, 사진은 크게 보기) → 일정 줄의 메모 링크 · 첨부 → 피드 · 앨범에 섞이지 않음
//   → 보기 전용: 첨부 보기만 · 화면을 속여도 규칙이 거절 → 행을 지우면 첨부 파일도 지워지고 되돌리기는 행만 → 링크 만들기의 XSS 확인 → 360px 캡처
import { writeFileSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';

export async function attachFlow(h) {
  const { browser, BASE, open, check, ok, tap, sheetReady, signedIn, hasToast, goTab, closeSheets, onHub, openCard,
    shotsAt, noSideScroll, restGet, fields, ymdOff, mkGroup, sleep, denied, quietDenied, SHOTS, join, png } = h;
  const OUT = process.env.ATTACH_SHOTS || SHOTS;
  mkdirSync(OUT, { recursive: true });
  const until = async (fn, what, ms = 25000) => {
    const t0 = Date.now();
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${what}`);
      await sleep(250);
    }
  };
  const settled = p => p.waitForFunction(() => S.pending === 0 && !FB.fresh.size && (!FB.meta.rows || !FB.meta.rows.hasPendingWrites));
  const clearToasts = p => p.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  const undoToast = p => p.evaluate(() => { const b = [...document.querySelectorAll('#toasts .toast button')].pop(); if (b) b.click(); return !!b; });
  /** 360px 캡처 (라이트 · 다크) → ATTACH_SHOTS(없으면 tests/shots) */
  const snap = async (p, name, prep = null) => {
    await p.setViewport({ width: 360, height: 740, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await sleep(200);
    if (prep) await p.evaluate(prep);
    await clearToasts(p);
    for (const s of ['light', 'dark']) {
      await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: s }]);
      await sleep(350);
      await p.screenshot({ path: join(OUT, `${name}-360-${s}.png`) });
    }
    await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await sleep(150);
  };

  // 올릴 파일: 사진(PNG 1200×800) · 작은 PDF · 700KB 넘는 PDF · 글 파일
  const dir = join(tmpdir(), 'uritrip-attach');
  mkdirSync(dir, { recursive: true });
  const pdfBody = n => Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n'), Buffer.alloc(n, 0x20), Buffer.from('\ntrailer << /Root 1 0 R >>\n%%EOF\n')]);
  const imgPath = join(dir, 'room.png'), pdfPath = join(dir, 'voucher.pdf'), bigPath = join(dir, 'big-voucher.pdf'), txtPath = join(dir, 'note.txt');
  writeFileSync(imgPath, png(1200, 800));
  writeFileSync(pdfPath, pdfBody(3000));
  writeFileSync(bigPath, pdfBody(800 * 1024));
  writeFileSync(txtPath, 'hello');
  const pdfSize = statSync(pdfPath).size;

  /* ══════════ 준비: 아나가 3일 여행(달러), 벤은 초대 링크로 ══════════ */
  const [ctxA, ctxB] = await Promise.all([1, 2].map(() => browser.createBrowserContext()));
  const A = await open(ctxA, `${BASE}?emu&as=ana`, 'AT-A');
  await signedIn(A);
  await onHub(A);
  const d0 = ymdOff(60), d1 = ymdOff(61), d2 = ymdOff(62);
  const gid = await mkGroup(A, { 이름: '첨부 여행', kind: 'trip', 시작일: d0, 종료일: d2, 멤버: 'Ana, Ben', 인원: 2, 외화: 'USD' });
  await A.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid);
  await openCard(A, gid);
  const anaUid = await A.evaluate(() => myUid());
  const invite = await A.evaluate(id => inviteURL(groupById(id)), gid);
  const B = await open(ctxB, `${invite}&emu&as=ben`, 'AT-B');
  await signedIn(B);
  await B.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
  const benUid = await B.evaluate(() => myUid());
  const doc = async path => { const r = await restGet(path); return r.status === 200 ? fields(r.doc) : null; };
  const gone = (path, what) => until(async () => (await restGet(path)).status === 404, what);

  /* ══════════ 1. 새 숙소 · 항공 · 투어 날짜 기본값: 여행 기간 안 ══════════ */
  await goTab(A, 'book');
  const dd = await A.evaluate(() => ({ s: defaults('숙소'), a: defaults('항공'), t: defaults('투어'), today: TODAY }));
  check(dd.s.체크인 === d0 && dd.s.체크아웃 === d1 && dd.a.날짜 === d0 && dd.t.날짜 === d0 && dd.today !== d0,
    '새 숙소 · 항공 · 투어의 날짜: 여행 전이면 여행 첫날 (오늘이 아님), 숙소 체크아웃은 체크인 다음 날', dd);

  /* ══════════ 2. 숙소 폼: ‘비용’ 구역 · 메모 링크 · 첨부 ══════════ */
  await A.evaluate(() => openForm('숙소'));
  await sheetReady(A, '.ov.open input[name="금액"]');
  const sec = await A.evaluate(() => {
    const f = document.querySelector('.ov.open form'), hd = f.querySelector('h4.f-sec');
    const order = [...f.querySelectorAll('h4.f-sec, input[name="상태"], input[name="금액"], input[name="통화"], input[name="결제자"], input[name="지불"], textarea[name="메모"], [data-att]')].map(e => (e.matches('h4') ? 'sec' : e.name || 'att'));
    return { t: hd && hd.textContent, order, ci: f.querySelector('[name="체크인"]').value, co: f.querySelector('[name="체크아웃"]').value,
      hid: ['통화', '결제자', '지불'].every(k => !!f.querySelector(`input[name="${k}"]`).closest('.when[hidden]')), line: getComputedStyle(hd).borderTopStyle };
  });
  check(sec.t === '비용' && sec.order.join() === '상태,sec,금액,통화,결제자,지불,메모,att' && sec.hid && sec.line === 'solid',
    '숙소 폼: 상태 다음 · 메모 앞에 구분선과 ‘비용’ 구역 제목, 가격 · 통화 · 낸 사람 · 지불이 그 안 (가격을 넣어야 나머지가 보임)', sec);
  check(sec.ci === d0 && sec.co === d1, '숙소 폼: 체크인 = 여행 첫날, 체크아웃 = 다음 날', sec);
  await A.type('.ov.open input[name="숙소명"]', '시청 호텔');
  await A.type('.ov.open input[name="주소"]', '서울 중구 세종대로 110');
  await tap(A, '.ov.open [data-choice="예약담당"] .opt[data-v="Ana"]');
  await A.type('.ov.open input[name="금액"]', '350000');
  await A.type('.ov.open textarea[name="메모"]', '체크인 3시, 예약 확인 https://booking.example.org/res/123.');
  const ml = await A.$$eval('.ov.open [data-memo-links="메모"] a', as => as.map(a => ({ href: a.getAttribute('href'), t: a.target, rel: a.rel, txt: a.textContent.trim() })));
  check(ml.length === 1 && ml[0].href === 'https://booking.example.org/res/123' && ml[0].t === '_blank' && ml[0].rel === 'noopener noreferrer' && ml[0].txt === 'booking.example.org/res/123',
    '메모에 주소를 적으면 바로 아래 링크 줄 (끝의 마침표는 주소에서 뺌 · 새 탭 · noopener noreferrer)', ml);
  // 첨부: 사진 + PDF 를 담고, 700KB 넘는 PDF · 글 파일은 거부
  check(await A.evaluate(() => !!document.querySelector('.ov.open .att-f .f-label') && document.querySelector('.ov.open .att-add').textContent.includes('사진, PDF 추가')), '메모 아래 ‘첨부’ 칸 · ‘사진, PDF 추가’');
  await (await A.$('.ov.open [data-att-input]')).uploadFile(imgPath, pdfPath);
  await A.waitForFunction(() => document.querySelectorAll('.ov.open .att-row').length === 2 && !document.querySelector('.ov.open .att-list .spin'), { timeout: 30000 });
  const rowsT = await A.$$eval('.ov.open .att-row', rs => rs.map(r => r.textContent.replace(/\s+/g, ' ').trim()));
  check(rowsT.some(t => t.includes('room.jpg') && t.includes('저장하면 올려요')) && rowsT.some(t => t.includes('voucher.pdf')), '고른 사진(이름은 .jpg 로) · PDF 가 첨부 칸에 ‘저장하면 올려요’로 보임', rowsT);
  check((await A.$eval('.ov.open [data-att-cnt]', el => el.textContent.trim() + (el.querySelector('svg use') ? '+clip' : ''))) === '2+clip', '첨부 칸 이름 옆에 클립 + 수');
  await clearToasts(A);
  await (await A.$('.ov.open [data-att-input]')).uploadFile(bigPath);
  await hasToast(A, '700KB까지 올릴 수 있어요');
  check((await A.$$eval('.ov.open .att-row', r => r.length)) === 2 && (await A.evaluate(() => document.querySelector('#toasts').textContent)).includes('드라이브'),
    '700KB 넘는 PDF 는 담지 않고 한 줄 알림 (큰 파일은 드라이브 링크를 메모에)');
  await clearToasts(A);
  await (await A.$('.ov.open [data-att-input]')).uploadFile(txtPath);
  await hasToast(A, '사진이나 PDF만 첨부할 수 있어요');
  check(await A.evaluate(() => !document.querySelector('#toasts').textContent.match(/[·—]/)), '첨부 알림 문구에 · 대시 없음');
  await noSideScroll(A, '숙소 폼 (비용 구역 · 첨부)');
  await snap(A, 'attach-stay-form-cost', () => document.querySelector('.ov.open h4.f-sec').scrollIntoView({ block: 'start' }));
  await snap(A, 'attach-stay-form-attach', () => document.querySelector('.ov.open .att-f').scrollIntoView({ block: 'center' }));
  await clearToasts(A);
  await tap(A, '.ov.open [data-save]');
  await hasToast(A, '정산에도 넣었어요');
  await hasToast(A, '첨부 2개를 올렸어요');
  const sid = await A.evaluate(() => rowsOf('숙소').find(r => r.숙소명 === '시청 호텔').id);
  const fS = await until(async () => { const f = await doc(`groups/${gid}/rows/${sid}`); return f && Array.isArray(f.첨부) && f.첨부.length === 2 ? f : null; }, '숙소의 첨부 목록 2개');
  const kinds = fS.첨부.map(a => a.종류).sort().join();
  check(kinds === 'image,pdf' && fS.첨부.every(a => a.uid === anaUid && a.이름 && a.b > 0) && fS.수정자 === anaUid && fS.금액 === 350000,
    '에뮬레이터: 숙소 행의 첨부 = [{ id, 종류, 이름, b, w, h, uid }] 2개 (파일 데이터 없음) · 가격 그대로', fS.첨부);
  const files = await Promise.all(fS.첨부.map(a => doc(`groups/${gid}/photos/${a.id}`)));
  const pdfDoc = files.find(f => f.종류 === 'pdf'), imgDoc = files.find(f => f.종류 === 'image');
  check(files.every(f => f.행id === sid && f.post === sid && f.탭 === '숙소' && f.uid === anaUid) && pdfDoc.mime === 'application/pdf' && pdfDoc.bytes === pdfSize && pdfDoc.이름 === 'voucher.pdf'
    && imgDoc.mime === 'image/jpeg' && imgDoc.bytes <= 300000 && imgDoc.w === 1080,
    '에뮬레이터: 파일 하나 = photos 문서 하나 { 행id, 탭, 종류, 이름, mime } (PDF 는 원본 크기 그대로 · 사진은 긴 변 1080 JPEG)', files.map(f => ({ ...f, data: undefined })));
  check((await doc(`groups/${gid}`)).photoCount === 2, '모임의 사진 장수(photoCount)에 첨부도 셈 (300개 한도를 같이 씀)');

  /* ══════════ 3. 예약 카드 · 탭 위 합계 · 메모 링크 · 주소 지도 찾기 ══════════ */
  const card = `#view [data-key="bk-${sid}"]`;
  await A.waitForFunction(c => { const n = document.querySelector(`${c} .att-n`); return n && n.textContent.trim() === '2'; }, {}, card);
  const cd = await A.evaluate(c => {
    const w = document.querySelector(c), p = w.querySelector('.bk-price'), a = w.querySelector('.bk-links a.lnk-b'), m = w.querySelector('.bk-links [data-addr-map]');
    return { price: p.textContent.replace(/\s+/g, ' ').trim(), inS: !!p.querySelector('[data-bk-in]'), memo: (w.querySelector('.bk .d.memo') || {}).textContent, link: a && a.getAttribute('href'), rel: a && a.rel, tgt: a && a.target,
      map: m && m.getAttribute('href'), clip: w.querySelector('.att-n').getAttribute('aria-label'), sum: (document.querySelector('#view .bk-sum') || {}).textContent };
  }, card);
  check(cd.price.includes('350,000원') && cd.price.includes('Ana 냄') && cd.inS && cd.clip === '첨부 2개', '숙소 카드: 클립 + 2 · 350,000원 Ana 냄 · 정산에 들어간 작은 표시', cd);
  check(cd.memo === '체크인 3시, 예약 확인.' && cd.link === 'https://booking.example.org/res/123' && cd.tgt === '_blank' && cd.rel === 'noopener noreferrer',
    '숙소 카드: 메모 글에서는 주소를 빼고, 카드 아래 링크로 눌러 엶', cd);
  check(cd.map === `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('서울 중구 세종대로 110')}`, '위치를 안 골라도 주소 글자로 지도 찾기 (고른 위치가 없는 여행은 구글 지도)', cd.map);
  check(/숙소 가격 합계/.test(cd.sum) && cd.sum.includes('350,000원'), '숙소 탭 위: 숙소 가격 합계 350,000원', cd.sum);
  // 국내 위치가 있는 일정이 생기면 같은 주소 링크가 카카오맵으로 (문맥으로 국내 판단 · placeApp)
  await A.evaluate(d0 => createRow('일정', { id: 'at-p1', 날짜: d0, 시간: '10:00', 제목: '박물관', 분류: '기타', 장소: '국립중앙박물관', 메모: '표 https://ticket.example.org/a?x=1&y=2', 위치: { lat: 37.5239, lng: 126.9803, 이름: '국립중앙박물관', 주소: '서울' }, 순서: orderFor(d0, '10:00') }), d0);
  await A.waitForFunction(c => (document.querySelector(`${c} [data-addr-map]`) || {}).href && document.querySelector(`${c} [data-addr-map]`).href.startsWith('https://map.kakao.com/link/search/'), {}, card);
  ok('국내 위치가 있는 여행이면 주소 링크는 카카오맵 검색 (map.kakao.com/link/search)');
  // 통화가 섞이면 통화마다 따로 (달러 · 낼 예정)
  await A.evaluate((d1, d2) => saveBooking('숙소', null, { 숙소명: '두 번째 숙소', 유형: '호텔', 체크인: d1, 체크아웃: d2, 주소: '', 위치: '', 예약담당: '', 상태: '미완', 금액: 120.5, 통화: 'USD', 결제자: 'Ben', 지불: '예정', 메모: '' }, true), d1, d2);
  await settled(A); // 서버 스냅샷까지 온 뒤에 (그사이 다시 그리면 잠깐 예전 합계가 보일 수 있음)
  const sum2 = await until(() => A.evaluate(() => { const v = document.querySelector('#view .bk-sum .v'); const t = v ? v.textContent.trim() : ''; return t === '350,000원, 120.50달러' ? t : ''; }), '가격 합계 두 통화').catch(async () => A.$eval('#view .bk-sum .v', el => el.textContent.trim()));
  check(sum2 === '350,000원, 120.50달러', '가격 합계는 통화마다 따로 (원 먼저 · 쉼표로)', sum2);
  await noSideScroll(A, '예약 탭 (합계 · 카드 링크)', false);
  await snap(A, 'attach-book-cards', () => window.scrollTo(0, 0));

  /* ══════════ 4. 폼에서 첨부 열기: PDF(blob 주소로 열기 · 내려받기) · 사진 크게 보기 ══════════ */
  await tap(A, `${card} .bk.row`);
  await sheetReady(A, '.ov.open .att-row');
  await A.waitForFunction(() => document.querySelectorAll('.ov.open .att-row').length === 2 && !!document.querySelector('.ov.open .att-th img[src^="blob:"]'));
  check((await A.$$eval('.ov.open .att-x', b => b.length)) === 2, '올린 사람(주인)의 폼: 첨부마다 빼기 버튼');
  await snap(A, 'attach-stay-form-saved', () => document.querySelector('.ov.open .att-f').scrollIntoView({ block: 'center' }));
  await A.evaluate(() => [...document.querySelectorAll('.ov.open .att-o')].find(a => /열기$/.test(a.getAttribute('aria-label'))).click());
  await A.waitForSelector('.ov.open [data-pdf-open][href^="blob:"]');
  const pdf = await A.evaluate(async () => {
    const o = document.querySelector('.ov.open [data-pdf-open]'), d = document.querySelector('.ov.open [data-pdf-dl]');
    const buf = new Uint8Array(await (await fetch(o.href)).arrayBuffer());
    return { head: String.fromCharCode(...buf.slice(0, 5)), n: buf.length, dl: d.getAttribute('download'), tgt: o.target, type: (await (await fetch(o.href)).blob()).type };
  });
  check(pdf.head === '%PDF-' && pdf.n === pdfSize && pdf.dl === 'voucher.pdf' && pdf.tgt === '_blank' && pdf.type === 'application/pdf',
    'PDF 첨부: 받아서 blob 주소로 ‘열기’(새 탭) · ‘내려받기’(voucher.pdf), 내용이 올린 파일 그대로', pdf);
  await snap(A, 'attach-pdf-open');
  await A.goBack();
  await A.waitForFunction(() => !document.querySelector('.ov.open [data-pdf-open]'));
  await sleep(300);
  await A.evaluate(() => [...document.querySelectorAll('.ov.open .att-o')].find(a => /크게 보기$/.test(a.getAttribute('aria-label'))).click());
  await A.waitForSelector('.ov.open .lb img.ok[src^="blob:"]');
  check((await A.$eval('.ov.open .lb [data-lb-name]', el => el.textContent)) === 'room.jpg', '사진 첨부: 크게 보기 (파일 이름 · 저장 버튼)');
  await closeSheets(A);

  /* ══════════ 5. 일정 줄: 메모 링크 · 지도 · 첨부 ══════════ */
  await goTab(A, 'plan');
  const pw = '#view .tl-w[data-pid="at-p1"]';
  await A.waitForSelector(`${pw} .tl-maps a.lnk-b`);
  const pl = await A.evaluate(w => { const x = document.querySelector(w); return { link: x.querySelector('.tl-maps a.lnk-b').getAttribute('href'), map: x.querySelector('.tl-maps a.mapb:not(.lnk-b)').getAttribute('href'), memo: [...x.querySelectorAll('.tl .d')].map(d => d.textContent.trim()), inBtn: !!x.querySelector('.tl a') }; }, pw);
  check(pl.link === 'https://ticket.example.org/a?x=1&y=2' && pl.map.startsWith('https://map.kakao.com/link/search/') && pl.memo.includes('표') && !pl.memo.some(t => t.includes('http')) && !pl.inBtn,
    '일정 줄: 메모의 주소는 줄 아래 링크(장소 지도 링크와 한 줄), 버튼 안 메모 글에는 주소를 빼고 링크를 넣지 않음', pl);
  await A.evaluate(() => openForm('일정', 'at-p1'));
  await sheetReady(A, '.ov.open [data-att-input]');
  await (await A.$('.ov.open [data-att-input]')).uploadFile(imgPath);
  await A.waitForFunction(() => document.querySelectorAll('.ov.open .att-row').length === 1 && !document.querySelector('.ov.open .att-list .spin'), { timeout: 30000 });
  await clearToasts(A);
  await tap(A, '.ov.open [data-save]');
  await hasToast(A, '첨부 1개를 올렸어요');
  await A.waitForFunction(w => (document.querySelector(`${w} .att-n`) || {}).textContent === '1', {}, pw);
  ok('일정에 사진 첨부: 저장만 눌러도(다른 칸은 그대로) 올라가고 일정 줄에 클립 + 1');
  await until(async () => ((await doc(`groups/${gid}/rows/at-p1`)) || {}).첨부?.length === 1, '일정 첨부 1개');
  await snap(A, 'attach-plan-memo-link', () => document.querySelector('#view .tl-w[data-pid="at-p1"]').scrollIntoView({ block: 'center' }));

  /* ══════════ 6. 피드 · 앨범에 섞이지 않음 ══════════ */
  await goTab(A, 'feed');
  await A.waitForFunction(() => document.querySelector('#view').textContent.includes('아직 올라온 글이 없어요'));
  check(await A.evaluate(() => S.data.피드.length === 0 && !document.querySelector('#view img:not(.e-art img)')) && (await doc(`groups/${gid}`)).photoCount === 3,
    '피드 · 앨범: 첨부 3개(장수 3)가 있어도 피드에는 아무것도 없음 (피드는 글의 사진만)');
  const ai = await A.evaluate(() => typeof AI !== 'undefined' && AI.digestText ? AI.digestText() : null);
  if (ai !== null) check(ai.includes('첨부 2개') && !ai.includes('voucher'), 'AI 요약: 첨부 수만 (파일 이름 · 내용 없음)', ai.slice(0, 300));

  /* ══════════ 7. 정산이 꺼진 여행: ‘정산에 안 들어감’ ══════════ */
  const gid2 = await mkGroup(A, { 이름: '정산 없는 여행', kind: 'trip', 시작일: d0, 종료일: d2, 멤버: 'Ana', modules: ['plan', 'book', 'feed'] });
  await A.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid2);
  await openCard(A, gid2);
  await A.evaluate(d0 => saveBooking('항공', null, { 구간: '가는 편', 날짜: d0, 편명: 'KE 1', 출발지: 'ICN', 도착지: 'NRT', 출발시각: '09:00', 도착시각: '11:00', 예약담당: '', 상태: '완료', 금액: 200000, 통화: '원', 결제자: 'Ana', 지불: '완료', 메모: '좌석 https://air.example.org/seat' }, true), d0);
  await goTab(A, 'book');
  await tap(A, '#view [data-action="seg"][data-seg="항공"]');
  await A.waitForSelector('#view .bk.air [data-bk-out]');
  const air = await A.evaluate(() => ({ out: document.querySelector('#view .bk.air [data-bk-out]').textContent, link: (document.querySelector('#view .air-links a') || {}).href, sum: document.querySelector('#view .bk-sum').textContent }));
  check(air.out === '정산에 안 들어감' && air.link === 'https://air.example.org/seat' && air.sum.includes('항공 가격 합계') && air.sum.includes('200,000원'),
    '정산이 꺼진 여행의 항공권: ‘정산에 안 들어감’ 한 줄 · 티켓 아래 메모 링크 · 항공 가격 합계', air);
  await noSideScroll(A, '항공 카드 (정산에 안 들어감 · 링크)', false);
  await openCard(A, gid);
  await goTab(A, 'book');
  await tap(A, '#view [data-action="seg"][data-seg="숙소"]');
  await A.waitForSelector(card);

  /* ══════════ 8. 보기 전용: 첨부는 보기만 · 화면을 속여도 규칙이 거절 ══════════ */
  await A.evaluate((id, u) => setViewer(id, u, true), gid, benUid);
  await B.waitForFunction(() => isViewer(curTrip()));
  await goTab(B, 'book');
  await B.evaluate(id => openForm('숙소', id), sid);
  await sheetReady(B, '.ov.open fieldset.ro-f');
  await B.waitForFunction(() => document.querySelectorAll('.ov.open .att-row').length === 2);
  check(await B.evaluate(() => !document.querySelector('.ov.open [data-att-input]') && !document.querySelector('.ov.open .att-x') && !document.querySelector('.ov.open [data-save]')),
    '보기 전용(벤): 읽기만 폼에 첨부 2개가 보이고 추가 · 빼기 버튼 없음');
  await B.evaluate(() => [...document.querySelectorAll('.ov.open .att-o')].find(a => /열기$/.test(a.getAttribute('aria-label'))).click());
  await B.waitForSelector('.ov.open [data-pdf-open][href^="blob:"]', { timeout: 20000 });
  ok('보기 전용도 PDF 첨부를 열어 봄 (서버에서 한 장만 읽음)');
  await closeSheets(B);
  await clearToasts(B);
  await B.evaluate(sid => runAttach({ tab: '숙소', gid: S.trip, rowId: sid, running: false, items: [{ id: uid('사진'), 종류: 'pdf', 이름: 'x.pdf', blob: new Blob(['%PDF-1.4 x'], { type: 'application/pdf' }), mime: 'application/pdf', w: 0, h: 0, b: 10 }] }), sid);
  await hasToast(B, '보기만 할 수 있어요');
  const hack = await denied(B, async sid => {
    const x = { id: uid('사진'), 종류: 'pdf', 이름: 'x.pdf', blob: new Blob(['%PDF-1.4 x'], { type: 'application/pdf' }), mime: 'application/pdf', w: 0, h: 0, b: 10 };
    try { await putAttach({ tab: '숙소', gid: S.trip, rowId: sid }, x, { id: x.id, 종류: 'pdf', 이름: 'x.pdf', b: 10, w: 0, h: 0, uid: myUid() }); return 'ok'; } catch (e) { return e.code || e.message; }
  }, sid);
  check(hack === 'permission-denied', '보기 전용: 화면을 건너뛰고 첨부를 직접 올려도 규칙이 거절', hack);
  check(((await doc(`groups/${gid}/rows/${sid}`)).첨부 || []).length === 2 && (await doc(`groups/${gid}`)).photoCount === 3, '거절된 뒤에도 첨부 목록 · 장수 그대로');

  /* ══════════ 9. 행을 지우면 첨부 파일도 · 되돌리기는 행만 ══════════ */
  const ids = fS.첨부.map(a => a.id);
  await A.evaluate(id => openForm('숙소', id), sid);
  await sheetReady(A, '.ov.open [data-del]');
  await tap(A, '.ov.open [data-del]');
  await sheetReady(A, '.ov.open .confirm-msg');
  const cm = await A.$eval('.ov.open .confirm-msg', el => el.textContent);
  check(cm.includes('첨부 2개도 함께 지워지고, 첨부는 되돌릴 수 없어요') && cm.includes('정산의 비용'), '지울 때 확인: 첨부 2개도 지워지고 첨부는 되돌릴 수 없다는 한 줄', cm);
  await clearToasts(A);
  await tap(A, '.ov.open [data-ok]');
  await hasToast(A, '삭제했어요');
  await gone(`groups/${gid}/rows/${sid}`, '숙소 행 지움');
  for (const id of ids) await gone(`groups/${gid}/photos/${id}`, `첨부 파일 ${id} 지움`);
  check(await undoToast(A), '지운 뒤 알림에 ‘되돌리기’');
  await until(async () => (await doc(`groups/${gid}`)).photoCount === 1, '장수 3 → 1 (지운 첨부마다 1씩)');
  ok('숙소를 지우면: 행 · 연결 비용 다음에 그 첨부 파일 문서도 한 장씩 지움 (장수 3 → 1)');
  await hasToast(A, '지운 첨부 2개는 되돌릴 수 없어요');
  const back = await until(async () => doc(`groups/${gid}/rows/${sid}`), '되돌린 숙소 행');
  check((back.첨부 || []).length === 0 && back.숙소명 === '시청 호텔' && back.금액 === 350000 && !!(await doc(`groups/${gid}/rows/cost-${sid}`)),
    '되돌리기: 숙소 · 연결 비용은 살아나고 첨부는 빈 목록 (파일 없는 첨부를 남기지 않음)', back.첨부);
  for (const id of ids) check((await restGet(`groups/${gid}/photos/${id}`)).status === 404, `되돌린 뒤에도 첨부 파일 ${id} 는 없음`);

  /* ══════════ 10. 링크 만들기: 글자는 늘 esc, http(s) 만 링크 ══════════ */
  const lk = await A.evaluate(() => ({ a: linkify('<img src=x onerror=alert(1)> 보기 https://a.example.org/p?q=1&r=<b> 그리고 javascript:alert(1)'), b: linksIn('javascript:alert(1) data:text/html,x ftp://x.example.org') }));
  check(!lk.a.includes('<img') && lk.a.includes('&lt;img') && lk.a.includes('href="https://a.example.org/p?q=1&amp;r="') && !lk.a.includes('href="javascript') && lk.a.includes('rel="noopener noreferrer"') && lk.b.length === 0,
    '링크 만들기: 글자는 esc, http(s) 주소만 링크(새 탭 · noopener noreferrer), javascript: · data: · ftp: 는 링크가 아님', lk);
  await shotsAt(A, 'attach-book', 360, 640);

  await A.close(); await B.close();
  await ctxA.close(); await ctxB.close();
}
