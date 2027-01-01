// 개발 중: SMOKE_ONLY=daily DAILY_ONLY=main | fill (앞 · 새 칸과 미리 채운 작성 창)
export async function dailyFlow(h) {
  const only = (process.env.DAILY_ONLY || '').split(',').filter(Boolean), on = k => !only.length || only.includes(k);
  if (on('main')) await mainFlow(h);
  if (on('fill')) await fillFlow(h);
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
    await tap(A,'.jr-row'); await sheetReady(A,read+'.jr-steps');
    await tap(A,read+'.jr-steps label');
    check((await A.$$(read+'.jr-steps label')).length===4 && !!await A.$(read+'.jr-steps input:checked'), '재료와 조리 순서를 한 줄씩 확인');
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
    await sheetReady(A,'.pass-original .jr-steps');
    check((await text(A,'.pass-original')).includes('버섯 토스트') && (await text(A,'.pass-original')).includes('호밀빵'), '공유한 레시피를 열면 제목과 재료가 보임');
    await tap(A,'.ov.open [data-jump]');await sheetReady(A,read+'.jr-steps');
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
    check(saved.tab === '피드' && saved.기록종류 === 'recipe' && saved.보관 === '기록' && saved.조리분 === '20' && saved.재료 === RECIPE.재료 && saved.조리법 === RECIPE.조리법 && saved.링크 === RECIPE.링크 && saved.토픽 === '도시락' && saved.본문 === RECIPE.본문, '서버의 행에 재료와 순서, 링크까지 적힘');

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
    await A.evaluate(id => openComments(id, true), r.id); await sheetReady(A, read + '.jr-steps');
    const steps = await A.$$eval(read + '.jr-steps:nth-of-type(2) label', l => l.map(x => [x.querySelector('b').textContent, x.querySelector('span').textContent]));
    check(steps.length === 5 && steps[0][1].startsWith('토마토를') && steps[2][1].startsWith('같은 팬') && steps[3][1].startsWith('1.5큰술') && steps.map(x => x[0]).join() === '1,2,3,4,5' && steps[4][1].startsWith('2단계로'), '적어 둔 번호는 떼고 1.5큰술은 그대로');
    check(await A.$eval(read + '.jr-src', a => a.textContent.includes('example.com') && !a.textContent.includes('www.') && a.href === 'https://www.example.com/recipes/tomato-egg' && a.target === '_blank' && a.rel.includes('noopener') && a.offsetHeight >= 44), '링크가 있으면 사이트 이름이 보이는 원문 줄');
    await tap(A, read + '.jr-steps:nth-of-type(2) label'); await noSideScroll(A, '레시피 상세');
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
    await tap(A, `#post-${w.id} .jr-read-more`); await sheetReady(A, read + '.jr-steps');
    const moves = await A.$$eval(read + '.jr-steps label span', l => l.map(x => x.textContent));
    check(moves[1] === '런지 10회 3세트' && moves[2] === '벽에 기대 앉기 40초', '글머리와 동그라미 번호도 겹치지 않음');
    await tap(A, read + '.jr-steps label'); check(!!await A.$(read + '.jr-steps input:checked'), '동작을 하나씩 체크');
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
