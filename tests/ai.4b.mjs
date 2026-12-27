// 우리 모임 — AI 4b 확인 (tests/ai.smoke.mjs 가 부름: 같은 페이지 · 같은 가짜 서버, 데모 모드 · 실제 키·실제 호출 없음)
//  세 제공사마다: 템플릿별 빠른 질문 · 투표하기/참석 대신 누르기 거절 · 공지·공유함 고치기/지우기 · 투표 마감 · 투표로 정한 일정 고치기
//                · 영수증(매번 묻기 · 제공사별 사진 모양 · 1280px · 첫 요청 뒤 바이트 없음 · 결제자 짐작 거절 · 적용) · 모임 초안(카드 · 적용)
//  한 번만: 종류별 빠른 질문(여행 · 간단 모임 · 행사) · HEIC 안내 · 일정 지우기 → 참석 응답도 · 비용 폼의 영수증 바로가기 · 새 모임 → 알림 → 초안
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

/** 테스트용 PNG (그라데이션, RGB) */
export function png(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (w * 3 + 1);
    for (let x = 0; x < w; x++) { raw[o + 1 + x * 3] = (x * 255 / w) | 0; raw[o + 2 + x * 3] = (y * 255 / h) | 0; raw[o + 3 + x * 3] = 170; }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export const QUICK_KIND = {
  trip: ['가볼 만한 곳', '맛집', '비 올 때 갈 곳', '일정 빈틈 찾아줘', '준비물 빠진 것 점검', '정산 결과 쉽게 설명', '남은 할 일 정리', '준비물 체크리스트 만들어줘'],
  meetup: ['다음 일정 알려줘', '모일 장소 추천', '날짜 투표 만들어줘', '다음 모임 공지 초안', '더치페이 쉽게 설명', '남은 할 일 정리', '모임 할 일 만들어줘'],
  event: ['역할 분담 정리', '준비물 챙겨줘', 'D-day 체크', '행사 안내 공지 초안', '더치페이 쉽게 설명'],
};
const LABEL = { anthropic: 'Claude', openai: 'OpenAI', gemini: 'Gemini' };
const TO = { anthropic: 'Anthropic(Claude)로', openai: 'OpenAI로', gemini: 'Google(Gemini)로' };

export async function ai4b(X) {
  const { page, u, mock, D, check, section, shot, chatPosts, lastResults, lastUserText, cardInfo, cardClick, sleep, until, T, CHAT, SET } = X;
  const IMG_DIR = path.join(os.tmpdir(), 'uritrip-ai-img');
  fs.mkdirSync(IMG_DIR, { recursive: true });
  const RCPT = path.join(IMG_DIR, 'receipt.png'); fs.writeFileSync(RCPT, png(2000, 1500));
  const HEIC = path.join(IMG_DIR, 'IMG_0001.HEIC'); fs.writeFileSync(HEIC, Buffer.from('not really an heic file'));
  const HEIC_OK = path.join(import.meta.dirname, 'fixtures', 'rot6.heic'); // 진짜 HEIC: 시계 방향 90도로 돌려 보여야 하는 네 색 그림 (화면에서 240×320, 왼위 파랑 · 오른위 빨강 · 왼아래 노랑 · 오른아래 초록)
  const chips = () => page.$$eval(`${CHAT} .ai-quick .ai-chip`, a => a.map(b => b.textContent.trim()));
  const useProvider = async pid => { await u.openSetFromChat(); await u.click(`${SET} [data-ai-prov="${pid}"]`); await u.closeSet(); };
  const storageText = () => page.evaluate(() => [...Object.keys(localStorage).map(k => `${k}=${localStorage.getItem(k)}`), ...Object.keys(sessionStorage).map(k => `${k}=${sessionStorage.getItem(k)}`)].join('\n'));
  const botCount = () => u.count(`${CHAT} .ai-msg.bot`);
  const waitAnswer = async before => { await page.waitForFunction(b => document.querySelectorAll('.ov.ai-chat .ai-msg.bot').length > b, { timeout: T }, before); await u.idle(); };
  const userText = (pid, q) => {
    if (!q) return '';
    if (pid === 'openai') { const m = [...q.body.input].reverse().find(x => x.role === 'user'); return !m ? '' : typeof m.content === 'string' ? m.content : m.content.filter(c => c.type === 'input_text').map(c => c.text).join('\n'); }
    return lastUserText(pid, q);
  };
  const toMeet = async () => {
    if (await page.evaluate(() => !S.hub && S.trip === '3월 정기 모임' && !!document.querySelector('.ov.ai-chat.open'))) return;
    await page.evaluate(() => { while (overlays.length) closeOverlay(); });
    await sleep(400);
    await page.evaluate(() => openGroup('3월 정기 모임'));
    await page.waitForFunction(() => !S.hub && S.trip === '3월 정기 모임', { timeout: T });
    await u.openChat();
  };
  /** 영수증 사진 고르기: 누르면 파일 창 → 사진 → 보낼지 묻는 창 */
  const pickFile = async (sel, file) => {
    const [fc] = await Promise.all([page.waitForFileChooser({ timeout: T }), page.click(sel)]);
    await fc.accept([file]);
  };
  const consentOpen = async () => { await page.waitForSelector('.ov.ai-rcov.open [data-ai-ok]', { visible: true, timeout: T }); await sleep(380); };

  /* ── 종류별 빠른 질문 (한 번) ── */
  section('4b: 템플릿별 빠른 질문 (여행 · 간단 모임 · 행사, 켜진 기능만)');
  await toMeet();
  await u.newChat();
  check('간단 모임: 날짜 투표 만들기 · 다음 모임 공지 초안 · 더치페이 설명 (+ 다음 일정 · 할 일)', JSON.stringify(await chips()) === JSON.stringify(QUICK_KIND.meetup), await chips());
  await shot(page, 'ai-30-chips-meetup');
  const evId = await D(() => {
    const id = uid('여행');
    createRow('여행', { 이름: '4b 행사', kind: 'event', 시작일: '2027-04-03', 종료일: '2027-04-03', 인원: '', 멤버: '민아, 세윤, 지호', 정산단위: '', 환율: '', 메모: '', 토픽: '', modules: KINDS.event.modules.slice(), id, 여행: '4b 행사' });
    return id;
  });
  await page.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(400);
  await page.evaluate(() => openGroup('4b 행사'));
  await page.waitForFunction(() => S.trip === '4b 행사' && !S.hub, { timeout: T });
  await D(() => { createRow('준비', { 할일: '케이크 찾기', 담당: '민아', 상태: '미완', 기한: '2027-04-02', 메모: '', 그룹: '' }); createRow('준비', { 할일: '풍선', 담당: '', 상태: '미완', 기한: '', 메모: '', 그룹: '' }); createRow('일정', { 날짜: '2027-04-03', 시간: '18:00', 분류: '기타', 제목: '생일 파티', 장소: '', 메모: '', 순서: 1 }); createRow('비용', { 항목: '케이크', 금액: 30000, 통화: '원', 결제자: '민아', 지불: '완료', 분류: '선물', 날짜: '', 메모: '' }); });
  await sleep(500);
  await u.openChat();
  check('행사: 역할 분담 · 준비물 · D-day 체크 (+ 공지 초안 · 더치페이)', JSON.stringify(await chips()) === JSON.stringify(QUICK_KIND.event), await chips());
  await shot(page, 'ai-31-chips-event');
  await D(id => updateRow('여행', id, { modules: ['rsvp', 'plan', 'feed'] }), evId); // 할 일 · 공지 · 더치페이 끔
  await sleep(300);
  await u.click(`${CHAT} .sheet-h [data-close]`); await u.gone('.ov.ai-chat');
  await u.openChat();
  check('행사에서 기능을 끄면 그 기능의 빠른 질문은 숨김 (D-day 체크만)', JSON.stringify(await chips()) === JSON.stringify(['D-day 체크']), await chips());
  await page.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(400);
  await page.evaluate(() => openGroup('세부'));
  await page.waitForFunction(() => S.trip === '세부' && !S.hub, { timeout: T });
  await u.openChat();
  await u.newChat();
  check('여행: 장소 추천 · 일정 빈틈 · 준비물 점검 · 정산 설명 (+ 할 일 · 준비물 체크리스트)', JSON.stringify(await chips()) === JSON.stringify(QUICK_KIND.trip), await chips());
  await shot(page, 'ai-32-chips-trip');

  for (const pid of ['anthropic', 'openai', 'gemini']) {
    const label = LABEL[pid], tag = pid.toUpperCase();
    section(`${label}: 4b — 빠른 질문 · 대신 누르기 거절 · 공지/공유함 고치기·지우기 · 투표 마감 · 영수증 · 초안`);
    await toMeet();
    mock.setMode('ok'); mock.clearScript();
    await useProvider(pid);
    await u.newChat();

    // 1) 템플릿 빠른 질문이 이 제공사로 그대로 감
    let n0 = mock.requests.length, before = await botCount();
    mock.script([{ text: `CHIP-${tag} 날짜 투표를 제안할게요.` }]);
    await page.evaluate(l => [...document.querySelectorAll('.ov.ai-chat .ai-quick .ai-chip')].find(b => b.textContent.trim() === l).click(), '날짜 투표 만들어줘');
    await waitAnswer(before);
    let posts = chatPosts(n0);
    check(`${label}: 간단 모임 빠른 질문(날짜 투표 만들어줘)을 누르면 그 질문이 그대로 감`, posts.length === 1 && userText(pid, posts[0]).includes('날짜 투표를 만들자고 제안해줘') && (await u.lastBot()).text.includes(`CHIP-${tag}`), userText(pid, posts[0]).slice(0, 120));

    // 준비: 이 제공사용 공지 · 공유함 둘 · 투표 · 투표로 정한 일정
    await D(tag => {
      createRow('공지', { 제목: `NOTE-${tag}`, 본문: '처음 본문', 고정: '', 작성자: getMe(), 작성시각: isoLocal() });
      createRow('공유', { 종류: '메모', 제목: `SHMEMO-${tag}`, 링크: '', 주소: '', 은행: '', 계좌번호: '', 예금주: '', 메모: '처음 메모', 작성자: getMe(), 작성시각: isoLocal() });
      createRow('공유', { 종류: '장소', 제목: `SHPLACE-${tag}`, 링크: '', 주소: '', 은행: '', 계좌번호: '', 예금주: '', 메모: '', 작성자: getMe(), 작성시각: isoLocal() });
      createRow('투표', { 질문: `POLL-${tag} 메뉴`, 종류: '선택', 선택지: ['고기', '회'], 복수: '', 익명: '', 마감: '', 진행: '열림', 결정: '', 메모: '', 작성자: getMe(), 작성시각: isoLocal(), 표: {} });
      createRow('일정', { 날짜: '2027-04-17', 시간: '', 분류: '기타', 제목: `VOTED-${tag} 4월 모임`, 장소: '', 메모: '투표로 정함', 순서: orderFor('2027-04-17', '') });
    }, tag);
    await sleep(600);

    // 2) 투표하기 · 참석 응답 · 표 넣기 · 투표 고치기 → 거절
    n0 = mock.requests.length;
    mock.script([
      { calls: [{ name: 'propose_changes', args: { summary: '대신 투표', changes: [{ op: 'vote', tab: '투표', ref: `{{ref:POLL-${tag}}}`, fields: { 선택: '고기' } }] } }] },
      { calls: [{ name: 'propose_changes', args: { summary: '대신 참석', changes: [{ op: 'create', tab: '참석', fields: { 답: '참석' } }] } }] },
      { calls: [{ name: 'propose_changes', args: { summary: '표 넣기', changes: [{ op: 'update', tab: '투표', ref: `{{ref:POLL-${tag}}}`, fields: { 표: { 민아: ['고기'] } } }] } }] },
      { calls: [{ name: 'propose_changes', args: { summary: '질문 고치기', changes: [{ op: 'update', tab: '투표', ref: `{{ref:POLL-${tag}}}`, fields: { 질문: 'x' } }] } }] },
      { text: `REFUSED-${tag} 투표와 참석은 앱에서 직접 눌러 주세요.` },
    ]);
    let bot = await u.ask('나 대신 고기에 투표하고 참석도 눌러줘');
    posts = chatPosts(n0);
    const rf = posts.slice(1).map(x => lastResults(pid, x)[0] || { text: '', err: false });
    const pollNow = await D(tag => { const p = S.data.투표.find(r => r.질문 === `POLL-${tag} 메뉴`); return { 표: Object.keys(p.표 || {}).length, 질문: p.질문, 진행: p.진행 }; }, tag);
    check(`${label}: 투표하기 · 참석 응답 · 표 넣기 · 투표 질문 고치기 제안은 모두 도구 오류로 거절 (카드 없음 · 투표 그대로)`,
      posts.length === 5 && rf.length === 4 && rf.every(e => e.err) && rf[0].text.includes('사람마다 직접 눌러야') && rf[1].text.includes('참석 응답은 사람마다 직접') && rf[2].text.includes('투표하기·공지 읽음은') && rf[3].text.includes('새로 만들기(create)와 마감(close)만')
      && bot.text.includes(`REFUSED-${tag}`) && pollNow.표 === 0 && pollNow.진행 === '열림' && pollNow.질문 === `POLL-${tag} 메뉴`, rf.map(e => e.text.slice(0, 140)));

    // 3) 공지 · 공유함 고치기/지우기 · 투표 마감 · 투표로 정한 일정 고치기 (+ 공유함 종류 바꾸기는 거절)
    n0 = mock.requests.length;
    mock.script([
      { calls: [{ name: 'propose_changes', args: { summary: '종류 바꾸기', changes: [{ op: 'update', tab: '공유', ref: `{{ref:SHMEMO-${tag}}}`, fields: { 종류: '링크', 링크: 'https://example.com/x' } }] } }] },
      { text: '정리할게요.', calls: [{ name: 'propose_changes', args: { summary: `공지·공유함·투표 정리 (${tag})`, changes: [
        { op: 'update', tab: '공지', ref: `{{ref:NOTE-${tag}}}`, fields: { 본문: `UPDNOTE-${tag} 장소가 바뀌었어요`, 고정: '예' } },
        { op: 'update', tab: '공유', ref: `{{ref:SHMEMO-${tag}}}`, fields: { 메모: `UPDSHARE-${tag}` } },
        { op: 'delete', tab: '공유', ref: `{{ref:SHPLACE-${tag}}}` },
        { op: 'close', tab: '투표', ref: `{{ref:POLL-${tag}}}` },
        { op: 'update', tab: '일정', ref: `{{ref:VOTED-${tag}}}`, fields: { 시간: '18:30', 장소: `PLACE-${tag}` } },
      ] } }] },
      { text: '카드에서 적용해 주세요.' },
    ]);
    bot = await u.ask('공지 본문 고치고 공유함 정리하고 메뉴 투표는 마감해줘');
    posts = chatPosts(n0);
    const kindErr = posts[1] ? lastResults(pid, posts[1])[0] || { text: '' } : { text: '' };
    let card = await cardInfo();
    check(`${label}: 공유함 종류 바꾸기는 거절 → 고친 제안이 카드로: 공지 수정 · 공유 수정 · 공유 삭제 · 투표 마감 · 일정(투표로 정함) 수정`,
      posts.length === 3 && kindErr.err && kindErr.text.includes('종류는 바꿀 수 없어요') && card.rows.length === 5
      && card.rows.filter(r => r.cls.includes('op-update')).length === 3 && card.rows.some(r => r.cls.includes('op-delete') && r.text.includes(`SHPLACE-${tag}`)) && card.rows.some(r => r.cls.includes('op-close') && r.text.includes('마감') && r.text.includes(`POLL-${tag}`))
      && card.over <= 0 && card.small.length === 0, { kindErr: kindErr.text.slice(0, 100), rows: card.rows.map(r => r.cls) });
    if (pid === 'anthropic') await shot(page, 'ai-33-meetup-update-close-card');
    await cardClick('apply');
    card = await cardInfo();
    const st = await D(tag => {
      const n = S.data.공지.find(r => r.제목 === `NOTE-${tag}`), sm = S.data.공유.find(r => r.제목 === `SHMEMO-${tag}`), sp = S.data.공유.find(r => r.제목 === `SHPLACE-${tag}`);
      const p = S.data.투표.find(r => r.질문 === `POLL-${tag} 메뉴`), pl = S.data.일정.find(r => r.제목 === `VOTED-${tag} 4월 모임`);
      return { n: n && { 본문: n.본문, 고정: n.고정, 수정됨: n.수정됨 }, sm: sm && { 메모: sm.메모, 수정됨: sm.수정됨, 종류: sm.종류 }, sp: !!sp, p: p && { 진행: p.진행, 표: Object.keys(p.표 || {}).length }, pl: pl && { 시간: pl.시간, 장소: pl.장소, 메모: pl.메모 } };
    }, tag);
    check(`${label}: 적용 → 공지 본문·고정(수정됨 표시) · 공유 메모 · 공유 삭제 · 투표 닫힘(표 그대로) · 일정 시간·장소가 앱의 저장 경로로 바뀜`,
      card.foot.includes('5건 적용됨') && st.n && st.n.본문 === `UPDNOTE-${tag} 장소가 바뀌었어요` && st.n.고정 === '예' && st.n.수정됨 === '예' && st.sm && st.sm.메모 === `UPDSHARE-${tag}` && st.sm.수정됨 === '예' && st.sm.종류 === '메모'
      && st.sp === false && st.p && st.p.진행 === '닫힘' && st.p.표 === 0 && st.pl && st.pl.시간 === '18:30' && st.pl.장소 === `PLACE-${tag}` && st.pl.메모 === '투표로 정함', { foot: card.foot, st });
    // 이미 마감한 투표를 또 마감 → 거절
    n0 = mock.requests.length;
    mock.script([{ calls: [{ name: 'propose_changes', args: { summary: '또 마감', changes: [{ op: 'close', tab: '투표', ref: `{{ref:POLL-${tag}}}` }] } }] }, { text: 'ALREADY 이미 마감됐어요.' }]);
    await u.ask('그 투표 마감해줘');
    posts = chatPosts(n0);
    const again = posts[1] ? lastResults(pid, posts[1])[0] || { text: '' } : { text: '' };
    check(`${label}: 이미 마감된 투표의 마감 제안은 거절`, again.err && again.text.includes('이미 마감됐어요'), again.text.slice(0, 100));

    // 4) 영수증 → 비용 제안
    n0 = mock.requests.length;
    const nMsgs = await u.count(`${CHAT} .ai-msg`);
    check(`${label}: 입력칸 옆에 영수증 버튼(44px 이상, 비용 기능이 켜져 있을 때)`, await page.$eval(`${CHAT} [data-ai="receipt"]`, b => !b.hidden && b.getBoundingClientRect().width >= 44 && b.getBoundingClientRect().height >= 44 && b.getAttribute('aria-label').includes('영수증')));
    await pickFile(`${CHAT} [data-ai="receipt"]`, RCPT);
    await consentOpen();
    const consent = await page.evaluate(() => {
      const o = document.querySelector('.ov.ai-rcov.open'), img = o.querySelector('.ai-rc-img');
      return { text: o.innerText, src: img ? img.getAttribute('src') : '', ok: o.querySelector('[data-ai-ok]').textContent.trim(), cancel: o.querySelector('.sheet-f [data-close]').textContent.trim(), w: img && img.naturalWidth, h: img && img.naturalHeight,
        small: [...o.querySelectorAll('button, input')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height < 43.5; }).map(e => e.className || e.tagName), fs: parseFloat(getComputedStyle(o.querySelector('[data-ai-cap]')).fontSize), over: o.querySelector('.sheet-b').scrollWidth - o.querySelector('.sheet-b').clientWidth };
    });
    check(`${label}: 영수증 — 보내기 전에 매번 확인: “이 사진이 ${TO[pid]} 전송돼요” · 보내기/취소 · 1280×960으로 줄인 미리보기(blob:) · 아직 아무것도 안 보냄`,
      consent.text.includes(`이 사진이 ${TO[pid]} 전송돼요`) && consent.ok === '보내기' && consent.cancel === '취소' && /^blob:/.test(consent.src) && consent.w === 1280 && consent.h === 960 && !consent.small.length && consent.fs >= 16 && consent.over <= 0 && mock.requests.length === n0, consent);
    await u.click('.ov.ai-rcov.open .sheet-f [data-close]');
    await u.gone('.ov.ai-rcov');
    await sleep(200);
    check(`${label}: 취소하면 보내지 않고 대화에도 남지 않음`, mock.requests.length === n0 && (await u.count(`${CHAT} .ai-msg`)) === nMsgs);
    mock.script([
      { calls: [{ name: 'propose_changes', args: { summary: '영수증', changes: [{ op: 'create', tab: '비용', fields: { 항목: `RCPT-${tag} 저녁`, 금액: 48000, 날짜: '2027-03-13', 분류: '식비', 결제자: '민아' } }] } }] },
      { text: '낸 사람은 비워 둘게요.', calls: [{ name: 'propose_changes', args: { summary: '영수증 비용 1건', changes: [{ op: 'create', tab: '비용', fields: { 항목: `RCPT-${tag} 저녁`, 금액: 48000, 날짜: '2027-03-13', 분류: '식비' } }] } }] },
      { text: `누가 냈나요? RCPTQ-${tag}` },
    ]);
    await pickFile(`${CHAT} [data-ai="receipt"]`, RCPT);
    await consentOpen();
    if (pid === 'anthropic') await shot(page, 'ai-34-receipt-consent');
    before = await botCount();
    await u.click('.ov.ai-rcov.open [data-ai-ok]');
    await waitAnswer(before);
    posts = chatPosts(n0);
    const im = (posts[0] && posts[0].images) || [];
    const head = im[0] ? im[0].mid : 'NO-IMAGE-MID'; // 사진마다 다른 가운데 조각 (JPEG 머리는 다 같아서)
    const p0 = posts[0] ? posts[0].body : {};
    let shape = false;
    if (pid === 'anthropic') { const c = p0.messages[p0.messages.length - 1].content; shape = Array.isArray(c) && c[0].type === 'image' && c[0].source.type === 'base64' && c[0].source.media_type === 'image/jpeg' && c[1].type === 'text' && c[1].text.includes('<영수증>'); }
    else if (pid === 'openai') { const m = p0.input[p0.input.length - 1]; shape = m.role === 'user' && Array.isArray(m.content) && m.content.some(c => c.type === 'input_text' && c.text.includes('<영수증>')) && m.content.some(c => c.type === 'input_image' && /^data:image\/jpeg;base64,/.test(c.image_url) && c.detail === 'auto'); }
    else { const c = p0.contents[p0.contents.length - 1]; shape = c.role === 'user' && !!c.parts[0].inline_data && c.parts[0].inline_data.mime_type === 'image/jpeg' && c.parts.some(x => typeof x.text === 'string' && x.text.includes('<영수증>')); }
    check(`${label}: 영수증 요청 — 제공사 문서의 사진 모양(${pid === 'anthropic' ? 'image 블록 base64' : pid === 'openai' ? 'input_image data URL' : 'inline_data'}) · JPEG 1280×960 · 한 장`,
      shape && im.length === 1 && im[0].mime === 'image/jpeg' && im[0].w === 1280 && im[0].h === 960 && !posts[0].imageError, { im, err: posts[0] && posts[0].imageError });
    const pe = posts[1] ? lastResults(pid, posts[1])[0] || { text: '' } : { text: '' };
    check(`${label}: 낸 사람을 짐작한 제안(결제자 민아, 사용자는 말한 적 없음)은 거절 → 결제자 없이 다시 제안`, posts.length === 3 && pe.err && pe.text.includes('사용자가 말해 준 적이 없어요'), pe.text.slice(0, 160));
    check(`${label}: 첫 요청 뒤에는 사진 바이트가 어디에도 없음 (같은 질문의 다음 요청 · 저장소 · 화면)`,
      posts.slice(1).every(q => !(q.images || []).length && !JSON.stringify(q.body).includes(head)) && !(await storageText()).includes(head) && !(await page.evaluate(() => document.documentElement.outerHTML)).includes(head)
      && (await page.evaluate(() => { const r = [...document.querySelectorAll('.ov.ai-chat .ai-msg.me')].pop(); return r ? r.innerText : ''; })).includes('영수증 사진 1장, 보낸 뒤 지웠어요'), posts.map(q => (q.images || []).length));
    card = await cardInfo();
    check(`${label}: 영수증 → 비용 1건 카드 (항목 · 금액 · 날짜 · 분류, 낸 사람 없음) · 답에 누가 냈는지 질문`, card.rows.length === 1 && card.rows[0].cls.includes('op-create') && card.text.includes(`RCPT-${tag} 저녁`) && card.text.includes('48,000원') && !card.text.includes('결제자') && (await u.lastBot()).text.includes(`RCPTQ-${tag}`), card.text);
    if (pid === 'anthropic') await shot(page, 'ai-35-receipt-card');
    await cardClick('apply');
    const cost = await D(tag => S.data.비용.find(r => r.항목 === `RCPT-${tag} 저녁`) || null, tag);
    check(`${label}: 적용 → 더치페이(비용) 행이 생김 (원, 낸 사람은 비움)`, !!cost && cost.금액 === 48000 && cost.날짜 === '2027-03-13' && cost.분류 === '식비' && cost.결제자 === '' && cost.여행 === '3월 정기 모임', cost);
    n0 = mock.requests.length;
    mock.script([{ text: `PAYER-${tag} 알겠어요.` }]);
    await u.ask('민아가 냈어');
    posts = chatPosts(n0);
    check(`${label}: 다음 질문에도 사진 없이 글자 자리표시만 감`, posts.length === 1 && !(posts[0].images || []).length && !JSON.stringify(posts[0].body).includes(head) && JSON.stringify(posts[0].body).includes('영수증 사진은 첫 요청에만 보냈고'));
    check(`${label}: 모든 요청이 사진 모양 확인을 통과`, !mock.requests.some(q => q.imageError), mock.requests.filter(q => q.imageError).map(q => q.imageError));

    // 5) 모임 초안: 새 간단 모임 → 한 줄 설명 → 초안 카드 → 적용
    section(`${label}: 모임 초안`);
    const gname = `DRAFT-${tag} 독서 모임`;
    if (pid === 'anthropic') {
      // 실제 흐름: 내 모임 → 새 모임 → 간단 모임 → 이름 → 만들기 → 알림의 ‘AI로 초안 채우기’
      await page.evaluate(() => { while (overlays.length) closeOverlay(); });
      await sleep(400);
      await page.$eval('[data-action="hub"]', b => b.click());
      await page.waitForFunction(() => S.hub, { timeout: T });
      await page.$eval('#view [data-action="new-group"]', b => b.click());
      await page.waitForSelector('.ov.open .tpl[data-kind="meetup"]', { visible: true, timeout: T }); await sleep(380);
      await page.$eval('.ov.open .tpl[data-kind="meetup"]', b => b.click());
      await page.waitForSelector('.ov.open form [name="이름"]', { visible: true, timeout: T }); await sleep(400);
      await page.type('.ov.open form [name="이름"]', gname);
      await page.$eval('.ov.open [data-save]', b => b.click());
      await page.waitForFunction(n => S.trip === n && !S.hub, { timeout: T }, gname);
      const tb = await page.waitForFunction(() => [...document.querySelectorAll('#toasts .toast button')].find(b => b.textContent.includes('AI로 초안 채우기')), { timeout: T });
      await sleep(450); // 알림이 나타나는 움직임(크기 변화)이 끝난 뒤에 잼
      const tbox = await page.evaluate(b => { const r = b.getBoundingClientRect(); return { h: r.height, w: r.width }; }, tb);
      check('새 모임을 만들면(AI 연결됨) 알림에 ‘AI로 초안 채우기’ (44px 이상)', tbox.h >= 44 && tbox.w >= 44, tbox);
      await page.evaluate(b => b.click(), tb);
      await page.waitForSelector(`${CHAT} .ai-draft`, { visible: true, timeout: T }); await sleep(400);
    } else {
      await page.evaluate(() => { while (overlays.length) closeOverlay(); });
      await sleep(400);
      await D(n => { const id = uid('여행'); createRow('여행', { 이름: n, kind: 'meetup', 시작일: '', 종료일: '', 인원: '', 멤버: '', 정산단위: '', 환율: '', 메모: '', 토픽: '', modules: KINDS.meetup.modules.slice(), id, 여행: n }); openGroup(n); }, gname);
      await page.waitForFunction(n => S.trip === n && !S.hub, { timeout: T }, gname);
      await u.openChat();
      const go = await page.$eval(`${CHAT} [data-ai="draft"]`, b => ({ t: b.textContent, h: b.getBoundingClientRect().height })).catch(() => null);
      check(`${label}: 거의 빈 모임의 대화 첫 화면에 ‘AI로 초안 채우기’`, !!go && go.t.includes('AI로 초안 채우기') && go.h >= 44, go);
      await u.click(`${CHAT} [data-ai="draft"]`);
      await page.waitForSelector(`${CHAT} .ai-draft`, { visible: true, timeout: T });
    }
    const dv = await page.evaluate(() => ({ ex: [...document.querySelectorAll('.ov.ai-chat .ai-chip.ex')].map(b => b.textContent.trim()), ph: document.querySelector('.ov.ai-chat textarea').placeholder, small: [...document.querySelectorAll('.ov.ai-chat .ai-draft button')].filter(b => b.getBoundingClientRect().height < 43.5).map(b => b.textContent.trim()) }));
    check(`${label}: 초안 입력 — 종류에 맞는 예시(누르면 입력칸에 채움) · 안내 · 누르는 곳 44px 이상`, dv.ex.length === 2 && dv.ex[0].includes('매달 둘째 주 독서 모임') && dv.ph.includes('매달 둘째 주 독서 모임') && !dv.small.length, dv);
    if (pid === 'anthropic') await shot(page, 'ai-36-draft-prompt');
    await page.$eval(`${CHAT} .ai-chip.ex`, b => b.click());
    check(`${label}: 예시를 누르면 입력칸에 그 설명`, (await page.$eval(`${CHAT} textarea`, t => t.value)) === '매달 둘째 주 독서 모임');
    mock.script([
      { text: '초안이에요.', calls: [{ name: 'propose_changes', args: { summary: `모임 초안 (${tag})`, changes: [
        { op: 'create', tab: '일정', fields: { 날짜: '2027-02-13', 제목: `DRAFTPLAN-${tag} 첫 모임` } },
        { op: 'create', tab: '공지', fields: { 제목: `DRAFTNOTE-${tag} 첫 모임 안내`, 본문: '읽을 책은 투표로 정해요', 고정: '예' } },
        { op: 'create', tab: '투표', fields: { 질문: `DRAFTPOLL-${tag} 첫 책`, 종류: '선택', 선택지: ['소설', '에세이'] } },
        { op: 'create', tab: '공유', fields: { 종류: '메모', 제목: `DRAFTMEMO-${tag} 준비물`, 메모: '읽은 책 한 권' } },
      ] } }] },
      { text: `DRAFTQ-${tag} 카드에서 적용해 주세요. 어디서 만날까요?` },
    ]);
    n0 = mock.requests.length; before = await botCount();
    await u.click(`${CHAT} .ai-send`);
    await waitAnswer(before);
    posts = chatPosts(n0);
    const ut = userText(pid, posts[0]);
    const tools0 = posts[0] ? JSON.stringify(posts[0].body.tools || '') : '';
    const myBub = await page.evaluate(() => { const r = [...document.querySelectorAll('.ov.ai-chat .ai-msg.me')].pop(); return r ? r.innerText : ''; });
    check(`${label}: 초안 요청 — 한 줄 설명 + <초안_요청> 지시(켜진 기능만 · 지어내지 않기)가 가고, 화면에는 설명만`,
      posts.length === 2 && ut.includes('<초안_요청>') && ut.includes('매달 둘째 주 독서 모임') && ut.includes('가격·예약 번호·실제 가게') && ut.includes('- 공지:') && ut.includes('- 투표:') && !ut.includes('- 할 일:')
      && tools0.includes('propose_changes') && myBub.includes('초안 요청') && myBub.includes('매달 둘째 주 독서 모임') && !myBub.includes('<초안_요청>'), { ut: ut.slice(0, 400), myBub });
    card = await cardInfo();
    check(`${label}: 초안 카드 — 일정 · 공지 · 투표 · 공유함 4건 (적용 전에는 아무것도 안 바뀜) · 답에 확인 질문`, card.rows.length === 4 && card.foot.includes('모두 적용 (4건)') && (await u.lastBot()).text.includes(`DRAFTQ-${tag}`)
      && (await D(tag => !S.data.일정.some(r => r.제목 === `DRAFTPLAN-${tag} 첫 모임`), tag)), card.rows.map(r => r.text.slice(0, 40)));
    if (pid === 'anthropic') await shot(page, 'ai-37-draft-card');
    await cardClick('apply');
    const dr = await D((tag, n) => ({
      plan: S.data.일정.some(r => r.제목 === `DRAFTPLAN-${tag} 첫 모임` && r.여행 === n), note: S.data.공지.some(r => r.제목 === `DRAFTNOTE-${tag} 첫 모임 안내` && r.여행 === n),
      poll: S.data.투표.some(r => r.질문 === `DRAFTPOLL-${tag} 첫 책` && r.여행 === n && r.진행 === '열림'), memo: S.data.공유.some(r => r.제목 === `DRAFTMEMO-${tag} 준비물` && r.여행 === n),
    }), tag, gname);
    check(`${label}: 초안 적용 → 새 모임에 일정 · 공지 · 투표 · 공유함이 생김`, dr.plan && dr.note && dr.poll && dr.memo, dr);
  }

  /* ── 한 번만: 일정 지우기 → 그 일정의 참석 응답도 · HEIC 안내 · 비용 폼의 영수증 바로가기 ── */
  section('4b: 일정 지우기 제안 → 참석 응답도 같이 · HEIC 안내 · 비용 폼의 영수증 바로가기');
  await toMeet();
  await useProvider('anthropic');
  await u.newChat();
  const pid0 = await D(() => {
    const id = uid('일정');
    createRow('일정', { id, 날짜: '2027-05-01', 시간: '', 분류: '기타', 제목: 'CASCADE 5월 모임', 장소: '', 메모: '', 순서: orderFor('2027-05-01', '') });
    ['민아', '세윤'].forEach(n => createRow('참석', { id: `rsvp-${id}-${n}`, 일정id: id, 이름: n, 답: '참석', 메모: '' }));
    return id;
  });
  await sleep(500);
  mock.script([{ calls: [{ name: 'propose_changes', args: { summary: '일정 지우기', changes: [{ op: 'delete', tab: '일정', ref: '{{ref:CASCADE 5월 모임}}' }] } }] }, { text: '카드에서 적용해 주세요.' }]);
  await u.ask('5월 모임 일정은 지워줘');
  await cardClick('apply');
  const cas = await D(id => ({ plan: S.data.일정.some(r => r.id === id), rsvp: S.data.참석.filter(r => r.일정id === id).length }), pid0);
  check('일정 지우기 제안을 적용하면 그 일정의 참석 응답도 같은 묶음으로 지움 (앱의 일정 지우기와 같음)', !cas.plan && cas.rsvp === 0, cas);

  // ‘내가 냈어’: 지금 쓰는 사람의 닉네임이면 그 이름을 결제자로 받음 (system 에 ‘지금 묻는 사람’)
  const me0 = await D(() => { const p = loadLS('me', ''); saveLS('me', '민아'); return p; });
  mock.script([
    { calls: [{ name: 'propose_changes', args: { summary: '영수증', changes: [{ op: 'create', tab: '비용', fields: { 항목: 'SELFPAY 커피', 금액: 9000, 분류: '카페', 결제자: '민아' } }] } }] },
    { text: '카드에서 적용해 주세요.' },
  ]);
  let nS = mock.requests.length;
  await pickFile(`${CHAT} [data-ai="receipt"]`, RCPT);
  await consentOpen();
  await page.type('.ov.ai-rcov.open [data-ai-cap]', '내가 냈어');
  let bS = await botCount();
  await u.click('.ov.ai-rcov.open [data-ai-ok]');
  await waitAnswer(bS);
  const sp = chatPosts(nS);
  const selfCard = await cardInfo();
  check('영수증에 ‘내가 냈어’ → 지금 쓰는 사람(민아)을 결제자로 받음 · system 에 ‘지금 묻는 사람: 민아’', sp.length === 2 && JSON.stringify(sp[0].body).includes('지금 묻는 사람: 민아') && !(lastResults('anthropic', sp[1])[0] || {}).err && selfCard.text.includes('SELFPAY 커피') && selfCard.text.includes('민아'), selfCard.text);
  await D(p => saveLS('me', p), me0);

  // 제공사가 사진 요청을 받기 전에 거절(400) → 사진 안내 · 사진은 다시 시도용으로 메모리에 남음 → 다시 시도하면 사진과 함께 가고, 받은 뒤엔 지움
  let n1 = mock.requests.length;
  mock.setMode('400');
  await pickFile(`${CHAT} [data-ai="receipt"]`, RCPT);
  await consentOpen();
  let b1 = await botCount();
  await u.click('.ov.ai-rcov.open [data-ai-ok]');
  await waitAnswer(b1);
  const e400 = await u.lastBot();
  check('사진이 붙은 요청이 400 으로 거절되면 ‘사진을 읽을 수 있는 모델로 바꿔 다시 보내 달라’ + 다시 시도 · AI 설정', e400.err.includes('사진을 읽을 수 있는 모델') && e400.retry && e400.set, e400);
  mock.setMode('ok');
  mock.script([{ text: 'RETRYIMG 사진을 봤어요. 항목이 무엇인지 알려 주세요.' }]);
  n1 = mock.requests.length;
  await u.gone('.ov.ai-rcov'); // 보낼지 묻는 창이 다 닫힌 뒤
  await page.$eval(`${CHAT} .ai-msg.bot:last-child .ai-err [data-ai="retry"]`, b => b.click());
  await until(() => chatPosts(n1).length >= 1, T, '다시 시도 요청');
  await u.idle();
  const rr = chatPosts(n1);
  check('다시 시도 → 아직 안 받은 사진은 그대로 한 번 더 감 → 받은 뒤에는 지움(자리표시)', rr.length === 1 && (rr[0].images || []).length === 1 && (await page.evaluate(() => { const r = [...document.querySelectorAll('.ov.ai-chat .ai-msg.me')].pop(); return r ? r.innerText : ''; })).includes('보낸 뒤 지웠어요'), rr.map(q => (q.images || []).length));
  n1 = mock.requests.length;
  await pickFile(`${CHAT} [data-ai="receipt"]`, HEIC);
  await page.waitForFunction(() => document.querySelector('#toasts').textContent.includes('HEIC(고효율)'), { timeout: T });
  check('못 여는 HEIC 사진: 사진 올리기와 같은 안내(HEIC 고효율 …) · 보낼지 묻지도 보내지도 않음', !(await page.$('.ov.ai-rcov')) && mock.requests.length === n1);
  mock.script([{ text: 'HEICRCPT 사진을 봤어요. 항목이 무엇인지 알려 주세요.' }]);
  await pickFile(`${CHAT} [data-ai="receipt"]`, HEIC_OK);
  await consentOpen();
  const seen = await page.$eval('.ov.ai-rcov.open .ai-rc-img', async im => {
    await im.decode();
    const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = im.naturalWidth; c.height = im.naturalHeight; x.drawImage(im, 0, 0);
    return { w: c.width, h: c.height, px: [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]].map(([a, b]) => [...x.getImageData(Math.floor(c.width * a), Math.floor(c.height * b), 1, 1).data].slice(0, 3)) };
  });
  const bH = await botCount();
  await u.click('.ov.ai-rcov.open [data-ai-ok]');
  await waitAnswer(bH);
  const hs = chatPosts(n1), hi = (hs[0] && hs[0].images) || [];
  check('HEIC 영수증: 이 기기에서 JPEG 로 바꿔 한 번만 보냄, 바로 선 모양(240×320) · 색이 맞음', hs.length === 1 && hi.length === 1 && hi[0].mime === 'image/jpeg' && hi[0].w === 240 && hi[0].h === 320 && !hs[0].imageError
    && seen.w === 240 && seen.h === 320 && [[30, 60, 220], [220, 30, 30], [240, 200, 30], [30, 180, 60]].every((c, i) => c.every((v, k) => Math.abs(v - seen.px[i][k]) <= 14)), { hi, seen });
  // 사진을 준비하는 몇 초 동안 다른 글을 보내면: 말없이 버리지 않고 알림 (보낼지 묻는 창도 없음)
  n1 = mock.requests.length;
  mock.script([{ text: 'BUSYRCPT 답을 천천히 적는 중이에요. '.repeat(12), slow: true }]);
  await page.evaluate(() => { document.querySelectorAll('#toasts > *').forEach(t => t.remove()); HEIF.tail = new Promise(res => { HEIF.go = res; }); });
  await pickFile(`${CHAT} [data-ai="receipt"]`, HEIC_OK);
  await sleep(300);
  await u.type(`${CHAT} textarea`, '이거 셋이 나눠');
  await u.click(`${CHAT} .ai-send`);
  await page.waitForSelector(`${CHAT} .ai-msg.live`, { timeout: T });
  await page.evaluate(() => { HEIF.go(); return HEIF.tail; });
  await page.waitForFunction(() => document.querySelector('#toasts').textContent.includes('답을 받는 중이에요'), { timeout: T });
  await sleep(400);
  const askedBusy = !!(await page.$('.ov.ai-rcov'));
  await u.idle();
  check('영수증을 준비하는 동안 다른 글을 보내면: 다시 보내 달라는 알림, 묻는 창 없음, 글만 한 번 감', !askedBusy && chatPosts(n1).length === 1 && !(chatPosts(n1)[0].images || []).length, { askedBusy, n: chatPosts(n1).length });

  await page.evaluate(() => { while (overlays.length) closeOverlay(); });
  await sleep(400);
  await page.evaluate(() => { S.tab = 'money'; render(); });
  await sleep(200);
  await page.evaluate(() => openForm('비용'));
  await page.waitForSelector('.ov.open [data-receipt]', { visible: true, timeout: T }); await sleep(380);
  const rb = await page.$eval('.ov.open [data-receipt]', b => ({ t: b.textContent.trim(), h: b.getBoundingClientRect().height }));
  check('더치페이(비용) 추가 폼에 ‘영수증 사진으로 채우기 · AI’ (44px 이상)', rb.t.includes('영수증 사진으로 채우기') && rb.h >= 44, rb);
  n1 = mock.requests.length;
  mock.script([{ text: '낸 사람은 누구예요?', calls: [{ name: 'propose_changes', args: { summary: '영수증', changes: [{ op: 'create', tab: '비용', fields: { 항목: 'FORMRCPT 커피', 금액: 12000, 분류: '카페' } }] } }] }, { text: '카드에서 적용해 주세요.' }]);
  await pickFile('.ov.open [data-receipt]', RCPT);
  await consentOpen();
  check('비용 폼에서 시작한 영수증은 하던 대화가 아니라 새 대화에서', (await botCount()) === 0 && (await u.count(`${CHAT} .ai-tab`)) > 1);
  const formGone = await page.evaluate(() => !document.querySelector('.ov.open form[data-form="edit"]') && !!document.querySelector('.ov.ai-chat.open'));
  check('폼에서 사진을 고르면 폼은 닫히고 AI 대화 위에 보낼지 묻는 창', formGone);
  const before0 = await botCount();
  await u.click('.ov.ai-rcov.open [data-ai-ok]');
  await waitAnswer(before0);
  await cardClick('apply');
  check('비용 폼의 바로가기로 보낸 영수증도 카드 → 적용', await D(() => S.data.비용.some(r => r.항목 === 'FORMRCPT 커피' && r.결제자 === '')) && (mock.requests.slice(n1)[0].images || []).length === 1);
  check('4b: 모든 대화 요청이 되돌려 보내기 · 사진 모양 확인을 통과', !mock.requests.some(x => x.echoError || x.imageError), mock.requests.filter(x => x.echoError || x.imageError).map(x => x.echoError || x.imageError));
  mock.clearScript();
  await page.evaluate(() => { S.tab = 'home'; render(); });
}
