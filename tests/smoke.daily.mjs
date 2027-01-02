import { readFileSync } from 'node:fs';
// 개발 중: SMOKE_ONLY=daily DAILY_ONLY=main | fill | pics | bundle (앞 · 새 칸과 미리 채운 작성 창 · 레시피 사이트의 사진 · 할 일의 묶기)
export async function dailyFlow(h) {
  const only = (process.env.DAILY_ONLY || '').split(',').filter(Boolean), on = k => !only.length || only.includes(k);
  if (on('main')) await mainFlow(h);
  if (on('fill')) await fillFlow(h);
  if (on('pics')) await picsFlow(h);
  if (on('bundle')) await bundleFlow(h);
}
// 일상은 기존 그룹 안에서 시작해 찜, 기록, 사진, 댓글을 두 기기에서 이어 쓴다.
async function mainFlow(h) {
  const { browser, BASE, open, check, tap, sheetReady, text, signedIn, onHub, closeSheets, sleep, restGet, fields, noSideScroll, shotsAt, png } = h;
  const user = async as => {
    const p = await open(await browser.createBrowserContext(), `${BASE}?emu&as=${as}`, as);
    await signedIn(p); await onHub(p);
    await p.waitForFunction(() => CR.loaded && CR.reqsLoaded && FB.nick);
    return p;
  };
  const A = await user('dailyhana'), B = await user('dailyyul');
  const set = (p, sel, v) => p.$eval(sel, (e, x) => { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);
  const ready = p => p.waitForFunction(() => !UP.size && !S.pending && !FB.fresh.size && !FB.meta.rows?.hasPendingWrites);
  const editor = '.jr-editor.open ', read = '.jr-read.open ';
  const edit = async (page, selector = '[data-action=compose]') => {
    await tap(page, selector); await sheetReady(page, editor + '[name=xtitle]');
  };
  const save = async p => {
    await tap(p, editor + '[data-ok]');
    await p.waitForFunction(() => !document.querySelector('.jr-editor.open'));
    await ready(p); await sleep(390);
  };
  const picture = async p => {
    await p.$eval(editor + 'input[type=file]', (e, bytes) => {
      const t = new DataTransfer();
      t.items.add(new File([Uint8Array.from(atob(bytes), x => x.charCodeAt(0))], 'record.png', {type:'image/png'}));
      e.files = t.files; e.dispatchEvent(new Event('change', {bubbles:true}));
    }, png(120,90).toString('base64'));
    await p.waitForSelector(editor + '.cmp-ph img');
    await p.waitForFunction(() => !document.querySelector('.jr-editor.open [data-ok]').disabled);
  };
  try {
    const a = await A.evaluate(() => myUid()), b = await B.evaluate(() => myUid());
    const cid = await A.evaluate(() => createCircle('우리 둘'));
    const resp = await fetch(`http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents/circles/${cid}?updateMask.fieldPaths=memberUids`,
      { method: 'PATCH', headers: { Authorization: 'Bearer owner','content-type':'application/json' }, body: JSON.stringify({fields:{memberUids:{arrayValue:{values:[a,b].map(stringValue=>({stringValue}))}}}}) });
    if (!resp.ok) throw new Error('그룹 멤버 준비 실패');
    for (const p of [A,B]) await p.waitForFunction(c=>circleById(c)?.memberUids.length===2, {}, cid);
    await tap(A, `#view [data-action=open-circle][data-cid="${cid}"]`);
    await A.waitForSelector('[data-ct=meets]');
    await tap(A, '#fab'); await sheetReady(A, '.ov.open [data-kind=daily]');
    await tap(A, '.ov.open [data-kind=daily]'); await sheetReady(A, '.ov.open [name="이름"]');
    check(!!await A.$('.ov.open [data-nf-s=off][aria-pressed=true]') && !await A.$('.ov.open [name="시작일"]'), '일상은 날짜 없이 시작하고 기본 범위는 비공개');
    await set(A,'.ov.open [name="이름"]','우리의 문화생활');
    await tap(A,'.ov.open [data-nf-people]');
    await tap(A,`.ov.open [data-mi-u="${b}"]`); await tap(A,'.ov.open [data-mi=ok]'); await sleep(400);
    await shotsAt(A,'daily-create',390,844);
    await tap(A,'.ov.open [data-save]'); await A.waitForSelector('.jr-hero'); await ready(A);
    const key = await A.evaluate(()=>S.trip), group=fields((await restGet('groups/'+key)).doc);
    check(group.kind==='daily' && group.circle===cid && !group.circleOpen && group.modules.join()==='feed,share' && !group.시작일 && await A.evaluate(()=>inviteURL(curTrip()).includes('k=d')), '그룹 안에 일상을 만들고 전용 초대 링크 사용');
    await B.waitForFunction(id=>FR.inbox.some(i=>i.gid===id && i.kind==='daily'),{},key);
    await B.evaluate(id=>joinFromInbox(id),key); await B.waitForSelector('.jr-hero');
    await A.waitForFunction(()=>curTrip().memberUids.length===2);
    check((await text(B,'#tabbar')).includes('기록장') && !(await text(B,'#view')).includes('날짜 미정'), '초대받은 멤버도 일정 없이 기록장으로 입장');
    await noSideScroll(A,'일상 첫 화면');
    await tap(A,'[data-jr=wish]'); await edit(A);
    check(!await A.$(editor+'[data-x-log]:not([hidden])') && !!await A.$(editor+'[data-width=meet][aria-pressed=true]'), '찜은 날짜와 별점을 숨기고 일상 멤버만 기본 선택');
    await set(A,editor+'[name=xtitle]','다음 소희');
    await tap(A,editor+'[data-topic="영화"]');
    await set(A,editor+'[name=xlink]','잘못된 주소'); await tap(A,editor+'[data-ok]');
    check(await A.evaluate(()=>document.activeElement.name==='xlink' && !rowsOf('피드').length), '잘못된 주소는 남기지 않음');
    await set(A,editor+'[name=xlink]','https://example.org/movie'); await save(A);
    await tap(B,'[data-jr=wish]'); await B.waitForSelector('.jr-row'); await tap(B,'.jr-row'); await sheetReady(B,read+'[data-x-finish]');
    await set(B,read+'[name=comment]','토요일에 보자'); await tap(B,read+'.cm-send'); await ready(B);
    await edit(B,read+'[data-x-finish]');
    check(await B.$eval(editor+'[name=xtitle]',e=>e.value==='다음 소희') && !await B.$(editor+'[data-x-mode=wish]:enabled'), '다른 사람의 찜에서 제목을 가져와 내 이름으로 이어 쓰기');
    await set(B,editor+'[name=xdate]','2026-08-25');
    await set(B,editor+'[name=text]','오래 생각나는 장면'); await set(B,editor+'[name=xplace]','종로 극장');
    await tap(B,editor+'[data-x-rate="4"]'); await picture(B); await save(B); await closeSheets(B);
    await A.waitForFunction(()=>rowsOf('피드').length===2 && !document.querySelector('.jr-row'));
    await tap(A,'[data-jr=log]'); await A.waitForSelector('.jr-row');
    check(await A.evaluate(()=>rowsOf('피드').some(r=>r.이은찜 && r.별점==='4' && photosOf(r).length===1) && rowsOf('댓글').length===1) && (await text(A,'.jr-month')).includes('2026년 8월'), '연결한 기록이 월별로 보이고 원래 찜과 댓글도 유지');
    await A.waitForSelector('.jr-row .jr-thumb img.ok'); // 흐린 미리보기 대신 원본을 받음
    check(await A.$eval('.jr-row .jr-thumb img',i=>/^blob:|^data:/.test(i.src) && !!i.dataset.pid && PHOTO_URL.get(i.dataset.pid)===i.src), '상대가 올린 사진은 기록장 목록에서 원본으로 보임');
    await A.waitForFunction(()=>!newsOf(curTrip()).includes('feed'));
    check(await A.evaluate(()=>S.tab==='home' && !document.querySelector('#tabbar [data-tab=feed] .ndot')), '기록장에서 본 새 기록은 피드의 새 소식 점도 꺼짐');
    await noSideScroll(A,'일상 기록장');
    await set(A,'.jr-search input','종로극장');
    check(!!await A.$('.jr-row'), '장소는 띄어쓰기 없이도 검색');
    await set(A,'.jr-search input','다른 이야기');
    check(!await A.$('.jr-row') && !!await A.$('[data-jr=reset]'), '맞는 기록이 없으면 초기화 제공');
    await tap(A,'[data-jr=reset]'); await tap(A,'[data-jr=wish]'); await edit(A);
    await set(A,editor+'[name=xtitle]','이번 주 전시'); await tap(A,editor+'[data-topic="전시"]'); await save(A);
    await tap(A,'.jr-row'); await sheetReady(A,read+'[data-x-finish]'); await edit(A,read+'[data-x-finish]');
    await tap(A,editor+'[data-x-rate="5"]'); await set(A,editor+'[name=xdate]','2026-12-01'); await picture(A); await save(A);
    await closeSheets(A); await A.waitForFunction(()=>document.querySelectorAll('.jr-row').length===2);
    check(await A.evaluate(()=>rowsOf('피드').length===3 && rowsOf('피드').some(r=>r.제목==='이번 주 전시' && r.보관==='기록' && photosOf(r).length===1 && r.별점==='5')), '내 찜은 원문에 사진과 별점을 보태 기록으로 변경');
    await A.select('[data-jr-filter=topic]','전시');
    check((await A.$$('.jr-row')).length===1 && (await text(A,'.jr-row')).includes('이번 주 전시'), '주제 필터');
    await A.select('[data-jr-filter=topic]',''); await A.select('[data-jr-filter=month]','2026-08');
    check((await A.$$('.jr-row')).length===1 && (await text(A,'.jr-row')).includes('다음 소희'), '연월 필터');
    // 달력: 날짜마다 기록을 보고 고른 날짜로 올린다.
    await tap(A,'[data-jr=cal]'); await A.waitForSelector('.jr-grid [aria-current=date][aria-pressed=true]');
    check(await A.evaluate(()=>document.querySelector('.jr-day [data-action=compose]').dataset.jrDay===ymd(new Date()) && !document.querySelector('.jr-nav [data-action=compose]')), '달력은 오늘을 펼친 채로 열리고 추가 버튼은 고른 날 옆에 하나');
    const turnTo = async m => { for (let i=0;i<60 && !(await A.$(`[data-key="jr-grid-${m}"]`));i++) { const back=await A.evaluate(m=>m<document.querySelector('.jr-grid').dataset.key.slice(8),m); await tap(A,`[data-jr=${back?'prev':'next'}]`); await sleep(40); } };
    await turnTo('2026-08');
    check(!!await A.$('[data-jr-day="2026-08-25"][aria-pressed=true] .jr-thumb img') && (await text(A,'.jr-day')).includes('다음 소희') && (await A.$$('.jr-grid .jr-thumb')).length===1, '달을 넘기면 마지막 기록이 펼쳐지고 칸에는 그날의 사진');
    await noSideScroll(A,'일상 달력'); await shotsAt(A,'daily-calendar',390,844);
    await tap(A,'.jr-grid [data-jr-day="2026-08-12"]');
    check((await text(A,'.jr-day')).includes('8월 12일') && !await A.$('.jr-day .jr-row'), '기록이 없는 날도 고를 수 있음');
    await edit(A,'.jr-day [data-action=compose]');
    check(await A.$eval(editor+'[name=xdate]',e=>e.value)==='2026-08-12', '달력에서 고른 날짜가 작성 창에 들어감');
    await set(A,editor+'[name=xtitle]','한여름 피크닉'); await A.keyboard.press('Escape'); await A.waitForFunction(()=>!overlays.length); await sleep(400);
    await tap(A,'.jr-grid [data-jr-day="2026-08-13"]'); await tap(A,'.jr-grid [data-jr-day="2026-08-14"]'); await edit(A,'.jr-day [data-action=compose]');
    check(await A.$eval(editor+'[name=xdate]',e=>e.value)==='2026-08-14' && await A.$eval(editor+'[name=xtitle]',e=>e.value)==='한여름 피크닉', '쓰던 글을 다른 날에서 이어 쓰면 새로 고른 날짜');
    await set(A,editor+'[name=xdate]','2026-08-12'); await save(A); await A.waitForSelector('.jr-day .jr-row');
    check(await A.evaluate(()=>rowsOf('피드').some(r=>r.제목==='한여름 피크닉' && r.기록일==='2026-08-12' && r.보관==='기록') && document.querySelectorAll('.jr-grid .jr-thumb').length===2 && !!document.querySelector('[data-jr-day="2026-08-12"][aria-pressed=true]')), '올린 뒤에도 달력에 남아 그날의 기록이 보임');
    await B.waitForFunction(()=>rowsOf('피드').some(r=>r.제목==='한여름 피크닉'));
    await A.evaluate(()=>FB.F.deleteDoc(rowRef(S.trip,rowsOf('피드').find(r=>r.제목==='한여름 피크닉').id))); // 뒤의 수 확인에 섞이지 않게
    await A.waitForFunction(()=>!document.querySelector('.jr-day .jr-row') && document.querySelectorAll('.jr-grid .jr-thumb').length===1);
    await A.reload({waitUntil:'domcontentloaded'}); await signedIn(A);
    await A.waitForFunction(()=>document.querySelectorAll('.jr-row').length===2);
    check(await A.evaluate(()=>rowsOf('피드').length===3), '새로고침 뒤에도 기록과 찜이 남음');
    await edit(A); await noSideScroll(A,'일상 작성');
    await set(A,editor+'[name=xtitle]','가을 북페어 소식');
    await tap(A,editor+'[data-topic-new]'); await set(A,editor+'[name=topic]','동네 소식');
    await tap(A,editor+'[data-topic-add]');
    await set(A,editor+'[name=xlink]','https://example.org/fair');
    await A.keyboard.press('Escape'); await A.waitForFunction(()=>!overlays.length); await sleep(400);
    await edit(A);
    check(await A.$eval(editor+'[name=xtitle]', e=>e.value==='가을 북페어 소식') && !!await A.$(editor+'[data-topic="동네 소식"][aria-pressed=true]'), '뒤로 가면 같은 창에서 제목과 직접 만든 주제를 이어 씀');
    await save(A);
    await B.waitForFunction(()=>rowsOf('피드').some(r=>r.제목==='가을 북페어 소식'));
    const info=await B.evaluate(()=>rowsOf('피드').find(r=>r.제목==='가을 북페어 소식'));
    check(!info.본문 && info.토픽==='동네 소식' && !info.폭, '사진과 본문 없이도 정보 링크 기록, 기본은 일상 안에서만 표시');
    await tap(B,`.jr-row[data-id="${info.id}"]`); await sheetReady(B,read+'.jr-head a');
    check(!await B.$(read+'[data-x-edit]') && await B.$eval(read+'.jr-head a',e=>e.href==='https://example.org/fair'), '상대의 링크를 열 수 있고 원문은 고칠 수 없음');
    await tap(B,read+'[data-x-like]'); await B.waitForSelector(read+'[data-x-like][aria-pressed=true]');
    await closeSheets(B); await h.goTab(B,'feed');
    await B.waitForSelector(`#post-${info.id} .jr-head`);
    check((await text(B,`#post-${info.id}`)).includes(info.제목), '일상 피드에도 제목이 보임');
    await h.goTab(B,'home');
    await A.evaluate(u=>FB.F.updateDoc(tripRef(S.trip),{viewers:[u]}), b);
    await B.waitForFunction(()=>isViewer(curTrip()));
    check(!await B.$('#view [data-action=compose]'), '보기 전용은 기록을 읽고 쓰기 버튼은 안 보임');

    // 새 일상 템플릿, 기록 종류별 입력과 조회, 메뉴 설정을 실제 문서로 왕복한다.
    const newForm = async (kind='daily') => {
      await A.evaluate(k=>{showHub(); openForm('여행', null, {kind:k});}, kind);
      await sheetReady(A,'.ov.open [data-form="edit"] [name="이름"]');
    };
    const submit = async name => {
      await set(A,'.ov.open [name="이름"]',name);
      await tap(A,'.ov.open [data-save]'); await A.waitForFunction(n=>!S.hub && curTrip()?.이름===n && !overlays.length,{},name);
      await ready(A); await sleep(420);
    };
    const toggle = async name => {
      await A.evaluate(()=>openModules()); await sheetReady(A,`.ov.open [data-mod="${name}"]`);
      const before = await A.evaluate(k=>hasMod(curTrip(),k),name);
      await tap(A,`.ov.open [data-mod="${name}"]`);
      await A.waitForFunction((k,b)=>hasMod(curTrip(),k)!==b,{},name,before); await ready(A); await closeSheets(A);
    };
    await newForm();
    await tap(A,'[data-kit=workout]');
    check((await text(A,'[data-kit-summary]')).includes('일정'), '운동 템플릿에 일정 포함');
    await tap(A,'[data-kit=movie]');
    check((await text(A,'[data-kit-summary]')).includes('투표'), '영화 템플릿에 투표 포함');
    await tap(A,'[data-kit=recipe]');
    await shotsAt(A,'daily-kit',390,844);
    await tap(A,'[data-kit-edit]');
    check(!!await A.$('[data-kit-mod=prep][aria-pressed=true]') && !!await A.$('[data-kit-mod=recipe][aria-pressed=true]'), '요리 템플릿에 준비와 레시피 포함');
    for (const k of ['movie','workout','feed','share']) await tap(A,`[data-kit-mod=${k}]`);
    await noSideScroll(A,'일상 메뉴 선택',false);
    await submit('둘이 사는 일상');
    const personal = await A.evaluate(()=>S.trip);
    const initial=fields((await restGet('groups/'+personal)).doc);
    check(initial.kind==='daily' && initial.modules.join()==='movie,recipe,workout,prep', '기본 메뉴를 바꿔 만들고 피드 탭을 따로 끌 수 있음');
    await h.goTab(A,'recipe'); await edit(A);
    const write = async obj => { for (const [k,v] of Object.entries(obj)) await set(A,editor+`[name="${k}"]`,v); };
    check(await A.evaluate(()=>['아침','점심','저녁','브런치','간식','술안주'].every(t=>document.querySelector(`.jr-editor.open [data-topic="${t}"]`))), '끼니, 간식, 술안주 기본 주제');
    await write({xtitle:'버섯 토스트',몇인분:'2',조리분:'15',재료:'양송이 4개\n호밀빵 2장',조리법:'버섯을 구워요.\n빵 위에 올려요.'});
    await tap(A,editor+'[data-topic=브런치]');await noSideScroll(A,'레시피 작성'); await save(A);
    await A.waitForSelector('[data-jr-tag="브런치"]');
    await tap(A,'[data-jr-tag="브런치"]');await set(A,'[data-jr-filter=text]','양송이');
    check((await text(A,'.jr-row')).includes('버섯 토스트') && (await text(A,'.jr-row')).includes('15분'), '끼니와 재료 검색, 소요 시간 표시');
    await tap(A,'.jr-row'); await sheetReady(A,read+'.jr-guide');
    await tap(A,read+'.jr-ings label');
    check((await A.$$(read+'.jr-guide li input')).length===4 && !!await A.$(read+'.jr-ings input:checked'), '재료와 조리 순서를 한 줄씩 확인');
    await noSideScroll(A,'레시피 상세');
    await tap(A,read+'[data-x-shop]'); await sheetReady(A,'.ov.open [name=items]');
    check(await A.$eval('.ov.open [name=items]',x=>x.value==='호밀빵 2장'), '이미 체크한 재료는 장보기에서 제외');
    await tap(A,'.ov.open [data-save]');await ready(A);
    await A.waitForFunction(()=>rowsOf('준비').some(r=>r.할일==='호밀빵 2장'));
    check(await A.evaluate(()=>!rowsOf('준비').some(r=>r.할일==='양송이 4개')), '장보기 목록은 할 일에 저장');
    await closeSheets(A);
    await h.goTab(A,'home'); await A.waitForSelector('.jr-row'); await tap(A,'[data-action=compose]');await edit(A,'[data-jr-write=movie]');
    await write({xtitle:'사계절 극장',감독:'이봄',상영분:'108',xplace:'동네 극장'});
    await tap(A,editor+'[data-x-rate="4"]'); await tap(A,editor+'[data-topic="드라마"]');await save(A);
    await h.goTab(A,'movie');await A.waitForSelector('.jr-row');
    check((await text(A,'.jr-shelf')).includes('4.0점') && (await text(A,'.jr-row')).includes('108분'), '기록장에서 남긴 영화는 영화 메뉴에도 뜨고 평균 별점 집계');
    await h.goTab(A,'workout'); await edit(A); await tap(A,editor+'[data-topic=러닝]');
    await write({xtitle:'야간 러닝',운동분:'30',거리km:'-1'}); await tap(A,editor+'[data-ok]');
    check(!!await A.$(editor+'[name=거리km]'), '음수 거리 저장 방지');
    await write({거리km:'4.25'});await save(A);
    await edit(A);await write({xtitle:'덤벨 운동',운동분:'25',세트수:'3',반복수:'12',중량kg:'8'});
    await tap(A,editor+'[data-topic=근력]'); await save(A);
    const monthly = await text(A,'.jr-shelf');
    check(monthly.includes('55분') && monthly.includes('4.25 km') && (await text(A,'.jr-list')).includes('3세트 × 12회'), '운동의 월별 시간·거리 합계와 세트·횟수');
    await noSideScroll(A,'운동 일지');
    await toggle('recipe'); await h.goTab(A,'home');
    check(!await A.$('#tabbar [data-tab=recipe]') && (await text(A,'.jr-list')).includes('버섯 토스트'), '메뉴를 꺼도 기록장 원문은 유지');
    await toggle('recipe'); await h.goTab(A,'recipe');await A.waitForSelector('.jr-row');
    check((await text(A,'.jr-row')).includes('버섯 토스트'), '메뉴를 켜면 같은 레시피가 다시 보임');
    const recipeLink = await A.evaluate(()=>{
      const r=feedPosts().find(r=>r.기록종류==='recipe');
      return `https://${FIREBASE_CONFIG.projectId}.web.app/?item=feed.${S.trip}.${r.id}`;
    });
    await A.evaluate(link=>TripShare.view(TripShare.fromText(link)),recipeLink);
    await sheetReady(A,'.pass-original .jr-guide');
    check((await text(A,'.pass-original')).includes('버섯 토스트') && (await text(A,'.pass-original')).includes('호밀빵'), '공유한 레시피를 열면 제목과 재료가 보임');
    await tap(A,'.ov.open [data-jump]');await sheetReady(A,read+'.jr-guide');
    check(await A.evaluate(()=>S.tab==='recipe' && !hasMod(curTrip(),'feed')), '피드를 끈 일상에서도 공유한 레시피 원문으로 이동');
    await closeSheets(A);
    await A.evaluate(()=>openSaveTemplate());await sheetReady(A,'.ov.open [name=tname]');
    await set(A,'.ov.open [name=tname]','우리 둘 메뉴');await tap(A,'.ov.open [data-ok]');
    await A.waitForFunction(()=>TPL.list?.some(t=>t.name==='우리 둘 메뉴'));await sleep(400);
    const template = await A.evaluate(()=>TPL.list.find(t=>t.name==='우리 둘 메뉴').id);
    const applyMenus = async (tplId='') => {
      await A.evaluate(()=>openModules()); await sheetReady(A,'.ov.open [data-load-menus]'); await tap(A,'.ov.open [data-load-menus]');
      await sheetReady(A,'[data-kit-apply]');
      if (tplId) await A.select('[data-kit-templates] select',tplId);
      else await tap(A,'[data-kit=movie]');
      await tap(A, '[data-kit-apply]');await ready(A);await closeSheets(A);
    };
    await applyMenus();
    check(await A.evaluate(()=>hasMod(curTrip(),'poll') && !hasMod(curTrip(),'recipe') && feedPosts().length===4), '기존 일상에서 영화 템플릿으로 바꿔도 원문 보존');
    await h.goTab(A,'movie');await tap(A,'[data-jr=wish]');
    for (const xtitle of ['한강의 봄','주말의 여행']) {
      await edit(A);await write({xtitle});await save(A);
    }
    await tap(A,'[data-jr=poll]');await sheetReady(A,'.ov.open [data-form=poll]');
    check(await A.evaluate(()=>$$('.ov.open [name=oc]').map(x=>x.value).sort().join()==='주말의 여행,한강의 봄'), '영화 찜 두 편을 투표 선택지에 채워서 확인');
    await tap(A,'.ov.open [data-ok]');await ready(A);
    await A.waitForFunction(()=>rowsOf('투표').some(p=>pollOpts(p).length===2));
    await closeSheets(A);
    await applyMenus(template);
    check(await A.evaluate(()=>hasMod(curTrip(),'recipe') && !hasMod(curTrip(),'poll') && feedPosts().length===6), '내 템플릿으로 기존 일상의 메뉴만 복원');
    await newForm(); await A.waitForSelector('[data-kit-templates] select');
    await A.select('[data-kit-templates] select',template); await submit('틀을 다시 쓴 일상');
    check(await A.evaluate(()=>modulesOf(curTrip()).join()==='movie,recipe,workout,prep' && !feedPosts().length), '내 일상 템플릿으로 새로 만들 때 설정만 재사용하고 기록을 복사하지 않음');
    await toggle('plan');await h.goTab(A,'workout');await tap(A,'[data-jr=wish]');
    await edit(A);await write({xtitle:'아침 공원 러닝',운동분:'35',거리km:'5'});await save(A);
    await tap(A,'.jr-row');await sheetReady(A,read+'[data-x-plan]');
    await tap(A,read+'[data-x-plan]');await sheetReady(A,'.ov.open [name="제목"]');
    check(await A.$eval('.ov.open [name="제목"]',e=>e.value==='아침 공원 러닝') && await A.$eval('.ov.open [name="메모"]',e=>e.value.includes('5 km')), '운동 계획에서 제목과 목표를 일정에 가져옴');
    await set(A,'.ov.open [name="날짜"]','2027-03-01');await tap(A,'.ov.open [data-save]');await ready(A);
    await A.waitForFunction(()=>rowsOf('일정').some(r=>r.제목==='아침 공원 러닝'));await closeSheets(A);
    await newForm('meetup');await submit('주말 달리기'); await toggle('workout');await h.goTab(A,'workout');
    await edit(A);await write({xtitle:'아침 산책',운동분:'40'});await save(A);
    await A.waitForSelector('.jr-row');
    check((await text(A,'.jr-row')).includes('40분') && await A.evaluate(()=>kindOf(curTrip())==='meetup'), '일반 모임에서도 운동 메뉴를 추가하고 기록');
  } finally { await A.browserContext().close(); await B.browserContext().close(); }
}

// 영화 · 운동의 새 칸, 상세의 순서와 원문 링크, 챗봇 위에 미리 채워 여는 작성 창(openCompose 의 preset · onSent)
async function fillFlow(h) {
  const { browser, BASE, open, check, tap, sheetReady, text, signedIn, onHub, closeSheets, sleep, restGet, fields, noSideScroll, shotsAt } = h;
  const A = await open(await browser.createBrowserContext(), `${BASE}?emu&as=dailyfill`, 'dailyfill');
  const set = (sel, v) => A.$eval(sel, (e, x) => { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);
  const val = name => A.$eval(`${editor}[name="${name}"]`, e => e.value);
  const ready = () => A.waitForFunction(() => !UP.size && !S.pending && !FB.fresh.size && !FB.meta.rows?.hasPendingWrites);
  const editor = '.jr-editor.open ', read = '.jr-read.open ';
  const write = async obj => { for (const [k, v] of Object.entries(obj)) await set(`${editor}[name="${k}"]`, v); };
  const save = async () => { await tap(A, editor + '[data-ok]'); await A.waitForFunction(() => !document.querySelector('.jr-editor.open')); await ready(); await sleep(390); };
  const esc = async () => { await A.keyboard.press('Escape'); await A.waitForFunction(() => !document.querySelector('.jr-editor')); await sleep(100); };
  const row = title => A.evaluate(t => rowsOf('피드').find(r => r.제목 === t), title);
  const make = async (kind, name) => {
    await A.evaluate(k => { showHub(); openForm('여행', null, { kind: k }); }, kind);
    await sheetReady(A, '.ov.open [data-form="edit"] [name="이름"]'); await set('.ov.open [name="이름"]', name);
    await tap(A, '.ov.open [data-save]'); await A.waitForFunction(n => !S.hub && curTrip()?.이름 === n && !overlays.length, {}, name);
    await ready(); await sleep(420);
  };
  /** 챗봇처럼: 아래에 창 하나를 두고 그 위에 작성 창을 연다. 돌려주는 값은 openCompose 의 것 */
  const fill = (shelf, preset, mode) => A.evaluate(async (s, p, m) => {
    if (!overlays.length) openOverlay(sheetShell('도우미', '<p>아래 창</p>', ''), { label: '도우미', cls: 'fake-chat' });
    window.__sent = window.__sent || [];
    return openCompose('', { shelf: s, mode: m, preset: p, onSent: id => window.__sent.push(id) });
  }, shelf, preset, mode);
  const RECIPE = { 제목: '토마토 달걀볶음', 본문: '설탕을 조금 넣으면 신맛이 줄어요.', 토픽: '도시락', 몇인분: '2', 조리분: '15', 링크: 'https://www.example.com/recipes/tomato-egg',
    재료: '토마토 2개\n달걀 3개\n대파 반 대\n소금 반 작은술\n식용유 2큰술', 조리법: '1. 토마토를 여덟 조각으로 썰고 대파는 송송 썰어요.\n2. 달걀을 풀어 소금을 넣고 센 불에서 반쯤 익혀 덜어 둬요.\n3) 같은 팬에 대파와 토마토를 넣고 3분 볶아요.\n1.5큰술의 물을 넣고 달걀을 다시 넣어 섞어요.\n2단계로 불을 줄여요.' };
  const quiet = () => A.evaluate(() => { document.querySelectorAll('#toasts .toast').forEach(t => t.remove()); });
  try {
    await signedIn(A); await onHub(A); await A.waitForFunction(() => CR.loaded && CR.reqsLoaded && FB.nick);
    const api = await A.evaluate(() => ({ m: DailyJournal.spec('movie'), w: DailyJournal.spec('workout').props, x: DailyJournal.spec('constructor'), many: DailyJournal.many, lim: DailyJournal.limits.조리분 }));
    check(api.m.name === '영화' && api.m.props.join() === '감독,상영분,개봉,출연,줄거리' && api.m.modes.length === 2 && api.w.includes('운동법') && api.x === null && api.many.운동법 === 3000 && api.many.줄거리 === 1000 && api.lim === 9999, '종류마다 칸과 한도를 다른 파일에서 읽을 수 있음');
    await make('daily', '둘의 저녁'); const gid = await A.evaluate(() => S.trip);

    // 손대지 않고 닫기 → 원고 없음 · 아래 창으로 돌아옴
    check(await fill('recipe', RECIPE) === true, '채운 작성 창을 열면 true');
    await sheetReady(A, editor + '[name=xtitle]');
    check(await val('xtitle') === RECIPE.제목 && await val('text') === RECIPE.본문 && await val('재료') === RECIPE.재료 && await val('몇인분') === '2' && await val('xlink') === RECIPE.링크
      && !!await A.$(editor + '[data-topic="도시락"][aria-pressed=true]') && await A.$eval(editor + '[data-ok]', b => !b.disabled), '제목, 본문, 재료, 분량, 링크와 목록에 없던 분류까지 채움');
    check(await A.$$eval(editor + 'textarea', l => l.every(t => t.scrollHeight <= t.clientHeight + 1)), '여러 줄 칸은 적힌 만큼 높아짐');
    await noSideScroll(A, '채운 레시피 작성');
    await A.evaluate(() => document.querySelectorAll('#toasts .toast').forEach(t => t.remove()));
    await shotsAt(A, 'fill-recipe-form', 360, 640); await shotsAt(A, 'fill-recipe-form', 360, 1700);
    await A.setViewport({ width: 320, height: 800, isMobile: true, hasTouch: true }); await sleep(200);
    check(await A.$$eval(editor + 'textarea', l => l.every(t => t.scrollHeight <= t.clientHeight + 1)), '폭이 좁아져도 글이 가려지지 않음');
    await A.goBack(); await A.waitForFunction(() => !document.querySelector('.jr-editor')); await sleep(100);
    check(await A.evaluate(() => !DRAFTS.size && overlays.length === 1 && !!document.querySelector('.fake-chat.open')), '그대로 닫으면 원고로 남지 않고 아래 창으로 돌아옴');

    // 손댄 것은 원고로 → 같은 제안이면 이어 쓰고 다른 제안은 막음
    await fill('recipe', RECIPE); await sheetReady(A, editor + '[name=xtitle]'); await write({ 조리분: '20' }); await esc();
    check(await A.evaluate(() => DRAFTS.size === 1), '고친 뒤 닫으면 원고로 남음');
    check(await fill('movie', { 제목: '다른 것' }) === false && await A.evaluate(() => !document.querySelector('.jr-editor') && document.querySelector('#toasts').textContent.includes('먼저 마무리')), '쓰던 원고가 있으면 덮어쓰지 않고 false');
    check(await fill('recipe', RECIPE) === true, '같은 제안에서 온 원고는 이어서 염'); await sheetReady(A, editor + '[name=xtitle]');
    check(await val('조리분') === '20' && !!await A.$(editor + '[data-topic="도시락"][aria-pressed=true]'), '이어 연 원고에 고친 값과 분류가 남음');
    const tab = await A.evaluate(() => S.tab);
    await save();
    const r = await row(RECIPE.제목), sent = await A.evaluate(() => window.__sent);
    check(sent.length === 1 && sent[0] === r.id && await A.evaluate(t => S.tab === t && overlays.length === 1 && !DRAFTS.size, tab), '저장하면 onSent 가 글 id 로 한 번, 보던 탭과 아래 창은 그대로');
    const saved = fields((await restGet(`groups/${gid}/rows/${r.id}`)).doc);
    check(saved.tab === '피드' && saved.기록종류 === 'recipe' && saved.보관 === '기록' && saved.조리분 === '20' && saved.재료 === RECIPE.재료 && saved.조리법 === RECIPE.조리법 && saved.링크 === RECIPE.링크 && saved.토픽 === '도시락' && saved.본문 === RECIPE.본문 && !('다른링크' in saved), '서버의 행에 재료와 순서, 링크까지 적힘');

    // 맞지 않는 값은 비워서 연다
    check(await fill('movie', { 제목: '물결의 집', 감독: '김하루', 상영분: '두 시간', 개봉: '19', 별점: '9', 기록일: '2026-13-40', 링크: 'javascript:alert(1)', 재료: '섞임' }, 'wish') === true, '맞지 않는 값이 있어도 열림');
    await sheetReady(A, editor + '[name=xtitle]');
    check(await val('감독') === '김하루' && !await val('상영분') && !await val('개봉') && !await val('xlink') && !await A.$(editor + '[name=재료]') && !!await A.$(editor + '[data-x-mode=wish][aria-pressed=true]') && !await A.$(editor + '.jr-fold[open]'), '숫자나 주소가 아닌 값은 비우고, 안 쓰는 칸은 접혀 있음');
    await shotsAt(A, 'fill-movie-folded', 360, 900);
    await tap(A, editor + '.jr-fold summary'); await write({ 개봉: '20' });
    await tap(A, editor + '.jr-fold summary'); await tap(A, editor + '[data-ok]');
    check(await A.evaluate(() => document.activeElement.name === '개봉' && !!document.querySelector('.jr-editor .jr-fold[open]')), '개봉 연도가 네 자리가 아니면 접힌 칸을 펴서 알려 줌');
    const STORY = '바닷가 마을로 이사 온 남매가 낡은 집을 고치며 여름을 보내요.\n집을 팔지 정해야 하는 날이 다가와요.';
    await write({ 개봉: '2019', 출연: '이봄, 박여름', 줄거리: STORY, 상영분: '112', xlink: 'https://movie.example.org/house' });
    await shotsAt(A, 'fill-movie-form', 360, 1500);
    await save(); await quiet();
    const m = await row('물결의 집');
    check(m.보관 === '찜' && m.개봉 === '2019' && m.출연 === '이봄, 박여름' && m.줄거리 === STORY, '영화의 개봉, 출연, 줄거리를 저장');
    await A.evaluate(() => closeOverlay()); await A.waitForFunction(() => !overlays.length); await sleep(400);

    // 상세: 번호가 겹치지 않는 순서, 원문 줄
    await A.evaluate(id => openComments(id, true), r.id); await sheetReady(A, read + '.jr-guide');
    const steps = await A.$$eval(read + '.jr-flow li', l => l.map(x => [x.querySelector('i').textContent, x.querySelector('div').textContent]));
    check(steps.length === 5 && steps[0][1].startsWith('토마토를') && steps[2][1].startsWith('같은 팬') && steps[3][1].startsWith('1.5큰술') && steps.map(x => x[0]).join() === '1,2,3,4,5' && steps[4][1].startsWith('2단계로'), '적어 둔 번호는 떼고 1.5큰술은 그대로');
    const ings = await A.$$eval(read + '.jr-ings li', l => l.map(x => [x.querySelector('span').textContent, x.querySelector('label > b').textContent].join('|')));
    check(ings.join() === '토마토|2개,달걀|3개,대파|반 대,소금|반 작은술,식용유|2큰술' && await A.$$eval(read + '.jr-ings label > b', l => new Set(l.map(b => Math.round(b.getBoundingClientRect().right))).size === 1), '재료의 양은 오른쪽 끝에 맞춤');
    check(await A.$$eval(read + '.jr-flow p b', l => l.map(b => b.textContent).join()) === '센 불,3분', '불 세기와 시간을 글 안에서 굵게');
    check(await A.$eval(read + '.jr-src', a => a.textContent.includes('example.com') && !a.textContent.includes('www.') && a.href === 'https://www.example.com/recipes/tomato-egg' && a.target === '_blank' && a.rel.includes('noopener') && a.offsetHeight >= 44), '링크가 있으면 사이트 이름이 보이는 원문 줄');
    const tick = await A.$eval(read + '.jr-flow input', i => { const b = i.getBoundingClientRect(); return [b.width, b.height, document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) === i]; });
    await tap(A, read + '.jr-flow input');
    check(tick[0] >= 44 && tick[1] >= 44 && tick[2] && await A.$eval(read + '.jr-flow li', x => x.querySelector('input').checked && getComputedStyle(x.querySelector('i span')).display === 'none' && getComputedStyle(x.querySelector('i svg')).display !== 'none'
      && getComputedStyle(x.querySelector('p')).color !== getComputedStyle(x.nextElementSibling.querySelector('p')).color && !getComputedStyle(x.querySelector('p')).textDecorationLine.includes('through')), '번호를 누르면 체크로 바뀌고 그 단계만 흐려짐');
    await noSideScroll(A, '레시피 상세');
    await shotsAt(A, 'fill-recipe-read', 360, 640); await shotsAt(A, 'fill-recipe-read', 360, 1300); await closeSheets(A);

    await A.evaluate(id => openComments(id, true), m.id); await sheetReady(A, read + '.jr-story');
    const mv = await text(A, read + '.jr-detail');
    check(mv.includes('김하루 감독') && mv.includes('2019년') && mv.includes('112분') && mv.includes('박여름') && mv.includes('낡은 집을 고치며'), '영화 상세에 개봉 연도와 출연, 줄거리');
    await noSideScroll(A, '영화 상세'); await shotsAt(A, 'fill-movie-read', 360, 900);
    // 새 칸이 없던 때의 행처럼: 서버에서 칸을 뺌
    const cut = await fetch(`http://127.0.0.1:8080/v1/projects/demo-uritrip/databases/(default)/documents/groups/${gid}/rows/${m.id}?updateMask.fieldPaths=${encodeURIComponent('`출연`')}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'content-type': 'application/json' }, body: '{"fields":{}}' });
    if (!cut.ok) throw new Error('칸 빼기 실패'); await A.waitForFunction(id => !rowsOf('피드').find(x => x.id === id).출연, {}, m.id);
    await tap(A, read + '[data-x-edit]'); await sheetReady(A, editor + '[name=xtitle]'); await save();
    check(!(await row('물결의 집')).수정됨, '새 칸이 없는 예전 기록을 그대로 저장하면 고친 것으로 치지 않음');
    await tap(A, read + '[data-x-edit]'); await sheetReady(A, editor + '[name=xtitle]');
    await write({ 출연: '이봄, 박여름', 감독: '김하루, 이틀', 상영분: '113', 개봉: '2020', 줄거리: STORY + '\n끝.', text: '기대돼요.', xplace: '집', xlink: 'https://movie.example.org/house2' }); await save(); await quiet();
    const again = fields((await restGet(`groups/${gid}/rows/${m.id}`)).doc);
    check(again.출연 === '이봄, 박여름' && again.개봉 === '2020' && again.줄거리.endsWith('끝.') && again.링크.endsWith('house2') && again.수정됨 === '예', '여러 칸을 한 번에 고쳐도 서버가 받음');
    await tap(A, read + '[data-x-finish]'); await sheetReady(A, editor + '[name=xtitle]');
    check(await val('출연') === '이봄, 박여름' && await val('줄거리') === STORY + '\n끝.' && !!await A.$(editor + '.jr-fold[open]'), '찜을 기록으로 이을 때도 새 칸이 그대로');
    await closeSheets(A);
    const seeded = await A.evaluate(id => DailyJournal.seed(null, null, { source: rowsOf('피드').find(x => x.id === id) }), m.id);
    check(seeded.이은찜 === m.id && seeded.개봉 === '2020' && seeded.줄거리 === STORY + '\n끝.', '다른 사람의 찜을 이을 때 옮기는 값에도 새 칸');
    await A.evaluate(() => { DRAFTS.clear(); setTab('home'); }); await tap(A, '[data-jr=wish]'); await A.waitForSelector('.jr-search input');
    await set('.jr-search input', '박여름'); check((await text(A, '.jr-list')).includes('물결의 집'), '출연한 사람으로 검색');

    // 운동: 메뉴가 꺼진 간단 모임에서도 피드에 남고, 동작을 체크하며 따라감
    await make('meetup', '주말 운동'); await A.evaluate(() => setTab('feed'));
    check(await A.evaluate(() => !hasMod(curTrip(), 'workout') && hasMod(curTrip(), 'feed')), '운동 메뉴가 꺼진 모임');
    await fill('workout', { 제목: '집에서 하는 하체', 토픽: '근력', 운동분: '25', 세트수: '3', 운동법: '스쿼트 12회 3세트, 사이에 60초 쉬기\n- 런지 10회 3세트\n③ 벽에 기대 앉기 40초' }, 'log');
    await sheetReady(A, editor + '[name=xtitle]'); await shotsAt(A, 'fill-workout-form', 360, 1300); await save(); await quiet();
    const w = await row('집에서 하는 하체');
    check(w.기록종류 === 'workout' && w.운동법.split('\n').length === 3, '메뉴가 꺼져 있어도 피드가 있으면 저장');
    await A.evaluate(() => closeOverlay()); await A.waitForFunction(() => !overlays.length); await sleep(400);
    check((await text(A, `#post-${w.id}`)).includes('운동 순서 보기') && (await text(A, `#post-${w.id} .jr-head`)).includes('25분'), '피드 카드에서 운동 순서로 들어감');
    await shotsAt(A, 'fill-workout-card', 360, 640);
    await tap(A, `#post-${w.id} .jr-read-more`); await sheetReady(A, read + '.jr-guide');
    const moves = await A.$$eval(read + '.jr-flow li > div', l => l.map(x => [...x.children].map(y => y.textContent).join(' ')));
    check(moves[1] === '런지 10회 3세트' && moves[2] === '벽에 기대 앉기 40초', '글머리와 동그라미 번호도 겹치지 않음');
    await tap(A, read + '.jr-flow input'); check(!!await A.$(read + '.jr-flow input:checked'), '동작을 하나씩 체크');
    await noSideScroll(A, '운동 상세'); await shotsAt(A, 'fill-workout-read', 360, 900); await closeSheets(A);

    // 저장할 수 없는 자리
    const no = await A.evaluate(async () => {
      const g = curTrip(), keep = g.modules, out = [];
      const ask = () => openCompose('', { shelf: 'recipe', preset: { 제목: '안 됨' }, onSent() {} });
      g.modules = ['plan']; out.push(await ask(), document.querySelector('#toasts').textContent); g.modules = keep;
      const v = g.viewers, o = g.owner; g.viewers = [myUid()]; g.owner = 'x'; out.push(await ask(), document.querySelector('#toasts').textContent); g.viewers = v; g.owner = o;
      return [...out, overlays.length];
    });
    check(no[0] === false && no[1].includes('레시피나 피드를 켜면') && no[2] === false && no[3].includes('보기만') && no[4] === 0, '볼 자리가 없는 모임과 보기 전용에서는 까닭을 말하고 false');
  } finally { await A.browserContext().close(); }
}

// 레시피 사이트의 사진: 저장하는 것은 주소뿐이고 그 사이트에서 바로 부른다. 여기서는 요청을 가로채 저장소의 그림으로 답한다
async function picsFlow(h) {
  const { browser, BASE, open, check, tap, sheetReady, text, signedIn, onHub, closeSheets, sleep, restGet, fields, noSideScroll, shotsAt, png } = h;
  const A = await open(await browser.createBrowserContext(), `${BASE}?emu&as=dailypics`, 'dailypics'), P = 'https://pics.example.com/', editor = '.jr-editor.open ', read = '.jr-read.open ';
  const art = { 'hero.jpg': 'cover-meetup', 's1.jpg': 'cover-camp', 's3.jpg': 'cover-daily' }, asked = [];
  await A.setRequestInterception(true);
  A.on('request', q => {
    const u = new URL(q.url()); if (u.hostname !== 'pics.example.com') { q.continue(); return; }
    asked.push([u.pathname.slice(1), q.headers().referer || '']);
    const f = art[u.pathname.slice(1)]; if (f) q.respond({ status: 200, contentType: 'image/webp', body: readFileSync(new URL(`../img/${f}.webp`, import.meta.url)) }); else q.respond({ status: 200, contentType: 'image/webp', body: '-' }); // 못 여는 그림(404 는 콘솔 오류로 세어짐)
  });
  const set = (sel, v) => A.$eval(sel, (e, x) => { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);
  const ready = () => A.waitForFunction(() => !UP.size && !S.pending && !FB.fresh.size && !FB.meta.rows?.hasPendingWrites);
  const save = async () => { await tap(A, editor + '[data-ok]'); await A.waitForFunction(() => !document.querySelector('.jr-editor.open')); await ready(); await sleep(390); };
  const see = async id => { await A.evaluate(id => openComments(id, true), id); await sheetReady(A, read + '.jr-guide'); };
  const edit = async id => { await A.evaluate(id => openCompose(id), id); await sheetReady(A, editor + '[name=xtitle]'); };
  const loaded = sel => A.waitForFunction(s => { const l = [...document.querySelectorAll(s)]; l.forEach(i => i.scrollIntoView({ block: 'center' })); return l.length && l.every(i => i.complete && i.naturalWidth > 1); }, {}, sel);
  const HOW = ['고기 볶기: 중불에서 돼지고기를 3분 볶아 겉이 하얘지게 해요. 기름이 나오면 덜어 내요.', '김치 볶기: 신김치를 넣고 5분 더 볶아요.', '끓이기: 물 2컵을 붓고 중약불에서 20분 끓여요. 국물이 걸쭉해지면 불을 꺼요.'];
  const SOUP = { 제목: '돼지고기 김치찌개', 토픽: '저녁', 몇인분: '2', 조리분: '30', 링크: 'https://www.example.com/recipe/1', 재료: '돼지고기 200g\n신김치 1컵 반\n1.5컵 물', 조리법: HOW.join('\n'), 사진주소: P + 'hero.jpg', 순서사진: [P + 's1.jpg', '-', P + 's3.jpg'].join('\n'),
    다른링크: 'https://www.example.org/stew 푹 익은 김치로 끓이는 돼지고기 김치찌개, 처음 끓이는 사람도 따라 하는 30분 레시피\nhttps://blog.example.net/2' };
  try {
    await signedIn(A); await onHub(A); await A.waitForFunction(() => CR.loaded && CR.reqsLoaded && FB.nick);
    await A.evaluate(() => openForm('여행', null, { kind: 'daily' })); await sheetReady(A, '.ov.open [data-form="edit"] [name="이름"]'); await set('.ov.open [name="이름"]', '사진 있는 식탁');
    await tap(A, '.ov.open [data-save]'); await A.waitForFunction(() => !S.hub && curTrip()?.이름 === '사진 있는 식탁' && !overlays.length); await ready(); await sleep(420);
    const gid = await A.evaluate(() => S.trip), doc = async id => fields((await restGet(`groups/${gid}/rows/${id}`)).doc), last = () => A.evaluate(() => rowsOf('피드').sort((a, b) => timeOf(b.작성시각) - timeOf(a.작성시각))[0].id);

    // 작성 창이 들고 가서 저장
    await A.evaluate(p => openCompose('', { shelf: 'recipe', preset: p }), SOUP); await sheetReady(A, editor + '[data-x-site] button');
    check((await text(A, editor + '[data-x-site]')).includes('사이트 사진 3장') && (await text(A, editor + '[data-x-site]')).includes('example.com'), '작성 창에 사이트 사진의 수와 출처');
    check((await text(A, editor + '[data-x-also]')).includes('다른 사이트 링크 2개') && (await text(A, editor + '[data-x-also]')).includes('example.org, blog.example.net'), '작성 창에 다른 사이트 링크의 수와 사이트');
    await loaded(editor + '[data-x-site] img'); await noSideScroll(A, '사이트 사진이 든 작성 창'); await shotsAt(A, 'pics-form', 360, 1700);
    await A.$eval(editor + '[data-x-site] button', b => b.click()); check((await text(A, editor + '[data-x-site]')).includes('뺐어요') && await A.evaluate(() => document.activeElement.closest('[data-x-site]')), '사진을 빼면 되돌릴 수 있음');
    await A.$eval(editor + '[data-x-site] button', b => b.click());
    await set(editor + '[name=조리분]', '35'); await A.keyboard.press('Escape'); await A.waitForFunction(() => !overlays.length && DRAFTS.size); await sleep(400);
    await A.evaluate(() => openCompose('', { shelf: 'recipe' })); await sheetReady(A, editor + '[data-x-site] button'); await save();
    const id = await last(), d = await doc(id);
    check(d.사진주소 === SOUP.사진주소 && d.순서사진 === SOUP.순서사진 && d.다른링크 === SOUP.다른링크 && d.조리분 === '35' && !d.사진정보, '원고를 이어 써도 사진 주소와 다른 사이트 링크가 그대로 저장되고 사진 문서는 없음');

    // 목록 · 달력 · 상세 · 피드
    await loaded(`.jr-row[data-id="${id}"] .jr-thumb img`); await tap(A, '[data-jr=cal]'); await loaded('.jr-grid .jr-thumb img'); await shotsAt(A, 'pics-calendar', 360, 900); await tap(A, '[data-jr=log]');
    await see(id); await A.$eval(read + '.jr-flow input', i => i.click());
    await loaded(read + '.jr-from .jr-photo img'); await loaded(read + '.jr-flow .jr-photo img');
    const looks = await A.$eval(read + '.jr-detail', x => ({ pics: [...x.querySelectorAll('.jr-flow li')].map(l => !!l.querySelector('.jr-photo img')).join(), titles: [...x.querySelectorAll('.jr-flow li > div > b')].map(b => b.textContent).join(), said: x.querySelectorAll('.jr-flow li:first-child p').length,
      credit: x.querySelector('.jr-from .jr-src').textContent, rules: [...x.querySelectorAll('img[data-site]')].every(i => i.referrerPolicy === 'no-referrer' && i.loading === 'lazy' && i.decoding === 'async') }));
    check(looks.pics === 'true,false,true' && looks.titles === '고기 볶기,김치 볶기,끓이기' && looks.said === 2, '단계마다 할 일 제목, 문장마다 한 줄, 그 단계의 사진');
    check(looks.credit.includes('example.com') && looks.rules && asked.length && asked.every(a => !a[1]), '대표 사진 바로 아래에 출처와 원문, 어디서 왔는지는 보내지 않음');
    const also = await A.$eval(read + '.jr-detail > .jr-also', s => { const flow = s.parentNode.querySelector('.jr-flow'); return [flow.compareDocumentPosition(s) & 4 && s.nextElementSibling.matches('.jr-acts'), s.className, s.querySelector('h4').textContent, ...[...s.querySelectorAll('a')].map(a => [a.href, a.querySelector('b').textContent.slice(0, 8), a.querySelector('small')?.textContent, a.target === '_blank' && a.rel === 'noopener noreferrer' && a.offsetHeight >= 44].join('|'))]; });
    check(also.join(' ') === 'true jr-also 다른 사이트 레시피 https://www.example.org/stew|푹 익은 김치로|example.org|true https://blog.example.net/2|blog.exa||true', '순서를 다 읽은 다음에 다른 사이트의 레시피, 제목이 없으면 사이트 이름');
    await noSideScroll(A, '사진이 있는 레시피'); await shotsAt(A, 'pics-read', 360, 640); await shotsAt(A, 'pics-read', 360, 2200); await closeSheets(A);
    await A.evaluate(() => setTab('feed')); await loaded(`#post-${id} .jr-open img`);
    check((await A.$$(`#post-${id} img[data-site]`)).length === 1 && (await text(A, `#post-${id} .jr-photo small`)) === 'example.com', '피드에는 대표 사진 하나와 출처'); await shotsAt(A, 'pics-feed', 360, 900);
    await A.$eval(`#post-${id} .jr-open`, b => b.click()); await sheetReady(A, read + '.jr-guide'); await closeSheets(A);
    await A.evaluate(k => TripShare.view(TripShare.fromText(k)), await A.evaluate(id => `https://${FIREBASE_CONFIG.projectId}.web.app/?item=feed.${S.trip}.${id}`, id)); await sheetReady(A, '.pass-original .jr-guide');
    check(!!await A.$('.pass-original > .jr-photo img') && (await A.$$('.pass-original .jr-flow .jr-photo')).length === 2 && !!await A.$('.pass-original a[href="https://www.example.com/recipe/1"]'), '공유한 글에도 사진과 원문 링크'); check((await A.$$('.pass-original > .jr-also a')).length === 2, '공유한 글에도 다른 사이트 레시피'); check((await A.$eval('.pass-original a[href="https://www.example.com/recipe/1"]', a => a.offsetHeight)) >= 44, '공유한 글의 원문 링크도 누르기 쉬움'); await noSideScroll(A, '공유한 레시피'); await shotsAt(A, 'pics-shared', 360, 900); await closeSheets(A);

    // 순서를 고치면 사진이 줄을 따라감
    await edit(id); await set(editor + '[name=조리법]', [HOW[2], '간 보기: 싱거우면 소금을 넣어요.', HOW[0], HOW[1]].join('\n')); await save();
    check((await doc(id)).순서사진 === [P + 's3.jpg', '-', P + 's1.jpg', '-'].join('\n'), '줄을 옮기고 더하면 글이 같은 줄의 사진만 따라감');
    await edit(id); await set(editor + '[name=조리법]', ['끓이기: 물을 넉넉히 붓고 끓여요.', '간 보기: 싱거우면 소금을 넣어요.', HOW[0], HOW[1]].join('\n')); await save();
    check((await doc(id)).순서사진 === [P + 's3.jpg', '-', P + 's1.jpg', '-'].join('\n'), '줄 수가 같으면 고친 줄의 사진도 제자리');
    await edit(id); const before = (await doc(id)).수정시각; await save(); check((await doc(id)).수정시각 === before, '열었다 그대로 저장하면 고친 것이 아님');

    // 직접 올린 사진이 먼저
    await edit(id);
    await A.$eval(editor + 'input[type=file]', (e, bytes) => { const t = new DataTransfer(); t.items.add(new File([Uint8Array.from(atob(bytes), x => x.charCodeAt(0))], 'mine.png', { type: 'image/png' })); e.files = t.files; e.dispatchEvent(new Event('change', { bubbles: true })); }, png(120, 90).toString('base64'));
    await A.waitForSelector(editor + '.cmp-ph img'); await A.waitForFunction(s => !document.querySelector(s).disabled, {}, editor + '[data-ok]'); await save(); await see(id);
    check(!await A.$(read + '.jr-from .jr-photo') && !!await A.$(read + '.jr-pics img') && (await A.$$(read + '.jr-flow .jr-photo')).length === 2, '올린 사진이 있으면 그것이 대표이고 순서 사진은 그대로'); await closeSheets(A);

    // 링크를 지우거나 다른 사이트로 바꾸면 사진도 뺌
    await edit(id); await set(editor + '[name=xlink]', 'https://other.example.org/'); check(await A.$eval(editor + '[data-x-site]', e => e.hidden), '다른 사이트의 링크로 바꾸면 사진 줄이 없어짐');
    await set(editor + '[name=xlink]', ''); await save(); const cut = await doc(id); check(!cut.링크 && !cut.사진주소 && !cut.순서사진, '링크를 지우면 사진 주소도 지움');

    // 다른 사이트 링크: 원문을 지워도 남고, 원문과 같아지면 그 줄만, 빼면 모두
    check(cut.다른링크 === SOUP.다른링크, '링크를 지워도 다른 사이트 링크는 남음'); await see(id); check(!await A.$(read + '.jr-src') && (await A.$$(read + '.jr-also a')).length === 2, '원문이 없는 기록에도 다른 사이트 레시피'); await closeSheets(A);
    await edit(id); await set(editor + '[name=xlink]', 'https://example.org/stew/'); check((await text(A, editor + '[data-x-also]')).includes('링크 1개'), '원문과 같아진 주소만 뺌'); await set(editor + '[name=xlink]', '');
    const swap = () => A.$eval(editor + '[data-x-also] button', b => b.click()); await swap(); check((await text(A, editor + '[data-x-also]')).includes('뺐어요') && await A.evaluate(() => !!document.activeElement.closest('[data-x-also]')), '다른 사이트 링크를 빼면 되돌릴 수 있음');
    await swap(); check((await text(A, editor + '[data-x-also]')).includes('링크 2개'), '되돌리면 둘 다 돌아옴'); await swap(); await save(); await see(id); check((await doc(id)).다른링크 === '' && !await A.$(read + '.jr-also'), '빼고 저장하면 칸을 비우고 상세에서도 사라짐'); await closeSheets(A);

    // 못 불러온 사진 · 링크 없는 사진 · 찜을 이어 쓸 때
    const bad = await A.evaluate(async P => { const mk = async (제목, x) => { const r = uid('피드'); await createRow('피드', { id: r, 여행: S.trip, 작성자: getMe(), 본문: '', 작성시각: isoLocal(), uid: myUid(), 기록종류: 'recipe', 토픽: '저녁', 보관: '기록', 제목, 조리법: '끓여요.\n담아요.', ...x }); return rowsOf('피드').find(x => x.제목 === 제목).id; };
      return [await mk('없는 사진', { 링크: 'https://www.example.com/2', 사진주소: P + 'gone.jpg', 순서사진: P + 'gone2.jpg\n-' }), await mk('출처 없는 사진', { 사진주소: P + 'hero.jpg', 순서사진: P + 's1.jpg\n-' }), await mk('줄이 어긋난 사진', { 링크: 'https://www.example.com/3', 순서사진: P + 's1.jpg' })]; }, P);
    await ready(); await see(bad[0]); await A.waitForFunction(s => !document.querySelector(s), {}, read + '.jr-photo'); check((await A.$$(read + '.jr-flow li')).length === 2, '못 불러온 사진은 자리째 사라짐'); await closeSheets(A);
    await A.evaluate(() => setTab('home')); await A.waitForSelector(`.jr-row[data-id="${bad[0]}"]`); check(!await A.$(`.jr-row[data-id="${bad[0]}"] img`) && !!await A.$(`.jr-row[data-id="${bad[0]}"] .jr-print`), '목록에는 원래의 그림');
    for (const x of bad.slice(1)) { await see(x); check(!await A.$(read + 'img[data-site]'), x === bad[1] ? '링크가 없는 기록에는 사진도 없음' : '줄 수가 맞지 않는 순서 사진은 쓰지 않음'); await closeSheets(A); }
    const via = await A.evaluate(p => { const s = DailyJournal.seed(null, null, { source: { id: 'x', ...p, 기록종류: 'recipe' } }), plain = DailyJournal.seed(null, null, { source: { id: 'y', 제목: '글', 기록종류: 'recipe' } }); return [s.사진주소, s.순서사진, '사진주소' in plain || '다른링크' in plain, s.다른링크]; }, SOUP);
    check(via[0] === SOUP.사진주소 && via[1] === SOUP.순서사진 && via[3] === SOUP.다른링크 && !via[2], '찜을 기록으로 이을 때 사진 주소와 다른 사이트 링크도 옮기고, 없으면 칸을 만들지 않음');
  } finally { await A.browserContext().close(); }
}

// 할 일의 묶기: 장보기 그룹 여럿을 합쳐 보고(같은 재료는 한 줄), 한 줄을 체크하면 그룹마다 체크됨. 두 계정
async function bundleFlow(h) {
  const { browser, BASE, open, check, tap, sheetReady, text, signedIn, onHub, closeSheets, sleep, restList, fields, noSideScroll, shotsAt, mkGroup, goTab, openCard, hasToast } = h;
  const ready = p => p.waitForFunction(() => !UP.size && !S.pending && !FB.fresh.size && !FB.meta.rows?.hasPendingWrites);
  const set = (p, sel, v) => p.$eval(sel, (e, x) => { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);
  const quiet = p => p.evaluate(() => document.querySelectorAll('#toasts .toast').forEach(t => t.remove()));
  const undo = async p => { await p.evaluate(() => [...document.querySelectorAll('#toasts button')].filter(b => b.textContent.includes('되돌리기')).pop().click()); await ready(p); };
  const A = await open(await browser.createBrowserContext(), `${BASE}?emu&as=bundlejun`, 'bundlejun');
  try {
    await signedIn(A); await onHub(A); await A.evaluate(() => setNick('준호', { quiet: true }));
    const gid = await mkGroup(A, { 이름: '일요 밥상', kind: 'meetup', modules: ['plan', 'recipe', 'prep', 'feed'] });
    await A.waitForFunction(id => !FB.fresh.has(id) && S.pending === 0, {}, gid);
    const B = await open(await browser.createBrowserContext(), `${await A.evaluate(id => inviteURL(groupById(id)), gid)}&emu&as=bundleyura`, 'bundleyura');
    await signedIn(B); await B.evaluate(() => setNick('유라', { quiet: true }));
    await B.waitForFunction(id => S.trip === id && !S.hub && FB.loaded.has(id), {}, gid);
    await openCard(A, gid); await A.waitForFunction(() => curTrip().memberUids.length === 2); await goTab(A, 'prep');
    const todos = async () => (await restList(`groups/${gid}/rows`)).map(d => ({ id: d.name.split('/').pop(), ...fields(d) })).filter(r => r.tab === '준비');
    const until = async (fn, what) => { for (let i = 0; i < 60; i++) { const v = await fn(); if (v) return v; await sleep(250); } throw new Error(`시간 초과: ${what}`); };
    const cards = p => p.$$eval('#view > .view > .card.grp, #view .view > .card.grp', l => [...new Set(l)].map(c => c.querySelector('.grp-t b').textContent));
    const line = (name, part = '') => `.bd [data-key="ln-${name}"] ${part}`;
    const nums = p => p.evaluate(() => [document.querySelector('[data-filter=all] .num, [data-filter=all]').textContent, document.querySelector('[data-filter=left]').textContent, document.querySelector('.tab[data-tab=prep]').textContent].map(t => +t.replace(/\D/g, '')).join());

    /* ── 묶음이 없을 때: 지금 화면 그대로 ── */
    const STEW = '장보기 · 돼지고기 김치찌개와 두부구이', PORK = '장보기 · 제육볶음', CHICK = '장보기 · 닭볶음탕';
    const group = async (name, items) => {
      await A.evaluate((n, l) => openGroupForm({ name: n, items: l }), name, items); await sheetReady(A, '.ov.open [name=gname]');
      await tap(A, '.ov.open [data-save]'); await A.waitForFunction(() => !overlays.length); await ready(A); await sleep(380);
    };
    await group(STEW, ['돼지고기 200g (앞다리살)', '양파 1/2개 (140g)', '물 2컵', '두부 1/2모']);
    check(await A.evaluate(n => prepModel().groups[0].name === n, STEW) && !await A.$('.grp-top') && !await A.$('.bd'), '그룹 이름을 30자까지 그대로 담고, 그룹이 하나면 묶기 버튼이 없음');
    await group(PORK, ['돼지고기 300g (불고기용)', '양파 1/2개 (140g)', '고추장 2큰술']);
    await A.evaluate((g, trip) => { // 머리 행이 없는 그룹(항목을 적으며 만든 그룹)과 그룹 없는 일
      const rows = ['양파 1개', '물 600ml', '고추장 2큰술'].map(t => ({ 할일: t, 그룹: g })).concat([{ 할일: '세탁소 들르기', 그룹: '', 담당: myUid() }, { 할일: '장바구니', 그룹: g, 각자: '예' }])
        .map(r => normRow('준비', { 담당: '', 상태: '미완', 기한: '', 메모: '', ...r, id: uid('준비'), 여행: trip }));
      return runOps(rows.map(r => ({ action: 'create', sheet: '준비', id: r.id, record: r })));
    }, CHICK, gid);
    await ready(A); await quiet(A);
    const view = p => p.$eval('#view', e => e.innerHTML), before = await view(A);
    check((await cards(A)).join() === [STEW, PORK, CHICK].join() && !await A.$('.bd') && !await A.$('#view .seg [data-split]') && await nums(A) === '12,12,12' && (await A.$$('#view .row[data-key^="todo-"]')).length === 12 && (await text(A, '.grp-top')) === '그룹묶기',
      '묶기 전에는 그룹마다 카드 하나, 항목마다 한 줄이고 수도 항목 수', [await cards(A), await nums(A), await text(A, '.grp-top')]);

    /* ── 묶기 창 ── */
    const form = '.ov.open form[data-form=bundle] ', picks = () => A.$$eval(form + '[data-pick]', l => l.filter(b => b.getAttribute('aria-checked') === 'true').map(b => b.dataset.pick).join());
    await group('주말 집안일', ['분리수거']); await quiet(A);
    await tap(A, '[data-action=bd-new]'); await sheetReady(A, form + '[name=bname]');
    check(await A.$eval(form + '[name=bname]', e => e.value) === '장보기' && await picks() === [STEW, PORK, CHICK].join() && (await text(A, form + `[data-pick="${CHICK}"]`)).includes('항목 4개'), '묶기 창은 장보기 그룹을 미리 골라 두고 이름을 적어 둠', await picks());
    await set(A, form + '[name=bname]', ''); await tap(A, '.ov.open [data-save]');
    check((await text(A, form)).includes('묶음 이름을 입력해 주세요.'), '이름이 비면 칸 아래에 알림');
    await set(A, form + '[name=bname]', '주말 장보기'); for (const k of [PORK, CHICK]) await tap(A, form + `[data-pick="${k}"]`);
    await tap(A, '.ov.open [data-save]');
    check((await text(A, form)).includes('그룹을 둘 이상 골라 주세요.') && !await A.$('.bd'), '하나만 고르면 그 자리에서 알림');
    check(await A.evaluate(() => { const e = document.querySelector('.ov.open #bd-err'); return !!e && e.previousElementSibling.textContent === '묶을 그룹' && document.activeElement.matches('[data-pick]') && e.getBoundingClientRect().bottom < document.activeElement.getBoundingClientRect().top + 1; }), '알림은 그룹 목록 바로 위, 초점은 첫 그룹');
    for (const k of [PORK, CHICK]) await tap(A, form + `[data-pick="${k}"]`);
    await noSideScroll(A, '묶기 창'); await shotsAt(A, 'daily-bundle-form', 360, 740);
    await tap(A, '.ov.open [data-save]'); await A.waitForSelector('.bd'); await ready(A); await hasToast(A, '그룹 3개를 묶었어요.');
    const heads = async () => (await todos()).filter(r => !r.할일 && r.묶음).map(r => `${r.그룹}>${r.묶음}`).sort().join();
    check(await heads() === [STEW, PORK, CHICK].map(g => `${g}>주말 장보기`).sort().join(), '묶음은 그룹의 머리 행에 이름만 저장하고, 머리 행이 없던 그룹은 만듦', await heads());

    /* ── 합친 줄 ── */
    const all = await A.$$eval('.bd .row', l => l.map(r => r.querySelector('.t').textContent.replace(/\s+/g, ' ').trim()));
    check(all.join('|') === '돼지고기 200g + 300g|양파 2개|물 2컵 + 600ml|두부 1/2모|고추장 4큰술|장바구니', '같은 재료는 한 줄로, 단위가 같으면 더하고 다르면 나란히', all);
    check((await text(A, line('양파', '.d'))) === '돼지고기 김치찌개와 두부구이 1/2개 (140g), 제육볶음 1/2개 (140g), 닭볶음탕 1개' && (await text(A, line('두부', '.d'))) === '돼지고기 김치찌개와 두부구이' && !(await text(A, '.bd')).includes('담당 미정'), '아래에 메뉴마다 드는 양, 메뉴가 하나면 이름만', await text(A, line('양파', '.d')));
    check((await cards(A)).join() === '주말 장보기,주말 집안일' && (await text(A, '.bd .grp-h')).includes('0/6') && await nums(A) === '8,8,8', '묶인 그룹은 밖에 또 나오지 않고, 남은 일과 배지도 합친 줄로 셈', [await cards(A), await nums(A)]);

    /* ── 한 줄 체크 = 행마다 체크 ── */
    const state = async t => (await todos()).filter(r => String(r.할일).startsWith(t)).map(r => r.상태).join(), on = (p, t, want) => p.waitForFunction((t, w) => rowsOf('준비').filter(r => r.할일.startsWith(t)).map(r => r.상태).join() === w, {}, t, want);
    check((await A.$eval(line('양파', '.check'), e => e.getAttribute('aria-label'))) === '양파 2개 완료로 표시', '체크 버튼 이름에 재료와 양');
    await tap(A, line('고추장', '.check')); await ready(A);
    check(await state('고추장') === '완료,완료' && !!await A.$(line('고추장', '[data-s="완료"]')) && (await A.$$eval('.bd .row', l => l.pop().dataset.key)) === 'ln-고추장' && (await text(A, '.bd .grp-h')).includes('1/6'), '합친 줄을 체크하면 두 그룹의 행이 서버에도 완료, 끝난 줄은 아래로', await state('고추장'));
    await A.evaluate(s => { document.querySelector(s).click(); document.querySelector(s).click(); document.querySelector(s).click(); }, line('물', '.check')); await ready(A);
    check(await state('물') === '완료,완료' && await A.evaluate(() => rowsOf('준비').filter(r => r.할일.startsWith('물')).every(r => r.상태 === '완료')), '빨리 세 번 눌러도 화면과 서버가 같음', await state('물'));
    await tap(A, line('물', '.check')); await ready(A);
    check(await state('물') === '미완,미완', '다 끝난 줄을 누르면 모두 미완으로');

    /* ── 상대 화면 ── */
    await goTab(B, 'prep'); await B.waitForSelector('.bd'); await on(B, '물', '미완,미완'); await on(B, '고추장', '완료,완료');
    check((await text(B, '.bd')) === (await text(A, '.bd')), '상대 화면에도 같은 묶음과 같은 줄', [await text(A, '.bd'), await text(B, '.bd')]);
    await tap(B, '.bd [data-action=bd-view][data-split="1"]'); await B.waitForSelector('.bd .grp');
    check((await B.$$eval('.bd .grp .grp-t b', l => l.map(b => b.textContent).join())) === [STEW, PORK, CHICK].join() && (await B.$$('.bd .grp form[data-form=grp-add]')).length === 3 && (await B.$$('.bd .grp [data-action=grp-menu]')).length === 3 && !!await B.$('.bd [data-split="1"][aria-pressed=true]') && !await A.$('.bd .grp'),
      '그룹별로 보면 원래 그룹 카드 그대로, 보기는 내 화면에서만 바뀜');
    check(await nums(B) === await nums(A), '보기를 바꿔도 수는 그대로', [await nums(A), await nums(B)]);

    /* ── 일부만 끝난 줄 · 재료 창 ── */
    await tap(A, line('양파', '.body')); await sheetReady(A, '.ov.open [data-ln] .row');
    check((await A.$eval('.ov.open [data-ln] .row:nth-child(2) .check', e => e.getAttribute('aria-label'))) === '제육볶음 양파 1/2개 (140g) 완료로 표시', '재료 창의 체크 버튼 이름에 메뉴');
    check((await text(A, '.ov.open h3')) === '양파 2개' && (await A.$$('.ov.open [data-ln] .row')).length === 3 && (await text(A, '.ov.open [data-ln] .row:nth-child(2)')) === '양파 1/2개 (140g) 제육볶음'.replace(') ', ')'), '합친 줄을 누르면 그 재료의 창: 메뉴마다 한 줄', await text(A, '.ov.open [data-ln]'));
    const pork = await A.evaluate(g => rowsOf('준비').find(r => r.그룹 === g && r.할일.startsWith('양파')).id, PORK);
    await tap(B, `.bd .grp [data-action=toggle][data-id="${pork}"]`); await ready(B);
    await A.waitForFunction(() => document.querySelector('.ov.open h3').textContent === '양파 1개 반' && document.querySelectorAll('.ov.open [data-ln] .row.done').length === 1);
    check(true, '열어 둔 재료 창은 상대가 체크하면 바로 바뀜');
    await tap(A, '.ov.open [data-ln] .row:nth-child(1) .check'); await ready(A);
    await A.waitForFunction(() => document.querySelector('.ov.open h3').textContent === '양파 1개');
    await tap(A, '.ov.open [data-ln] .row:nth-child(1) .check'); await ready(A);
    await tap(A, '.ov.open [data-ln] .row:nth-child(3) .body'); await sheetReady(A, '.ov.open [name="할일"]');
    check(await A.$eval('.ov.open [name="할일"]', e => e.value) === '양파 1개', '창의 줄을 누르면 그 항목을 고치는 폼');
    await closeSheets(A);
    check((await text(A, line('양파', '.t'))) === '양파 1개 반' && (await A.$$eval(line('양파', '.d s'), l => l.map(s => s.textContent).join())) === '제육볶음 1/2개 (140g)' && !await A.$(line('양파', '[data-s="완료"]')), '일부만 끝나면 그 메뉴만 줄을 긋고 남은 양만 더함', await text(A, line('양파')));
    await tap(A, line('양파', '.check')); await ready(A); check(await state('양파') === '완료,완료,완료', '이어서 체크하면 남은 것까지 모두 완료');
    await tap(A, `#view [data-filter=left]`); check(!await A.$(line('양파')) && !!await A.$(line('물')) && (await text(A, '.bd .grp-h')).includes('2/6'), '남은 일만 보면 끝난 줄은 숨고 묶음의 진행은 그대로'); await tap(A, '#view [data-filter=all]');

    /* ── 진행중 · 기한 · 담당 꼬리표, 좁은 화면 ── */
    await A.evaluate((g1, g2) => { const at = g => rowsOf('준비').find(r => r.그룹 === g && r.할일.startsWith('돼지고기')).id; return runOps([{ action: 'update', sheet: '준비', id: at(g1), record: { 상태: '진행중', 담당: myUid(), 기한: '2027-03-09' } }, { action: 'update', sheet: '준비', id: at(g2), record: { 담당: curTrip().memberUids.find(u => u !== myUid()), 기한: '2027-03-07' } }]); }, STEW, PORK); await ready(A);
    const tags = await text(A, line('돼지고기', '.tags'));
    check(tags.includes('진행중') && tags.includes('준호, 유라') && tags.includes('3/7') && !tags.includes('3/9'), '진행중, 담당 둘, 더 이른 기한이 꼬리표로', tags);
    check(await A.$eval(line('돼지고기'), row => {
      const faces = [...row.querySelectorAll('.who .pav img')], amounts = [...row.querySelectorAll('.num')];
      return faces.length === 2 && faces.every(x => x.alt === '') && amounts.length === 3 &&
        amounts.every(x => Math.abs(x.getBoundingClientRect().right - amounts[0].getBoundingClientRect().right) < 1);
    }), '두 담당자의 프로필과 합계, 메뉴별 양의 오른쪽 정렬');
    check(await A.$eval(line('양파'), row => row.classList.contains('done') && !row.querySelector('.tag.s-완료') &&
      getComputedStyle(row.querySelector('.t')).textDecorationLine === 'none' && row.querySelector('.check').getAttribute('aria-label').includes('완료 취소')),
    '모두 체크한 재료도 이름과 양에 줄을 긋지 않고 체크로 완료 표시');
    await quiet(A); await noSideScroll(A, '묶음 카드'); await shotsAt(A, 'daily-bundle', 360, 800);
    await quiet(B); await noSideScroll(B, '그룹별로 보기'); await shotsAt(B, 'daily-bundle-split', 360, 800);

    /* ── 홈 · 알림에서 열기 · 접기 ── */
    await tap(A, '.bd > .grp-h .grp-tog'); check(!await A.$('.bd .row') && !await A.$('.bd .seg') && await A.$eval('.bd .grp-tog', e => e.getAttribute('aria-expanded')) === 'false', '묶음도 접힘');
    const water = await A.evaluate(() => rowsOf('준비').find(r => r.할일 === '물 600ml').id);
    check(await A.evaluate(id => showTodo(id), water) && await A.evaluate(() => document.activeElement.closest('.row')?.dataset.key === 'ln-물') && await A.evaluate(() => showTodo('없는-항목')) === false, '알림에서 항목을 열면 묶음을 펼치고 그 항목이 든 줄로');
    await tap(A, '.bd > .grp-h .grp-tog');
    await goTab(A, 'home'); await A.waitForSelector('[data-key="h-todo"] [data-group]');
    const home = await A.$$eval('[data-key="h-todo"] [data-group]', l => l.map(b => [b.dataset.key, b.textContent.replace(/\s+/g, ' ').trim()]));
    check(home.length === 2 && home[0][0] === 'hb-주말 장보기' && home[0][1].includes('2/6') && home[1][0] === 'hg-주말 집안일', '홈의 할 일 칸에서 묶음은 한 줄', home);
    await quiet(A); await shotsAt(A, 'daily-bundle-home', 360, 800); await tap(A, '[data-key="hb-주말 장보기"]');
    await A.waitForSelector('.bd .row'); check(await A.evaluate(() => S.tab === 'prep' && document.activeElement === document.querySelector('.bd .grp-tog') && document.activeElement.getAttribute('aria-expanded') === 'true'), '홈의 묶음 줄을 누르면 할 일에서 펼쳐짐');

    /* ── 보기 전용 ── */
    const b = await B.evaluate(() => myUid());
    await A.evaluate(u => FB.F.updateDoc(tripRef(S.trip), { viewers: [u] }), b); await B.waitForFunction(() => isViewer(curTrip()) && !!document.querySelector('#view .ro-bar'));
    const seen = sel => B.evaluate(s => [...document.querySelectorAll(s)].some(e => e.offsetWidth > 0), sel);
    check(!await seen('[data-action=bd-new]') && !await seen('[data-action=bd-menu]') && !await seen('.bd [data-action=grp-menu]') && !await seen('.bd form'), '보기 전용에게는 묶기, 묶음 메뉴, 그룹 메뉴, 더하기가 없음');
    await tap(B, '.bd [data-action=bd-view][data-split=""]'); await B.waitForSelector(line('물')); await quiet(B);
    await tap(B, line('물', '.check')); await sleep(300);
    check(await state('물') === '미완,미완' && await B.evaluate(() => rowsOf('준비').filter(r => r.할일.startsWith('물')).every(r => r.상태 === '미완')) && !!(await text(B, '#toasts')), '보기 전용은 보기만 바꾸고 체크는 안 됨');
    await tap(B, line('물', '.body')); await sheetReady(B, '.ov.open [data-ln] .check'); await tap(B, '.ov.open [data-ln] .check'); await sleep(300);
    check(await state('물') === '미완,미완', '재료 창의 체크도 안 됨'); await closeSheets(B);
    await A.evaluate(() => FB.F.updateDoc(tripRef(S.trip), { viewers: [] })); await B.waitForFunction(() => !isViewer(curTrip()));

    /* ── 고치기 · 빼기 · 풀기와 되돌리기 ── */
    await quiet(A); await tap(A, '[data-action=bd-menu]'); await sheetReady(A, '.ov.open [data-b=edit]'); await tap(A, '.ov.open [data-b=edit]'); await sheetReady(A, form + '[name=bname]');
    check(await A.$eval(form + '[name=bname]', e => e.value) === '주말 장보기' && await picks() === [STEW, PORK, CHICK].join(), '묶음 고치기는 지금 이름과 그룹으로 열림');
    await set(A, form + '[name=bname]', '일요일 장보기'); await tap(A, form + `[data-pick="${CHICK}"]`); await tap(A, '.ov.open [data-save]'); await A.waitForFunction(() => document.querySelector('.bd .grp-t b')?.textContent === '일요일 장보기'); await ready(A); await sleep(380);
    check((await cards(A)).join() === ['일요일 장보기', CHICK, '주말 집안일'].join() && await heads() === [STEW, PORK].map(g => `${g}>일요일 장보기`).sort().join(), '이름을 바꾸고 뺀 그룹은 카드로 돌아옴', await cards(A));
    await quiet(A); await tap(A, '.bd [data-split="1"]'); await tap(A, `.bd [data-action=grp-menu][data-group="${PORK}"]`); await sheetReady(A, '.ov.open [data-g=unbundle]'); await tap(A, '.ov.open [data-g=unbundle]');
    await A.waitForFunction(() => document.querySelectorAll('.bd .grp').length === 1); await ready(A); check((await cards(A)).includes(PORK), '그룹 메뉴에서 묶음에서 빼기'); await undo(A);
    await A.waitForFunction(() => document.querySelectorAll('.bd .grp').length === 2);
    await quiet(A); await sleep(380); await tap(A, '[data-action=bd-menu]'); await sheetReady(A, '.ov.open [data-b=off]'); await tap(A, '.ov.open [data-b=off]');
    await A.waitForFunction(() => !document.querySelector('.bd')); await ready(A); await hasToast(A, '묶음을 풀었어요.');
    check(await heads() === '' && (await todos()).filter(r => r.할일).length === 13 && (await cards(A)).join() === [STEW, PORK, CHICK, '주말 집안일'].join() && await state('양파') === '완료,완료,완료', '묶음을 풀면 그룹과 항목, 체크는 그대로', await cards(A));
    await B.waitForFunction(() => !document.querySelector('.bd')); await undo(A); await A.waitForSelector('.bd');
    check(await heads() === [STEW, PORK].map(g => `${g}>일요일 장보기`).sort().join(), '되돌리면 묶음이 돌아옴', await heads()); await B.waitForSelector('.bd'); check(true, '상대 화면에도 다시 보임');

    /* ── 있는 묶음에 더하기, 상대가 그사이 한 일은 그대로 ── */
    await quiet(A); await sleep(380); await tap(A, '[data-action=bd-new]'); await sheetReady(A, form + '[data-join]');
    for (const k of (await picks()).split(',').filter(k => k && k !== CHICK)) await tap(A, form + `[data-pick="${k}"]`);
    await tap(A, form + '[data-join="일요일 장보기"]');
    check(await A.$eval(form + '[name=bname]', e => e.value) === '일요일 장보기' && await picks() === CHICK && await A.$eval(form + '[data-join]', e => e.getAttribute('aria-pressed')) === 'true', '있는 묶음을 누르면 이름이 채워짐', await picks());
    await noSideScroll(A, '있는 묶음에 더하기'); await shotsAt(A, 'daily-bundle-join', 360, 740);
    await tap(A, '.ov.open [data-save]'); await A.waitForFunction(() => prepModel().bundles[0]?.groups.length === 3); await ready(A); await hasToast(A, '일요일 장보기에 더했어요.');
    check(await heads() === [STEW, PORK, CHICK].map(g => `${g}>일요일 장보기`).sort().join(), '그룹 하나도 있는 묶음에 더할 수 있음', await heads());
    await B.waitForFunction(() => prepModel().bundles[0]?.groups.length === 3); await quiet(A); await sleep(380);
    await tap(A, '[data-action=bd-menu]'); await sheetReady(A, '.ov.open [data-b=edit]'); await tap(A, '.ov.open [data-b=edit]'); await sheetReady(A, form + '[name=bname]');
    await B.evaluate(n => runOps(bundleOps(prepModel().groups.filter(G => G.name === n), '일요일 장보기'), {}), '주말 집안일'); await ready(B); await A.waitForFunction(() => prepModel().bundles[0].groups.length === 4);
    await tap(A, form + `[data-pick="${CHICK}"]`); await tap(A, '.ov.open [data-save]'); await A.waitForFunction(() => prepModel().bundles[0].groups.length === 3); await ready(A);
    check(await heads() === [STEW, PORK, '주말 집안일'].map(g => `${g}>일요일 장보기`).sort().join(), '고치는 사이 상대가 더한 그룹은 그대로, 내가 끈 것만 빠짐', await heads());

    await sleep(380); await tap(A, '[data-action=bd-menu]'); await sheetReady(A, '.ov.open [data-b=edit]'); await tap(A, '.ov.open [data-b=edit]'); await sheetReady(A, form + '[name=bname]');
    await B.waitForFunction(() => prepModel().bundles[0]?.groups.length === 3); await B.evaluate(() => runOps(bundleOps(prepModel().bundles[0].groups, '토요일 장보기'), {})); await ready(B); await A.waitForFunction(() => prepModel().bundles[0].name === '토요일 장보기');
    await tap(A, form + '[data-pick="주말 집안일"]'); await tap(A, '.ov.open [data-save]'); await A.waitForFunction(() => prepModel().bundles[0].groups.length === 2); await ready(A);
    check(await heads() === [STEW, PORK].map(g => `${g}>토요일 장보기`).sort().join(), '고치는 사이 상대가 이름을 바꿨으면 새 이름의 묶음에 이어서 고침', await heads());
    await sleep(380); await tap(A, '[data-action=bd-menu]'); await sheetReady(A, '.ov.open [data-b=edit]'); await tap(A, '.ov.open [data-b=edit]'); await sheetReady(A, form + '[name=bname]');
    await B.evaluate(() => runOps(bundleOps(prepModel().groups, ''), {})); await ready(B); await A.waitForFunction(() => !prepModel().bundles.length); await quiet(A);
    await tap(A, form + `[data-pick="${CHICK}"]`); await tap(A, '.ov.open [data-save]'); await hasToast(A, '그사이 묶음이 풀렸어요.');
    check(await heads() === '' && await A.evaluate(() => !document.querySelector('.ov.open')), '고치는 사이 상대가 묶음을 풀었으면 알리고 아무것도 쓰지 않음', await heads());
    await A.evaluate(l => runOps(bundleOps(prepModel().groups.filter(G => l.includes(G.name)), '일요일 장보기'), {}), [STEW, PORK, '주말 집안일']); await ready(A);

    /* ── 재료 창을 연 채 묶음이 풀려도, 적던 글이 있는 그룹이 묶여도 ── */
    await sleep(380); await tap(A, '.bd [data-split=""]'); await A.waitForSelector(line('양파', '.body')); await tap(A, line('양파', '.body')); await sheetReady(A, '.ov.open [data-ln] .row');
    await B.waitForFunction(() => prepModel().bundles[0]?.groups.length === 3); await B.evaluate(() => runOps(bundleOps(prepModel().groups, ''), {})); await ready(B); await A.waitForFunction(() => !prepModel().bundles.length); await sleep(150);
    check((await A.$$('.ov.open [data-ln] .row')).length === 2, '재료 창을 연 사이 묶음이 풀려도 항목은 그대로', await text(A, '.ov.open')); await closeSheets(A);
    const typing = `#view form[data-group="${PORK}"] [name=grp-item]`; await A.focus(typing); await A.keyboard.type('깻잎 한 묶');
    await B.evaluate((a, b) => runOps(bundleOps(prepModel().groups.filter(G => [a, b].includes(G.name)), '같이 장보기'), {}), STEW, PORK); await ready(B); await A.waitForSelector('.bd'); await sleep(150); await A.keyboard.type('음');
    check(await A.evaluate(s => { const e = document.activeElement; return e.matches(s) && e.value === '깻잎 한 묶음' && !!e.closest('.bd'); }, typing), '항목을 적는 사이 상대가 묶어도 적던 글과 초점이 그대로', await A.evaluate(() => [document.activeElement.name, document.activeElement.value]));
    await A.keyboard.press('Enter'); await ready(A); check((await todos()).some(r => r.할일 === '깻잎 한 묶음' && r.그룹 === PORK) && await A.$eval(typing, e => e.value) === '', '이어서 더하면 그 그룹에 들어가고 칸이 비워짐');

    /* ── 머리 행이 둘인 그룹, 묶은 뒤 상대가 정한 담당, 행사 홈 ── */
    await A.evaluate((g, trip) => { const id = uid('준비'); return runOps([{ action: 'create', sheet: '준비', id, record: normRow('준비', { id, 여행: trip, 할일: '', 담당: '', 상태: '미완', 기한: '', 메모: '', 그룹: g, 묶음: '같이 장보기' }) }], {}); }, PORK, gid); await ready(A);
    await A.evaluate(() => runOps(bundleOps(prepModel().bundles[0].groups, ''), {})); await ready(A);
    check(await heads() === '' && await A.evaluate(() => !prepModel().bundles.length), '머리 행이 둘이어도 묶음이 모두 풀림', await heads());
    await A.evaluate(g => { const G = prepModel().groups.find(x => x.name === g); return runOps(G.heads.map(r => ({ action: 'delete', sheet: '준비', id: r.id })), {}); }, CHICK); await ready(A); await quiet(A);
    await A.evaluate((a, b) => runOps(bundleOps(prepModel().groups.filter(G => [a, b].includes(G.name)), '저녁 장보기'), { undo: { msg: '묶음' } }), PORK, CHICK); await ready(A);
    await B.waitForFunction(g => prepModel().groups.find(x => x.name === g)?.bundle, {}, CHICK); await B.evaluate(g => updateRow('준비', prepModel().groups.find(x => x.name === g).head.id, { 담당: myUid() }), CHICK); await ready(B);
    await A.waitForFunction(g => prepModel().groups.find(x => x.name === g).head.담당, {}, CHICK); await undo(A);
    check((await text(A, '#toasts')).includes('그사이 다른 사람이 고쳐서') && await A.evaluate(g => !!prepModel().groups.find(x => x.name === g).head?.담당, CHICK), '묶은 뒤 상대가 담당을 정했으면 되돌리기로 지우지 않음', await text(A, '#toasts'));
    await A.evaluate(() => checkTodos(rowsOf('준비').filter(r => r.할일.startsWith('고추장')))); await ready(A); // 제육볶음(담당 없음)과 닭볶음탕(유라)에 하나씩
    const roles = await A.evaluate(() => { const d = document.createElement('div'); d.innerHTML = homeRoles(curTrip()); return [+d.querySelector('.count').textContent, prepLines(r => !isEach(r) && r.상태 !== '완료').length, d.textContent.replace(/\s+/g, ' ')]; });
    check(roles[0] === roles[1] && roles[2].split('고추장 2큰술').length === 3 && roles[2].includes('돼지고기 300g,'), '행사 홈의 나눈 일도 합친 줄로 셈', roles);
    await quiet(A);

    /* ── 모두 처음대로 하면 화면도 처음과 같음 ── */
    await A.evaluate(() => runOps(rowsOf('준비').filter(r => r.할일 === '깻잎 한 묶음').map(r => ({ action: 'delete', sheet: '준비', id: r.id })), {})); await ready(A);
    await A.evaluate(g => { const G = prepModel().groups.find(x => x.name === g); return runOps(G.heads.slice(1).map(r => ({ action: 'delete', sheet: '준비', id: r.id })).concat(prepModel().groups.flatMap(x => x.heads).filter(r => r.담당).map(r => ({ action: 'update', sheet: '준비', id: r.id, record: { 담당: '' } }))), {}); }, PORK); await ready(A);
    await A.evaluate(() => { const G = prepModel(); return runOps(bundleOps(G.groups, '').concat(G.groups.find(g => g.name === '주말 집안일').items.concat(G.groups.find(g => g.name === '주말 집안일').head).map(r => ({ action: 'delete', sheet: '준비', id: r.id })),
      rowsOf('준비').filter(r => r.할일 && r.그룹 !== '주말 집안일' && r.각자 !== '예').map(r => ({ action: 'update', sheet: '준비', id: r.id, record: { 상태: '미완', 기한: '', ...(r.그룹 ? { 담당: '' } : {}) } })))); });
    await ready(A); await sleep(200); const after = await view(A);
    check(after === before, '묶음을 풀면 처음 화면과 글자 하나까지 같음', after === before ? '' : [...after].findIndex((c, i) => c !== before[i]) + ' ' + after.slice(Math.max(0, [...after].findIndex((c, i) => c !== before[i]) - 80)).slice(0, 300));
    await B.browserContext().close();
  } finally { await A.browserContext().close(); }
}
