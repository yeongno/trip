/* 앱 안팎에서 같은 주소를 쓴다. 링크는 위치만 가리킨다. 미리보기와 원본 모두 받는 사람의 권한으로 읽는다. */
(() => {
  'use strict';
  const types = {
    feed: ['피드', '피드 글', 'image'], plan: ['일정', '일정', 'calendar'],
    day: ['', '하루 일정', 'calendar'], plans: ['', '전체 일정', 'calendar'],
    notice: ['공지', '공지', 'megaphone'], poll: ['투표', '투표', 'vote'],
    share: ['공유', '공유함', 'box'], todo: ['준비', '할 일', 'check-square'],
    stay: ['숙소', '숙소', 'bed'], air: ['항공', '교통', 'plane'], tour: ['투어', '투어', 'ticket'],
  };
  const app = `https://${FIREBASE_CONFIG.projectId}.web.app/`, base = app + '?item=';
  const compact = (v, n) => {
    const text = String(v || '').replace(/\s+/g, ' ').trim(), chars = Array.from(text);
    return chars.length > n ? chars.slice(0, n - 1).join('') + '…' : text;
  };
  function parse(key) {
    const m = /^([a-z]+)\.([\w-]{1,128})\.([\w-]{1,160})$/.exec(key || '');
    if (!m || !Object.hasOwn(types, m[1])) return null;
    const [, kind, gid, id] = m, [tab, label, ic] = types[kind];
    if (kind === 'day' && (!pd(id) || ymd(pd(id)) !== id)) return null;
    if (kind === 'plans' && id !== 'all') return null;
    return { key, kind, gid, id, tab, label, ic, url: base + key };
  }
  // 예전 앱에서도 읽히는 일반 메시지다. 마지막 줄이 우리 앱의 항목 링크일 때만 카드로 그린다.
  function fromText(text) {
    if (!text || !text.includes(base)) return null;
    const cut = text.lastIndexOf('\n') + 1, url = text.slice(cut);
    if (!url.startsWith(base)) return null;
    const ref = parse(url.slice(base.length));
    return ref && { ...ref, note: text.slice(0, cut).trimEnd() };
  }
  function describe(ref, r, group) {
    const { kind, label, tab, id } = ref;
    const ph = kind === 'feed' ? photosOf(r) : [], first = ph[0]?.t || '';
    const thumb = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(first) ? first : '';
    const date = d => pd(d) ? `${d.slice(0, 4)}년 ${md(d)}` : '';
    let title = r[TITLE_KEY[tab]], detail = '', summary = '';
    if (kind === 'feed') {
      title = r.제목 || r.본문 || (ph.length ? `사진 ${ph.length}장` : label);
      detail = [r.보관, r.토픽, date(r.기록일), ...DailyJournal.measurements(r), r.장소, ph.length ? `사진 ${ph.length}장` : '', postAgo(r.작성시각)].filter(Boolean).join(' · ');
      summary = r.본문;
    } else if (kind === 'plan') {
      detail = [isHeld(r) ? '보류' : date(r.날짜) || '날짜 미정', r.시간, r.장소].filter(Boolean).join(' · ');
      summary = [title, detail].filter(Boolean).join('\n');
    } else if (!tab) {
      title = kind === 'day' ? date(id) : '전체 일정';
      detail = group?.이름 || r.이름;
    } else if (kind === 'todo') {
      detail = [r.기한 && date(r.기한), r.상태].filter(Boolean).join(' · ');
      summary = title;
    } else if (['stay', 'air', 'tour'].includes(kind)) {
      title = bookTitle(tab, r);
      detail = [date(r.체크인 || r.날짜), r.출발시각 || r.시간].filter(Boolean).join(' · ');
    } else {
      detail = kind === 'share' ? r.종류 : kind === 'poll' ? (pollOpenNow(r) ? '진행 중' : '마감됨') : r.본문;
      summary = title;
    }
    return { ...ref, ...(kind === 'feed' && r.보관 && r.제목 ? { journal: DailyJournal.kind(r) || 'home' } : {}), title: compact(title, 110) || label, detail: compact(detail || group?.이름, 100), thumb,
      summary: compact(summary, 180), group: compact(group?.이름, 60) };
  }
  // 기기의 이전 사본으로는 접근 권한을 확인할 수 없다. 그룹 전체 글도 서버의 글 한 건 읽기 규칙을 따른다.
  async function read(ref) {
    if (!ref || MODE !== 'live' || !myUid() || FB.wiping) return null;
    const { gid, id, tab } = ref, me = myUid();
    try {
      const snap = await FB.F.getDocFromServer(tab ? rowRef(gid, id) : tripRef(gid));
      if (me !== myUid() || FB.wiping || !snap.exists()) return null;
      const d = snap.data(), g = groupById(gid);
      if (tab ? d.tab !== tab : !d.memberUids?.includes(me)) return null;
      if (tab === '공유' && d.종류 === '계좌') return null;
      const row = tab ? adaptRow(tab, { id, data: d }, gid, g?.people || {}) : d;
      return { row, item: describe(ref, row, g) };
    } catch (e) {
      return ['permission-denied', 'not-found'].includes(e.code) ? null : false;
    }
  }
  // false는 연결 실패, null은 권한이 없거나 사라진 항목이다. 방 안에서는 간결한 표시 정보만 갖고 있는다.
  const preview = async ref => { const v = await read(ref); return v && v.item; };
  const issue = v => v === false ? '연결을 확인하고 다시 눌러 주세요.' : '볼 권한이 없거나 삭제된 항목이에요.';
  function card(ref, v, mode = 'bubble') {
    const data = v || ref, wait = v === undefined;
    const face = v?.thumb ? `<img src="${esc(v.thumb)}" alt="" decoding="async">`
      : `<span class="pass-stamp">${icon(v || wait ? ref.ic : v === false ? 'refresh' : 'lock')}</span>`;
    const title = v ? v.title : wait ? '불러오는 중…' : v === false ? '다시 불러오기' : '원본을 볼 수 없어요';
    const detail = v?.detail;
    return `<span class="pass-card ${mode}">${face}<span class="pass-lines"><small>${esc(data.label)}</small><b>${esc(title)}</b>${detail ? `<span>${esc(detail)}</span>` : ''}</span>${mode === 'bubble' ? icon('chev', 'sm') : ''}</span>`;
  }
  async function begin(key) {
    const ref = parse(key), me = myUid(), top = overlays.at(-1), trip = S.trip;
    if (!ref || !me) return;
    const v = await preview(ref);
    if (me !== myUid() || overlays.at(-1) !== top || trip !== S.trip) return;
    if (!v) { toast(issue(v), { type: 'error' }); return; }
    window.TripChat?.share(v);
  }
  // 초대 링크를 보내는 명시적인 동작만 가입용 주소를 쓴다. 앱 내부 주소를 그대로 보내지 않는다.
  function invite(label, name, url, valid, guard) {
    const q = new URL(url).searchParams;
    // 초대 코드만으로도 열 수 있다. 긴 꾸밈 문구가 메시지 한도를 넘지 않게 한다.
    for (const k of ['cn', 't', 'by']) if (q.toString().length > 640) q.delete(k);
    window.TripChat?.share({ label, title: name, ic: 'user-plus', url: app + '?' + q.toString(), valid, guard });
  }
  async function external(item, note) {
    const url = item.url;
    if (typeof navigator.share !== 'function') { await copyPlain([note, url].filter(Boolean).join('\n'), '공유할 내용을 복사했어요.'); return; }
    try {
      await navigator.share({ title: APP_NAME, text: note || `${APP_NAME}에서 ${item.label} 보기`, url });
    } catch (e) {
      if (e?.name !== 'AbortError') toast('공유 창을 열 수 없어요. 링크를 복사해 주세요.', { type: 'error' });
    }
  }

  // 모임을 바꾸기 전에 다른 창에서 작성하던 내용을 버리지 않는다.
  function jumpTab(item) {
    const g = groupById(item.gid);
    if (item.journal && g) {
      if (DailyJournal.isShelf(item.journal) && hasMod(g, item.journal)) return item.journal;
      if (isDaily(g)) return 'home';
    }
    return item.tab ? TAB_MOD[item.tab] : 'plan';
  }
  function canJump(item) {
    const g = groupById(item.gid), tab = jumpTab(item);
    return g && (tab === 'home' || hasMod(g, tab)) && !overlays.some(o => o.el.querySelector('[data-form="edit"],[data-compose],textarea:not(.ch-form textarea)'));
  }
  async function jump(item) {
    const { gid, id, tab: sheet, kind } = item, tab = jumpTab(item);
    if (!canJump(item)) return;
    closeDown();
    GO = null;
    if (kind === 'feed') FEED_MODE = 'posts';
    if (kind === 'share') SHARE_FILTER = '';
    if (tab === 'book') S.seg = sheet;
    openGroup(gid, { tab });
    const me = myUid(), here = () => me === myUid() && !S.hub && S.trip === gid && S.tab === tab && !overlays.length;
    for (let i = 0; i < 80 && here() && !(FB.rowsTrip === gid && FB.meta.rows && !FB.meta.rows.fromCache); i++) await sleep(100);
    if (!here()) return;
    if (kind === 'plans') { planStart(); return; }
    const row = sheet && rowsOf(sheet).find(r => r.id === id);
    if (sheet && !row) { toast('항목을 찾지 못했어요.'); return; }
    if (kind === 'notice') { openNotice(id); return; }
    if (kind === 'poll') { openPoll(id); return; }
    if (kind === 'todo' || tab === 'book') { openForm(sheet, id); return; }
    if (kind === 'feed' && item.journal) { openComments(id, true); return; }
    if (kind === 'feed' && !document.getElementById('post-' + id)) setFeedFilter([]);
    if (kind === 'plan' && isHeld(row) && !heldOpen()) $('#view [data-action="held-toggle"]')?.click();
    requestAnimationFrame(() => {
      if (!here()) return;
      const el = kind === 'feed' ? document.getElementById('post-' + id)
        : kind === 'day' ? document.getElementById('day-' + id)
        : kind === 'share' ? $(`#view [data-key="sh-${id}"]`) : $(`#view .tl-w[data-pid="${id}"]`);
      if (!el) { toast('항목을 찾지 못했어요.'); return; }
      el.scrollIntoView({ block: el.offsetHeight > innerHeight / 2 ? 'start' : 'center' });
      el.setAttribute('tabindex', '-1'); el.focus({ preventScroll: true });
      el.classList.add('pass-hit'); setTimeout(() => el.classList.remove('pass-hit'), 2000);
    });
  }
  // 대화에서 연 원본은 읽기 창으로 띄워 닫는 즉시 대화로 돌아간다. 링크로 방문하면 해당 모임의 그 자리로 간다.
  async function view(ref, direct = false) {
    const me = myUid(), top = overlays.at(-1);
    const v = await read(ref);
    if (!me || me !== myUid() || overlays.at(-1) !== top) return;
    if (!v) { toast(issue(v), { type: 'error' }); return; }
    const { item } = v, { kind, gid, label, id, tab } = item;
    const r = isJoined(gid) ? v.row : { ...v.row, 사진주소: '', 순서사진: '' }; // 들지 않은 모임의 글에 적힌 바깥 사진은 부르지 않는다(그룹 피드와 같음)
    // 하루·전체 일정은 일정표 자체가 원본이다.
    if ((direct || !tab) && canJump(item)) { jump(item); return; }
    const post = kind === 'feed', ph = post ? photosOf(r) : [];
    const thumb = ph.length ? `<button type="button" data-photo class="pass-photo" aria-label="사진 ${ph.length}장 크게 보기">${item.thumb ? `<img src="${esc(item.thumb)}" alt="">` : icon('image')}<span>${icon('image', 'sm')}사진 ${ph.length}장</span></button>` : '';
    const title = post ? item.journal ? r.제목 : r.작성자 : r[TITLE_KEY[tab]] || item.title;
    const detail = kind === 'notice' ? '' : item.detail;
    const url = post && r.보관 ? safeLink(r.링크) : '', main = post ? DailyJournal.cooking(r) : '';
    const extra = post || kind === 'notice' ? r.본문 : kind === 'share' ? [r.주소, safeLink(r.링크), r.메모].filter(Boolean).join('\n') : tab ? r.메모 : '';
    const go = canJump(item) ? `<button class="btn primary" data-jump>${item.journal ? '기록 열기' : kind === 'feed' ? '피드에서 보기' : kind === 'poll' ? '투표 열기' : !tab || kind === 'plan' ? '일정에서 보기' : '모임에서 보기'}${icon('chev','sm')}</button>` : '';
    const titleLabel = `공유한 ${label}`;
    const ov = openOverlay(sheetShell(titleLabel, `<article class="pass-original${item.journal ? ' jr-pass' : ''}">
      ${thumb || (post ? DailyJournal.hero(r) : '')}<h4>${esc(title || label)}</h4>${detail ? `<p>${esc(detail)}</p>` : ''}${url ? linkBtn(url) : ''}
      ${main}${main && extra ? `<h4>${item.journal === 'movie' ? '감상' : '메모'}</h4>` : ''}${extra ? `<div>${linkify(String(extra))}</div>` : ''}${post && r.보관 ? DailyJournal.also(r) : ''}</article>`,
      `<button type="button" class="btn ghost" data-action="share-item" data-pass="${item.key}">${icon('send', 'sm')}공유</button>${go}`),
    { label: titleLabel, cls: 'pass-view-ov' });
    ov.querySelector('[data-jump]')?.addEventListener('click', () => jump(item));
    if (ph.length) ov.querySelector('[data-photo]').addEventListener('click', () => {
      const safe = ph.filter(p => /^[\w-]{1,160}$/.test(p.id)).map(p => ({ ...p, id: isJoined(gid) ? p.id : gid + '/' + p.id,
        t: /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p.t) ? p.t : '' }));
      if (safe.length) openLightbox('', 0, { gid, post: { ...r, 사진정보: JSON.stringify(safe) } });
    });
  }

  const storage = STORE + ':sharedItem';
  let pending = null;
  function cleanAddress() {
    const q = new URLSearchParams(location.search);
    if (!q.has('item')) return;
    q.delete('item');
    try { history.replaceState(history.state, '', location.pathname + qs(q) + location.hash); } catch { /* 현재 화면에서만 처리 */ }
  }
  function capture() {
    if (MODE !== 'live') return;
    const q = new URLSearchParams(location.search);
    if (q.has('item')) {
      pending = parse(q.get('item'));
      // 앱 안 브라우저의 '다른 브라우저로 열기'가 현재 주소를 그대로 넘길 수 있게 로그인까지 남긴다.
      if (!pending) cleanAddress();
      try {
        if (pending) sessionStorage.setItem(storage, pending.key); else sessionStorage.removeItem(storage);
      } catch { /* 이 창에서는 그대로 연다 */ }
    } else {
      try { pending = parse(sessionStorage.getItem(storage)); } catch { /* 저장소 없음 */ }
    }
    if (pending && ['inapp', 'login'].includes(gateState())) renderGate();
    resume();
  }
  function resume() {
    if (!pending || !FB.user || !FB.tripsLoaded || FB.meta.trips?.fromCache || gateState() || FB.wiping) return;
    const ref = pending;
    pending = null;
    cleanAddress();
    try { sessionStorage.removeItem(storage); } catch { /* 이 창에서만 비움 */ }
    view(ref, true);
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-action="share-item"]');
    if (b && !b.closest('[inert]')) begin(b.dataset.pass);
  });
  window.TripShare = { fromText, preview, card, view, external, resume, begin, invite, pendingItem: () => pending };
  capture();
})();
