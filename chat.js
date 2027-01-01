/* 대화: 모임 · 그룹 · 친구 1:1 · 초대방 (로그인 모드만).
 * 글은 Firestore 에 바로 쓰고 읽음. 방 색인 users/{나}/rooms 의 at · by 는 서버가, 읽은 때 read 만 내가 씀.
 * 리스너는 둘: 내 방 색인(로그인해 있는 동안) · 지금 연 방의 끝 40개.
 * 사진 글은 [글 + chatPics/{글 id}] 한 묶음: 글에는 작은 그림, 원본은 크게 볼 때 하나씩만 읽음.
 * 쓰다 만 글 · 보내는 글 · 고른 사진은 메모리에만. 본 글은 Firestore 의 기기 사본에도 남고 로그아웃에서 지움. 로그아웃 · 계정 바뀜 · 탈퇴(fbStop)에서 drop() 이 비움. AI 에는 보내지 않음.
 * 방 열쇠: g_<모임> · c_<그룹> · d_<상대 uid> · r_<초대방> */
(() => {
  'use strict';
  const PAGE = 40, MAX = 1000, LEFT_FROM = 900, GAP = 5 * 60000, READ_EVERY = 3000, KEEP_DAYS = 180, REPORT_DAYS = 365, COUNT_MAX = 100,
    PIC_SIDE = 1600, PIC_MAX = 700000, THUMB_MAX = 16000, PICK_MAX = 10, FULL_KEEP = 12; // 글자 수는 규칙(firestore.rules 의 chatPicBorn · thumbOk)과 같게
  const midRe = /^(\d{10})_([^/]{1,128})$/, keyRe = /^[gcdr]_[^/]{1,300}$/, ROOM_MAX = 50;
  const coarse = () => matchMedia('(pointer: coarse)').matches;
  let gen = 0, on = false, me = '';
  let idx = new Map(), idxReady = false, idxServer = false, idxErr = '', idxOff = null, idxTimer = 0, idxRetry = 0; // 방 열쇠 → { at, by, read, readTs, was }
  let skew = null;               // 서버 시각 - 기기 시각 (모르면 null)
  let agreed = null;             // 대화 규칙에 동의했는지 (null = 아직 모름)
  let room = null, listWin = null, pruneTimer = 0, badgeKey = '';
  const counts = new Map();      // 방 열쇠 → { sig, n, again } 안 읽은 수 (색인이 바뀔 때까지. again 은 다시 셀 때)
  const drafts = new Map();      // 방 열쇠 → { text, re, pics }
  const opened = new Set();      // 메시지가 없어도 전환 목록에서 바로 돌아갈 수 있는 방
  const boxes = new Map();       // 방 열쇠 → { items, busy } 보내는 글
  const lastSec = new Map();     // 방 열쇠 → 마지막으로 쓴 초
  const domKey = new Map();      // 글 id → 보내는 동안 쓰던 화면 열쇠 (보낸 뒤에도 같은 줄)
  const full = new Map();        // 글의 경로 → 사진 원본(data URL). 최근에 본 것 몇 장만
  const panels = new Map();      // 초대장 · 참여자 · 초대할 사람 고르기
  let seq = 0;

  /* ── 방 ── */
  const idOf = k => k.slice(2);
  const pairOf = uid => [me, uid].sort().join('~');
  const pathOf = k => (k[0] === 'g' ? [GROUPS, idOf(k)] : k[0] === 'c' ? [CIRCLES, idOf(k)] : k[0] === 'r' ? ['chatRooms', idOf(k)] : ['dms', pairOf(idOf(k))]);
  const chatCol = k => FB.F.collection(FB.db, ...pathOf(k), 'chat');
  const msgRef = (k, mid) => FB.F.doc(FB.db, ...pathOf(k), 'chat', mid);
  const roomRef = k => FB.F.doc(FB.db, 'users', me, 'rooms', k);
  const picRef = (k, mid) => FB.F.doc(FB.db, ...pathOf(k), 'chatPics', mid);
  const reportRoom = k => (k[0] === 'd' ? `d_${pairOf(idOf(k))}` : k);
  const blocked = uid => (CR.blocks || []).includes(uid);
  const invited = k => !!(k[0] === 'r' && idx.get(k)?.invite && CR.blocks && !blocked(idx.get(k).invite));
  const hostOf = k => idx.get(k)?.members?.[0] === me;
  /** 지금 내가 볼 수 있는 방인지 (1:1 은 끊은 뒤에도 지난 글을 봄. 차단한 사람과의 방은 감춤) */
  function known(k) {
    if (!keyRe.test(k || '')) return false;
    if (k[0] === 'g') return !!groupById(idOf(k)) && !FB.deleting.has(idOf(k));
    if (k[0] === 'c') return !!circleById(idOf(k));
    if (k[0] === 'r') return !!idx.get(k)?.members?.includes(me);
    return uidRe.test(idOf(k)) && idOf(k) !== me && !blocked(idOf(k));
  }
  function who(k, uid) {
    if (uid === me) return { name: getMe() || '나', photo: myPhoto(), st: 'ok' };
    if (k[0] === 'g') { const p = ((groupById(idOf(k)) || {}).people || {})[uid]; if (p && p.name) return { name: p.name, photo: p.photo, st: 'ok' }; }
    const f = (FR.friends || []).find(x => x.uid === uid);
    if (f) return { name: f.name, photo: f.photo, st: 'ok' };
    const p = personState(uid);
    return { name: p.name, photo: p.photo, st: p.st, wait: p.st === 'wait' };
  }
  function info(k) {
    if (k[0] === 'g') { const g = groupById(idOf(k)); return { name: g.이름 || gWord(g), kind: KINDS[kindOf(g)].label, size: g.memberUids?.length, face: `<span class="ch-art">${groupArt(g, true)}</span>` }; }
    if (k[0] === 'c') { const c = circleById(idOf(k)); return { name: c.name, kind: '그룹', size: c.memberUids?.length, face: `<span class="ch-art ch-circle">${icon('chat-pair')}</span>` }; }
    if (k[0] === 'r') {
      const x = idx.get(k);
      return { name: x.name, kind: `초대방 ${x.members.length}명`, face: `<span class="ch-art ch-private">${icon('chat-members')}</span>` };
    }
    const p = who(k, idOf(k));
    return { name: p.name, kind: '친구', face: faceHTML(p.wait ? '?' : p.name, p.photo) };
  }
  // 대화에 참여할 수 있는 계정만 센다. 정산을 위해 이름만 적은 사람은 제외한다.
  const roomKind = t => esc(t.kind) + (t.size ? `<span class="ch-size">${t.size}명</span>` : '');
  /** 쓸 수 없는 까닭 (쓸 수 있으면 '') */
  const stopOf = k => (k[0] === 'g' && isViewer(groupById(idOf(k))) ? '보기 전용은 읽기만 할 수 있어요' : k[0] === 'd' && FR.friends && !isFriend(idOf(k)) ? '친구가 아니라서 보낼 수 없어요' : '');
  /** 남의 글도 지울 수 있는지: 모임의 주인 · 관리자, 그룹의 운영진 */
  const runs = k => (k[0] === 'g' ? canManage(groupById(idOf(k))) : k[0] === 'c' ? isCircleRun(circleById(idOf(k))) : false);
  /** 지금 보는 화면의 방 (내 모임이면 '') */
  function here() {
    const g = curTrip();
    return g ? `g_${g.id}` : S.circle && circleById(S.circle) ? `c_${S.circle}` : '';
  }
  /** 이름을 아직 모르는 사람만 읽음 (못 읽은 사람을 그릴 때마다 되묻지 않게) */
  const need = uids => loadPeople(uids.filter(u => u !== me && personState(u).st === 'wait'));
  async function until(test, ms) {
    const g = gen, end = Date.now() + ms;
    while (g === gen && !test() && Date.now() < end) await sleep(80);
    return g === gen && !!test();
  }

  /* ── 켜고 끄기 ── */
  function start() {
    if (MODE !== 'live' || !FB.user || !FB.F || FB.wiping) return;
    if (on && me === myUid()) return;
    if (on) drop();
    me = myUid(); on = true; gen++;
    $('#chat-btn').hidden = false;
    liveViews.add(sync);
    hearIndex();
  }
  function drop() {
    gen++; on = false;
    if (idxOff) idxOff();
    idxOff = null; clearTimeout(idxTimer); clearTimeout(pruneTimer); pruneTimer = 0;
    const wins = [room?.ov, listWin?.ov, listWin?.prev?.ov, ...panels.keys()].filter(Boolean).map(el => overlays.findIndex(o => o.el === el)).filter(i => i >= 0);
    if (wins.length) closeDown(Math.min(...wins));
    for (const x of [room, ...drafts.values()]) if (x) x.pics.length = 0; // 줄이던 사진도 버림
    if (room) leave(room);
    room = listWin = null;
    idx = new Map(); idxReady = idxServer = false; idxErr = ''; idxRetry = 0;
    for (const m of [counts, drafts, opened, boxes, lastSec, domKey, full]) m.clear();
    skew = agreed = null; me = '';
    delLS('chatrep');
    liveViews.delete(sync);
    badgeKey = '';
    $('#chat-btn').hidden = true; $('#chat-badge').hidden = true;
  }

  /* ── 방 색인 ── */
  const ms = v => (v && typeof v.toMillis === 'function' ? v.toMillis() : 0);
  const fresh = x => !!(x && x.at && x.by !== me && x.at > x.read);
  function hearIndex() {
    const g = gen, { F, db } = FB;
    idxOff = F.onSnapshot(F.collection(db, 'users', me, 'rooms'), { includeMetadataChanges: true }, snap => {
      if (g !== gen) return;
      idxRetry = 0; idxErr = '';
      const next = new Map(), came = [], invites = [], had = idxServer;
      for (const d of snap.docs) {
        const v = d.data({ serverTimestamps: 'estimate' }), old = idx.get(d.id);
        const x = { at: ms(v.at), by: String(v.by || ''), read: ms(v.read), readTs: v.read || null, was: old ? old.was : false };
        if (d.id.startsWith('r_')) {
          Object.assign(x, { name: v.name, born: ms(v.born), members: v.members, waiting: v.waiting || [], invite: v.invite });
          x.meta = JSON.stringify([x.name, x.born, x.members, x.waiting, x.invite]);
          if (x.invite && !old?.invite) invites.push(d.id);
        }
        if (!old || old.at !== x.at) { x.was = !!old && unread(d.id); if (x.at > (old ? old.at : 0) && fresh(x)) came.push(d.id); }
        next.set(d.id, x);
      }
      const same = idxReady && next.size === idx.size && [...next].every(([k, x]) => { const o = idx.get(k); return o && o.at === x.at && o.by === x.by && o.read === x.read && o.meta === x.meta; });
      idx = next;
      if (!snap.metadata.fromCache) idxServer = true;
      if (idxServer || snap.docs.length || !navigator.onLine) idxReady = true;
      else setTimeout(() => { if (g === gen && !idxReady) { idxReady = true; sync(); } }, 6000); // 빈 사본은 서버의 답을 기다림
      if (had) news(came);
      if (had && !document.hidden && invites.some(invited) && !listVisible()) {
        toast('대화방 초대가 왔어요.', { key: 'chat-invite', symbol: 'invite', action: { label: '보기', fn: () => { if (g === gen) openList(); } } });
      }
      if (!same) sync();
      else drawBadge();
      prune();
    }, () => {
      if (g !== gen) return;
      idxOff = null; idxErr = '대화를 불러오지 못했어요.'; drawList();
      idxTimer = setTimeout(() => { if (g === gen) hearIndex(); }, Math.min(2000 * 2 ** idxRetry++, 30000));
    });
  }
  /** 안 읽은 방인지. 센 수가 0 이면(지워진 글) 아님. 마지막 글이 차단한 사람 것이면 그 앞이 안 읽음이었을 때만 */
  function unread(k) {
    const x = idx.get(k);
    if (!fresh(x) || !known(k) || viewing() === k) return false; // 보고 있는 방은 곧 읽음으로 씀
    if (blocked(x.by) && !x.was) return false;
    const c = counts.get(k);
    return !(c && c.sig === sigOf(x) && c.n === 0);
  }
  const sigOf = x => `${x.at}|${x.read}`;
  const toCount = ([k, x]) => { const c = counts.get(k); return fresh(x) && unread(k) && !(c && c.sig === sigOf(x) && Date.now() < c.again); };
  /** 안 읽은 수: 목록을 보고 있을 때 안 읽은 방마다 한 번. 못 센 방은 30초 뒤에. 셀 것이 없으면 아무것도 그리지 않음 */
  async function loadCounts() {
    const g = gen, w = listWin, { F } = FB;
    if (!listVisible() || !navigator.onLine) return;
    const later = () => { const t = Math.min(...[...counts.values()].map(c => c.again).filter(t => t > Date.now())); if (t < Infinity) { clearTimeout(w.t); w.t = setTimeout(loadCounts, t - Date.now() + 100); } };
    const todo = [...idx].filter(toCount); if (!todo.length) { later(); return; }
    await Promise.all(todo.map(async ([k, x]) => {
      const sig = sigOf(x), old = counts.get(k), n0 = old && old.sig === sig ? old.n : null, mine = { sig, n: n0, again: Infinity };
      counts.set(k, mine);
      try {
        const s = await F.getCountFromServer(F.query(chatCol(k), ...(x.read ? [F.where('at', '>', x.readTs)] : []), F.limit(COUNT_MAX)));
        mine.n = s.data().count;
      } catch (e) { mine.again = Date.now() + 30000; }
    }));
    if (g !== gen) return;
    drawBadge();
    if (listWin !== w || !listVisible()) return;
    paintList(); later();
  }
  /** 초대장은 안 읽은 메시지와 구별해서 읽어 준다. */
  const newsLabel = (label, unreadN, invites) => label + (unreadN ? `, 안 읽은 대화 ${unreadN}개` : '') + (invites ? `, 받은 초대 ${invites}개` : '');
  function drawBadge() {
    const keys = on ? [...idx.keys()] : [], messages = keys.filter(unread), invites = keys.filter(invited).length, n = messages.length + invites;
    if (on && room) {
      const other = messages.length - Number(messages.includes(room.key)), label = newsLabel('대화 목록', other, invites);
      if (room.back !== label) {
        room.back = label;
        const back = room.ov.querySelector('.ch-back');
        back.setAttribute('aria-label', label);
        back.querySelector('.ch-dot').hidden = !other && !invites;
      }
    }
    const label = newsLabel('대화', messages.length, invites);
    if (badgeKey === label) return;
    badgeKey = label;
    const b = $('#chat-badge');
    b.hidden = !n; b.textContent = n > 9 ? '9+' : String(n);
    $('#chat-btn').setAttribute('aria-label', label);
  }
  /** 보고 있지 않은 방에 온 새 글: 알림 한 줄 */
  async function news(keys) {
    const g = gen, al = window.TripAlerts;
    const top = overlays.length ? overlays[overlays.length - 1].el : null;
    if (document.hidden || (listWin && listWin.ov === top)) return;
    const k = keys.filter(x => unread(x) && !blocked(idx.get(x).by) && !(x[0] === 'g' && isArchived(groupById(idOf(x)))) && !(room && room.key === x) && !(al && al.muted && al.muted(x)) && !(al && al.enabled && !al.enabled('chat', x[0] === 'g' ? idOf(x) : undefined)))
      .sort((a, b) => idx.get(b).at - idx.get(a).at)[0];
    if (!k) return;
    if (k[0] === 'd' && who(k, idOf(k)).wait) await need([idOf(k)]);
    if (g !== gen || !known(k) || (room && room.key === k)) return;
    const name = info(k).name;
    toast(k[0] === 'd' ? `${name}님의 새 메시지` : `${name}에 새 메시지`, { ms: 5000, key: 'chat', symbol: 'comment', action: { label: '보기', fn: () => { if (!openKey(k)) openList(); } } });
  }
  /** 더는 들지 않은 모임 · 그룹의 색인을 조용히 지움. 두 목록을 서버가 확인한 뒤에만 */
  function gonerKeys() {
    if (!idxServer || !navigator.onLine || FB.wiping) return [];
    const m = FB.meta.trips, gs = FB.tripsLoaded && !!m && !m.fromCache && !m.hasPendingWrites, cs = CR.loaded && CR.fresh;
    return [...idx.keys()].filter(k => {
      const id = idOf(k);
      if (k[0] === 'g') return gs && !FB.tripDocs.some(d => d.id === id) && !FB.deleting.has(id) && !FB.making.has(id) && !FB.fresh.has(id);
      return k[0] === 'c' && cs && !circleById(id) && !CR.leaving.has(id);
    });
  }
  function prune() {
    if (pruneTimer || !gonerKeys().length) return;
    const g = gen, first = gonerKeys();
    pruneTimer = setTimeout(() => {
      pruneTimer = 0;
      if (g !== gen) return;
      gonerKeys().filter(k => first.includes(k)).forEach(k => FB.F.deleteDoc(roomRef(k)).catch(() => { }));
    }, 5000);
  }

  /** 모임 · 그룹 · 친구 · 차단이 바뀔 때마다 (liveViews) */
  function sync() {
    if (!on) return;
    drawBadge(); drawList(); prune();
    panels.forEach(update => update());
    for (const k of [...drafts.keys(), ...boxes.keys(), ...opened]) if (!known(k) && FB.tripsLoaded && CR.loaded) { drafts.delete(k); boxes.delete(k); opened.delete(k); }
    const r = room; if (!r) return;
    if (!known(r.key)) { shut(r); return; } // 방에서 빠졌거나 차단함: 조용히 닫음
    const s = sigRoom(r);
    if (s !== r.sig) { r.sig = s; drawHead(r); drawFoot(r); draw(r); }
    readSoon(r);
  }
  const sigRoom = r => JSON.stringify([info(r.key), idx.get(r.key)?.meta, stopOf(r.key), runs(r.key), CR.blocks, [...new Set([...r.msgs.values()].map(m => m.uid))].map(u => { const p = who(r.key, u); return [p.name, p.photo]; })]);
  function shut(r) {
    r.pics.length = 0;
    const i = overlays.findIndex(o => o.el === r.ov);
    if (i >= 0) closeDown(i);
    if (room === r) leave(r);
    drafts.delete(r.key); boxes.delete(r.key);
  }

  /* ── 대화 목록 ── */
  const whenText = t => { const d = ymd(new Date(t)); return d === ymd(new Date()) ? timeText(t) : agoMs(t); };
  const timeText = t => new Date(t).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  const listVisible = () => !!listWin && (!room || listWin.over === room);
  const searchText = s => s.toLowerCase().replace(/\s/g, '');
  const searchBox = label => `<label class="ch-search">${icon('search')}<input type="search" name="chatSearch" autocomplete="off" aria-label="${label}" placeholder="${label}"></label>`;
  // 검색 결과가 줄어도 손가락 밑에서 필터와 검색칸이 움직이지 않도록 처음 높이를 유지한다.
  function refineList(ov, update) {
    if (!ov.style.getPropertyValue('--ch-list-h') && !ov.classList.contains('ch-kb'))
      ov.style.setProperty('--ch-list-h', `${ov.querySelector('.sheet').offsetHeight}px`);
    update();
    ov.querySelector('.sheet-b').scrollTop = 0;
  }
  function listHTML() {
    const off = '<p class="cm-empty" role="status">인터넷에 연결되면 대화를 볼 수 있어요</p>';
    if (!idxReady) return !navigator.onLine ? off : idxErr ? `<p class="cm-empty" role="status">${idxErr}</p>` : '<div class="wait-box sm" role="status"><span class="spin"></span>대화를 불러오는 중…</div>';
    const q = searchText(listWin.search.value), current = listWin.over?.key, keys = new Set([...idx.keys(), ...drafts.keys()]);
    if (current) for (const k of opened) keys.add(k);
    const recent = k => idx.get(k)?.at || idx.get(k)?.born || 0;
    const rows = [...keys].filter(k => known(k) && (recent(k) || (current && opened.has(k)) || drafts.has(k))
      && (listWin.filter === 'unread' ? unread(k) : listWin.filter === 'draft' ? drafts.has(k) : true)
      && (!q || searchText(info(k).name).includes(q)))
      .sort((a, b) => Number(b === current) - Number(a === current) || recent(b) - recent(a));
    const pending = listWin.filter === 'all' ? [...keys].filter(k => invited(k) && searchText(idx.get(k).name).includes(q)).sort((a, b) => recent(b) - recent(a)) : [];
    if (!rows.length && !pending.length) {
      if (!idxServer && !q && listWin.filter === 'all') return off;
      const blank = { all: '아직 대화가 없어요', unread: '안 읽은 대화가 없어요', draft: '쓰던 글이 없어요' };
      return `<div class="ch-blank" role="status">${icon('chat-pair')}${q ? '이름이 맞는 대화방이 없어요.' : blank[listWin.filter]}</div>`;
    }
    const invites = pending.length ? `<p class="fr-lbl" data-key="invites">받은 초대 ${pending.length}</p>` + pending.map(k => {
      const x = idx.get(k), p = who(k, x.invite);
      return `<button class="pick-row ch-invite" data-invite="${esc(k)}" data-key="inv-${esc(k)}">${personFace(p)}<span class="t"><span class="nm">${esc(x.name)}</span><small>${p.wait ? '초대한 사람 확인 중' : esc(p.name) + '님의 초대'}</small></span><span class="ch-inspect">초대 보기 ${icon('chev', 'sm')}</span></button>`;
    }).join('') : '';
    return invites + (rows.length && pending.length ? '<p class="fr-lbl" data-key="joined">참여 중인 대화</p>' : '') + rows.map(k => {
      const t = info(k), x = idx.get(k), un = unread(k), c = counts.get(k), n = un && c && c.sig === sigOf(x) ? c.n : null;
      const mute = window.TripAlerts?.muted?.(k);
      const badge = !un ? '' : n ? `<span class="count-dot">${n > 99 ? '99+' : n}</span><span class="sr">개 안 읽음</span>` : '<span class="ch-dot"></span><span class="sr">안 읽음</span>';
      const side = k === current ? '<b class="ch-now">현재 방</b>' : recent(k) ? `<time>${esc(whenText(recent(k)))}</time>` : '';
      return `<button class="pick-row ch-room${un ? ' unread' : ''}" data-room="${esc(k)}" data-key="${esc(k)}"${k === current ? ' aria-current="true"' : ''}>${t.face}<span class="t"><span class="nm">${esc(t.name)}</span><small>${roomKind(t)}${drafts.has(k) ? `<b class="ch-draft">${icon('edit')}쓰던 글</b>` : ''}${mute ? `<span class="ch-mute" title="알림 꺼짐">${icon('moon')}<span class="sr">알림 꺼짐</span></span>` : ''}</small></span><span class="ch-side">${side}<span class="ch-un">${badge}</span></span></button>`;
    }).join('');
  }
  function paintList() { const h = listHTML(); if (listWin.html !== h) { listWin.html = h; morphInner(listWin.box, h); } }
  function drawList() {
    if (!listVisible() || !listWin.box.isConnected) return;
    paintList();
    if (idxReady) need([...idx.keys()].map(k => invited(k) ? idx.get(k).invite : k[0] === 'd' && known(k) ? idOf(k) : '').filter(u => u && !isFriend(u)));
    clearTimeout(listWin.t);
    listWin.t = setTimeout(loadCounts, 60);
  }
  // 방 제목으로 열면 현재 방을 그대로 두고 겹쳐 연다. 취소하면 스크롤과 작성 위치도 그대로다.
  function openList() {
    if (!on || listVisible()) return;
    $('#toasts [data-key="chat-invite"]')?.remove();
    const title = room ? '대화방 전환' : '대화';
    const filters = [['all', '전체'], ['unread', '안 읽음'], ['draft', '쓰던 글']];
    const ov = openOverlay(sheetShell(title, `<div class="ch-tools">${searchBox('대화방 이름 검색')}
      <div class="ch-filters" role="group" aria-label="대화 필터">${filters.map(([k, label]) => `<button type="button" data-filter="${k}" aria-pressed="${k === 'all'}">${label}</button>`).join('')}</div></div><div data-chat-list></div>`,
      '<button class="btn ghost" data-new>대화 상대 찾기</button><button class="btn primary" data-create>새 대화방</button>'),
    { label: title, cls: room ? 'chat-switch-ov' : 'chat-list-ov', onClose: () => { w.unfit(); clearTimeout(w.t); if (listWin === w) listWin = w.prev; } });
    const w = { prev: listWin, over: room, ov, box: ov.querySelector('[data-chat-list]'), search: ov.querySelector('input'), filter: 'all', t: 0, html: null };
    listWin = w;
    w.unfit = fitPicker(ov);
    counts.forEach(c => { if (c.again === Infinity) c.again = 0; }); // 그새 지워진 글이 있을 수 있어서 열 때마다 한 번 다시 셈
    drawList();
    loadFriends({ maxAge: 60000 }).then(sync); loadBlocks();
    const refine = () => { if (listWin === w) refineList(ov, paintList); };
    w.search.addEventListener('input', refine);
    ov.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.filter) {
        w.filter = b.dataset.filter;
        for (const tab of ov.querySelectorAll('[data-filter]')) tab.setAttribute('aria-pressed', String(tab === b));
        refine();
      }
      if (b.dataset.room) openRoom(b.dataset.room);
      if (b.dataset.invite) showInvite(b.dataset.invite);
      if (b.hasAttribute('data-new')) openPick();
      if (b.hasAttribute('data-create')) pickMembers();
    });
  }
  /** 새 대화: 모임 · 그룹 · 친구 고르기 */
  function openPick() {
    const ov = openOverlay(sheetShell('대화 상대 찾기', `<div class="ch-tools">${searchBox('모임, 그룹, 친구 이름 검색')}</div><div data-chat-pick></div>`),
      { label: '대화 상대 찾기', cls: 'chat-pick-ov', onClose: () => { unfit(); liveViews.delete(update); } });
    const unfit = fitPicker(ov), box = ov.querySelector('[data-chat-pick]'), search = ov.querySelector('input');
    const update = () => {
      if (!box.isConnected) return;
      const q = searchText(search.value), m = hubModel();
      const line = k => {
        const t = info(k);
        if (q && !searchText(t.name).includes(q)) return '';
        return `<button class="pick-row ch-room" data-room="${esc(k)}" data-key="${esc(k)}">${t.face}<span class="t"><span class="nm">${esc(t.name)}</span></span>${icon('chev', 'chev')}</button>`;
      };
      const sec = (h, keys) => {
        const rows = keys.map(line).join('');
        return rows ? `<p class="fr-lbl" data-key="l-${h}">${h}</p>${rows}` : '';
      };
      const gs = m.list.concat(m.archive).map(g => `g_${g.id}`).filter(known), cs = CR.list.map(c => `c_${c.id}`), fs = (FR.friends || []).map(f => `d_${f.uid}`).filter(known);
      const empty = q ? '이름이 맞는 대화 상대가 없어요.' : '모임을 만들거나 친구를 추가하면 대화할 수 있어요.';
      morphInner(box, sec('모임', gs) + sec('그룹', cs) + sec('친구', fs) || (FR.friends ? `<p class="cm-empty" role="status">${empty}</p>` : '<div class="wait-box sm" role="status"><span class="spin"></span>불러오는 중…</div>'));
    };
    search.addEventListener('input', () => refineList(ov, update));
    update(); liveViews.add(update);
    loadFriends({ maxAge: 30000 }).then(update);
    ov.addEventListener('click', e => { const b = e.target.closest('[data-room]'); if (!b) return; const k = b.dataset.room; closeOverlay(); openRoom(k); });
  }

  /* ── 피드·일정 공유 ── */
  // 참여한 방만. 처음 대화하는 친구나 아직 글이 없는 모임도 바로 선택할 수 있다.
  function destinations(gid) {
    const active = gid ? 'g_' + gid : here();
    const keys = new Set([active, here(), ...idx.keys(), ...opened,
      ...(FR.friends || []).map(p => 'd_' + p.uid), ...CR.list.map(c => 'c_' + c.id), ...S.data.여행.map(g => 'g_' + g.id)]);
    const when = k => idx.get(k)?.at || idx.get(k)?.born || 0;
    return [...keys].filter(k => k && known(k) && !stopOf(k) && (k[0] !== 'd' || isFriend(idOf(k))))
      .sort((a, b) => Number(b === active) - Number(a === active) || when(b) - when(a));
  }
  function share(item) {
    if (!on || !item || FB.wiping) return;
    const sharing = window.TripShare, g = gen, picked = new Set();
    const ov = panel('공유하기', `${sharing.card(item, item, 'preview')}
      <p class="pass-guard">${icon(item.guard ? 'alert' : 'lock', 'sm')}${esc(item.guard || '원본은 볼 권한이 있는 사람만 열 수 있어요.')}</p>
      <div class="pass-find">${searchBox('대화방이나 친구 검색')}</div>
      <div class="pass-targets" role="group" aria-label="받는 대화방과 친구"></div>`,
    `<div class="pass-footer">
       <div class="pass-note"><input type="text" autocomplete="off" maxlength="300" aria-label="함께 보낼 메시지" placeholder="메시지 덧붙이기 (선택)">${item.summary ? '<button type="button" data-fill>요약 넣기</button>' : ''}</div>
       <p class="pass-explain" hidden>덧붙인 내용은 받는 사람 모두가 볼 수 있어요.</p>
       <div class="pass-actions"><button type="button" data-copy>${icon('link')}링크 복사</button>
       <button type="button" data-external>${icon('share')}${typeof navigator.share === 'function' ? '다른 앱' : '메시지 복사'}</button>
       <button type="button" class="btn primary" data-send disabled>보내기</button></div>
    </div>`, 'pass-ov', `<button class="ch-start" data-make>${icon('chat-new')}새 방</button>`);
    const get = s => ov.querySelector(s), send = get('[data-send]'), search = get('[type=search]'), note = get('.pass-note input');
    const box = get('.pass-targets'), body = get('.sheet-b'), make = get('[data-make]');
    let keys = [], busy = false, loaded = false;
    function paint() {
      const q = searchText(search.value), names = [];
      const matches = keys.map(k => {
        const t = info(k), checked = picked.has(k);
        if (checked) names.push(t.name);
        if (!searchText(t.name + ' ' + t.kind).includes(q)) return '';
        const kind = k[0] === 'd' ? '친구' : k[0] === 'g' ? '모임' : k[0] === 'r' ? '초대방' : '그룹';
        return `<button type="button" class="pass-person" data-key="${esc(k)}" data-target="${esc(k)}" aria-pressed="${checked}" aria-label="${esc(t.name)}, ${kind}">
          <span class="pass-face">${t.face}<span class="pass-mark">${icon('check', 'sm')}</span></span>
          <span class="pass-name">${esc(t.name)}</span><small>${kind}</small></button>`;
      }).join('');
      const empty = !loaded || !idxReady || !CR.blocks ? '불러오는 중…' : q ? '이름이 맞는 방이나 친구가 없어요.' : '보낼 방이 없어요. 새 방을 만들어 보세요.';
      morphInner(box, matches || `<p class="cm-empty" role="status">${empty}</p>`);
      send.disabled = busy || !picked.size;
      send.textContent = busy ? '보내는 중…' : picked.size ? `${picked.size}곳에 보내기` : '보내기';
      send.setAttribute('aria-label', names.length ? `${names.join(', ')}에 보내기` : '보낼 대상을 선택하세요');
      make.disabled = busy;
    }
    function update() {
      if (!panels.has(ov) || busy) return;
      keys = CR.blocks ? destinations(item.gid) : [];
      ov.classList.toggle('pass-long', keys.length > 4);
      for (const k of picked) if (!keys.includes(k)) picked.delete(k);
      paint();
    }
    const message = () => [note.value.trim(), item.url].filter(Boolean).join('\n');
    const writing = () => {
      if (get('[data-fill]')) get('[data-fill]').hidden = !!note.value;
      get('.pass-explain').hidden = !note.value.trim();
      get('[data-external]').hidden = typeof navigator.share !== 'function' && !note.value.trim();
    };
    panels.set(ov, update); update(); writing();
    Promise.all([loadFriends({ maxAge: 30000 }), loadBlocks()]).then(() => { loaded = true; update(); });
    search.addEventListener('input', () => { paint(); body.scrollTop = ov.classList.contains('ch-kb') ? search.offsetTop : 0; });
    note.addEventListener('input', writing);
    ov.addEventListener('click', async e => {
      const b = e.target.closest('button');
      if (!b || busy || !panelTop(ov)) return;
      if (item.valid && !item.valid()) { closeOverlay(); toast('지금은 보낼 수 없는 링크예요. 다시 확인해 주세요.'); return; }
      const k = b.dataset.target;
      if (k) {
        if (picked.has(k)) picked.delete(k); else if (keys.includes(k)) picked.add(k);
        paint(); return;
      }
      if (b.hasAttribute('data-fill')) { note.value = item.summary; writing(); note.focus(); return; }
      if (b.hasAttribute('data-copy')) { copyPlain(item.url, '원본 링크를 복사했어요.'); return; }
      if (b.hasAttribute('data-external')) { sharing.external(item, note.value.trim()); return; }
      if (b === make) {
        // 새 방에만 보낸다. 고르기 창을 취소하면 메시지와 기존 선택은 그대로다.
        const text = message();
        pickMembers('', { item, note: note.value.trim(), done: (key, show) => {
          if (g !== gen) return;
          if (show && panelTop(ov)) closeOverlay();
          sendShared([key], text);
          if (show && known(key)) openRoom(key);
        } });
        return;
      }
      if (b !== send || !picked.size) return;
      if (!navigator.onLine) { roomError({}); return; }
      const list = [...picked], text = message();
      busy = true; paint();
      try {
        if (!await askRules() || !panelTop(ov) || g !== gen) return;
        const allowed = destinations(item.gid);
        if (item.valid && !item.valid()) { toast('링크가 바뀌었어요. 다시 확인해 주세요.'); return; }
        if (!list.every(k => allowed.includes(k))) { toast('대화 상대가 바뀌었어요. 다시 선택해 주세요.'); return; }
        closeOverlay();
        sendShared(list, text);
      } finally { busy = false; update(); }
    });
  }

  // 보내던 글과 같은 순서·재시도·신고·보관 규칙을 쓴다. 서버에 도착하고 나서만 완료를 알린다.
  function sendShared(list, text) {
    const g = gen, done = [];
    let left = list.length;
    for (const k of list) enqueue(k, { text, finish: ok => {
      if (g !== gen) return;
      if (ok) done.push(k);
      if (--left || !done.length) return;
      const one = done.length === 1 && known(done[0]);
      const label = one ? `${info(done[0]).name}에 보냈어요.` : `${done.length}곳에 보냈어요.`;
      toast(label, { symbol: 'check', ...(one && room?.key !== done[0] ? { action: { label: '대화 보기', fn: () => { if (g === gen) openKey(done[0]); } } } : {}) });
    } });
  }

  /* ── 사람을 골라 만드는 방 ── */
  // 메시지는 계속 Firestore로 보낸다. 명단을 바꿀 때만 인증된 함수를 호출한다.
  let roomCall;
  async function changeRoom(action, id, data = {}) {
    if (!navigator.onLine || !on || FB.wiping) throw new Error();
    const g = gen;
    if (!roomCall) {
      const sdk = await import(`${FIREBASE_SDK}/firebase-functions.js`);
      const fn = sdk.getFunctions(FB.auth.app, 'asia-northeast3');
      if (EMU) sdk.connectFunctionsEmulator(fn, '127.0.0.1', 5001);
      roomCall = sdk.httpsCallable(fn, 'chatRoom', { timeout: 25000 });
    }
    if (g !== gen || FB.wiping) throw new Error();
    await roomCall({ action, id, ...data });
  }
  function roomError(e) {
    const text = !navigator.onLine ? '인터넷에 연결된 뒤에 다시 해 주세요.'
      : e.code === 'functions/resource-exhausted' ? `대화방은 초대 중인 사람까지 ${ROOM_MAX}명만 들어갈 수 있어요.`
      : e.code === 'functions/failed-precondition' ? '초대를 진행할 수 없어요. 방과 멤버를 다시 확인해 주세요.'
      : '대화방에 연결하지 못했어요. 다시 시도해 주세요.';
    toast(text, { type: 'error' });
  }
  function panel(title, body, foot, cls, head = '') {
    const ov = openOverlay(sheetShell(title, body, foot, head), { label: title, cls, onClose: () => { unfit(); panels.delete(ov); } });
    const unfit = fitPicker(ov);
    return ov;
  }
  // 모바일 웹에서 키보드가 화면을 덮을 때도 선택 목록과 아래 버튼이 보이는 범위에 있도록 한다.
  function fitPicker(ov) {
    const vv = window.visualViewport;
    if (!vv) return () => {};
    const resize = () => {
      const kb = vv.scale <= 1.01 && innerHeight - vv.height > 120;
      ov.classList.toggle('ch-kb', kb);
      if (kb) {
        ov.style.setProperty('--ch-h', `${Math.round(vv.height)}px`);
        ov.style.setProperty('--ch-top', `${Math.round(vv.offsetTop)}px`);
      }
    };
    vv.addEventListener('resize', resize); vv.addEventListener('scroll', resize); resize();
    return () => { vv.removeEventListener('resize', resize); vv.removeEventListener('scroll', resize); };
  }
  const panelTop = ov => panels.has(ov) && isTop({ ov });
  async function enterJoined(ov, k) {
    // 함수의 응답과 색인 스냅샷은 어느 쪽이든 먼저 올 수 있다.
    const ready = await until(() => known(k), 6000);
    if (!panelTop(ov)) return;
    closeOverlay();
    if (!ready || !openRoom(k)) toast('대화 목록에 방이 나타나면 열어 주세요.');
  }
  function showInvite(k) {
    if (!invited(k)) return;
    const x = idx.get(k), ov = panel('대화방 초대',
      `<div class="tk ch-ticket"><div class="tk-main"><b>${esc(x.name)}</b><div data-host></div></div><div class="tk-stub"><span class="stamp">${icon('chat-invite')}초대</span></div></div>
       <p class="ch-note">참여하면 이 방의 이전 메시지와 사진도 볼 수 있어요.</p>`,
      '<button class="btn ghost" data-answer="decline">거절</button><button class="btn primary" data-answer="accept">참여하기</button>', 'chat-invite-ov');
    let busy = false;
    const update = () => {
      if (busy) return;
      if (!invited(k) || idx.get(k).invite !== x.invite) { if (panelTop(ov)) closeOverlay(); return; }
      const p = who(k, x.invite);
      morphInner(ov.querySelector('[data-host]'), `${personFace(p, 'sm')}<span>${p.wait ? p.name : esc(p.name) + '님이 초대했어요'}</span>`);
    };
    panels.set(ov, update); update(); need([x.invite]);
    window.TripAlerts?.clear?.(k);
    ov.addEventListener('click', async e => {
      const b = e.target.closest('[data-answer]'); if (!b || busy || !invited(k)) return;
      busy = true;
      const label = b.textContent;
      ov.querySelectorAll('[data-answer]').forEach(el => { el.disabled = true; });
      b.textContent = b.dataset.answer === 'accept' ? '참여하는 중…' : '거절하는 중…';
      try {
        await changeRoom(b.dataset.answer, idOf(k));
        if (b.dataset.answer === 'accept') await enterJoined(ov, k);
        else if (panelTop(ov)) closeOverlay();
      } catch (err) {
        if (!panelTop(ov)) return;
        busy = false; b.textContent = label;
        ov.querySelectorAll('[data-answer]').forEach(el => { el.disabled = false; });
        roomError(err); update();
      }
    });
  }
  function showMembers(k) {
    if (!known(k)) return;
    const ov = panel('대화 참여자', '<div data-members></div>',
      '<button class="btn ghost" data-close>닫기</button><button class="btn primary" data-more>초대하기</button>', 'chat-members-ov');
    const update = () => {
      if (!known(k)) return;
      const { members, waiting } = idx.get(k);
      const line = u => {
        const p = blocked(u) ? { name: '차단한 사람', st: 'hidden' } : who(k, u);
        return `<div class="pick-row" data-key="${esc(u)}">${personFace(p)}<span class="t">${esc(p.name)}${u === me ? ' (나)' : ''}</span>${u === members[0] ? `<span class="ch-role">${icon('crown', 'sm')}방장</span>` : ''}</div>`;
      };
      morphInner(ov.querySelector('[data-members]'), members.map(line).join('') + (waiting.length ? `<p class="fr-lbl">초대 중 ${waiting.length}명</p>${waiting.map(line).join('')}` : ''));
      ov.querySelector('[data-more]').hidden = !hostOf(k) || members.length + waiting.length >= ROOM_MAX;
      need([...members, ...waiting].filter(u => !blocked(u)));
    };
    panels.set(ov, update); update();
    ov.querySelector('[data-more]').addEventListener('click', () => pickMembers(k));
  }
  async function exitRoom(r) {
    const k = r.key, x = idx.get(k), host = hostOf(k);
    const message = host && x.members.length === 1 ? '마지막 참여자가 나가면 초대가 취소되고 메시지와 사진이 모두 지워져요.'
      : host ? '다음 참여자가 방장을 맡고, 수락하지 않은 초대는 취소돼요. 다시 들어오려면 초대가 필요해요.'
      : '이 방의 메시지와 사진을 더 볼 수 없어요. 다시 들어오려면 초대가 필요해요.';
    if (!await confirmDialog({ title: '대화방 나가기', message, ok: '나가기', danger: true }) || room !== r) return;
    try {
      await changeRoom('leave', idOf(k));
      if (r.g !== gen) return;
      if (room === r) shut(r);
      toast('대화방에서 나왔어요.');
    } catch (e) { if (room === r) roomError(e); }
  }

  // 같은 사람이 여러 곳에 있어도 한 번만 선택한다. via는 서버가 초대 자격을 다시 볼 때 쓰는 출처다.
  function inviteSources() {
    const m = hubModel();
    return [
      { via: 'friend', tab: 'f', name: '친구', ids: (FR.friends || []).map(f => f.uid) },
      ...CR.list.map(c => ({ via: `c_${c.id}`, tab: 'c', name: c.name, ids: c.memberUids })),
      ...m.list.concat(m.archive).filter(g => !isViewer(g) && known(`g_${g.id}`)).map(g => ({ via: `g_${g.id}`, tab: 'g', name: g.이름 || gWord(g), ids: g.memberUids || [] })),
    ];
  }
  function pickMembers(existing = '', pass = null) {
    if (!on || (existing && !hostOf(existing))) return;
    const origin = pass?.item.gid ? 'g_' + pass.item.gid : room?.key || here(), picked = new Map(), sources = inviteSources();
    const inRoom = idx.get(existing), exclude = new Set(inRoom ? inRoom.members.concat(inRoom.waiting) : [me]);
    const start = sources.find(s => s.via === origin) || sources.find(s => s.ids.some(u => !exclude.has(u) && !blocked(u))) || sources[0];
    const id = existing ? idOf(existing) : FB.F.doc(FB.F.collection(FB.db, 'chatRooms')).id;
    const defaults = { [start.tab]: start.via }, tabs = { f: '친구', c: '그룹', g: '모임' };
    let tab = start.tab, busy = false, shown = [], current = '', capacity = 0;
    const title = existing ? '대화방에 초대' : pass ? '새 방에 공유하기' : '새 대화방';
    const base = `${getMe() || '나'}님의 대화방`, names = new Set([...idx.values()].map(x => x.name));
    let autoName = base;
    for (let i = 2; names.has(autoName); i++) autoName = `${base} ${i}`;
    const nameField = existing ? '<p class="ch-note">참여하면 이전 메시지와 사진도 볼 수 있어요.</p>' :
      `<label class="field ch-name"><span class="f-label">대화방 이름 <span class="req">선택</span></span><input type="text" name="roomName" maxlength="40" autocomplete="off" placeholder="${esc(autoName)}"></label>`;
    const shared = pass ? `${window.TripShare.card(pass.item, pass.item, 'preview')}
      ${pass.note ? `<p class="pass-message">${esc(pass.note)}</p>` : ''}
      <p class="pass-guard">${icon(pass.item.guard ? 'alert' : 'lock', 'sm')}${esc(pass.item.guard || '원본은 볼 권한이 있는 사람만 열 수 있어요.')}</p>` : '';
    const ov = panel(title, `${shared}${nameField}
      <div class="ch-people-head">
        <div class="seg ch-sources" role="group" aria-label="초대할 사람 찾기">${Object.entries(tabs).map(([k, t]) => `<button data-source="${k}">${t}</button>`).join('')}</div>
        ${searchBox('이름으로 찾기')}<div data-source-menu></div>
      </div>
      <div data-candidates role="group" aria-label="초대할 사람"></div>`,
    `<div class="ch-send-invites"><div class="ch-chosen" role="group" aria-label="선택한 사람" hidden></div><button class="btn primary" data-submit disabled></button></div>`, 'chat-maker-ov');
    const $in = sel => ov.querySelector(sel), submit = $in('[data-submit]'), search = $in('[type=search]'), chosen = $in('.ch-chosen');
    const menu = $in('[data-source-menu]'), candidates = $in('[data-candidates]'), body = $in('.sheet-b');
    function drawPeople() {
      const q = searchText(search.value), matches = shown.filter(p => searchText(p.name).includes(q));
      const no = CR.blocksErr && !CR.blocks ? '목록을 불러오지 못했어요. 창을 다시 열어 주세요.'
        : !CR.blocks || (tab === 'f' && !FR.friends && !friendsLoaded) ? '불러오는 중…'
        : q ? '이름이 맞는 사람이 없어요.' : !current ? `초대할 수 있는 ${tabs[tab]}이 없어요.`
        : tab === 'f' && !FR.friends ? '친구 목록을 불러오지 못했어요.' : '초대할 사람이 없어요.';
      morphInner(candidates, matches.map(p => {
        const checked = picked.has(p.uid);
        return `<button class="pick-row" role="checkbox" aria-checked="${checked}" data-person="${esc(p.uid)}" data-key="${esc(p.uid)}"${!checked && (p.st !== 'ok' || picked.size >= capacity) ? ' disabled' : ''}>
          ${personFace(p)}<span class="t">${esc(p.name)}</span><span class="ck">${icon('check')}</span></button>`;
      }).join('') || `<p class="cm-empty" role="status">${no}</p>`);
      const list = [...picked.values()];
      chosen.hidden = !list.length;
      morphInner(chosen, list.map(p => `<button data-key="${esc(p.uid)}" data-remove="${esc(p.uid)}" aria-label="${esc(p.name)} 선택 취소">${personFace(p, 'xs')}<span>${esc(p.name)}</span>${icon('x', 'sm')}</button>`).join(''));
      submit.disabled = !picked.size || picked.size > capacity || busy || !CR.blocks;
      submit.textContent = busy ? (existing ? '초대하는 중…' : '만드는 중…')
        : !capacity ? `대화방은 ${ROOM_MAX}명까지예요` : !picked.size ? '초대할 사람을 선택하세요'
        : existing ? `${picked.size}명 초대하기` : pass ? `${picked.size}명 초대하고 보내기` : `${picked.size}명 초대해 만들기`;
    }
    let friendsLoaded = false;
    function update() {
      if (!panels.has(ov) || busy) return;
      if (existing && !hostOf(existing)) { if (panelTop(ov)) closeOverlay(); return; }
      const x = idx.get(existing), occupied = new Set(x ? x.members.concat(x.waiting) : [me]);
      capacity = ROOM_MAX - occupied.size;
      const allowed = u => uidRe.test(u) && !occupied.has(u) && !blocked(u);
      const all = inviteSources(), choices = all.filter(s => s.tab === tab);
      const source = choices.find(s => s.via === defaults[tab]) || choices[0];
      current = source?.via || '';
      ov.querySelectorAll('[data-source]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.source === tab)));
      const options = tab === 'f' || !source ? '' : choices.length === 1
        ? `<div class="ch-from">${info(current).face}<b>${esc(source.name)}</b></div>`
        : `<label class="field"><select aria-label="${tabs[tab]} 선택">${choices.map(s => `<option value="${esc(s.via)}"${s === source ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>`;
      if (menu.optionsHTML !== options) { menu.innerHTML = options; menu.optionsHTML = options; }
      for (const [u, p] of picked) if (!allowed(u) || !all.some(s => s.via === p.via && s.ids.includes(u))) picked.delete(u);
      shown = !source || !CR.blocks ? [] : [...new Set(source.ids)].filter(allowed).map(uid => ({ uid, via: current, ...who(current, uid) })).filter(p => p.st !== 'gone').sort(byName);
      drawPeople();
      need(shown.filter(p => p.wait).map(p => p.uid));
    }
    function changeSource() {
      search.value = ''; update();
      body.scrollTop = 0;
    }
    panels.set(ov, update); update();
    loadFriends({ maxAge: 30000 }).then(() => { friendsLoaded = true; update(); });
    loadBlocks().then(update);
    search.addEventListener('input', () => { if (!busy) { drawPeople(); body.scrollTop = ov.classList.contains('ch-kb') ? search.offsetTop : 0; } });
    menu.addEventListener('change', e => { defaults[tab] = e.target.value; changeSource(); });
    ov.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || busy) return;
      const { source, person, remove } = b.dataset;
      if (source) { tab = source; changeSource(); return; }
      const u = person || remove; if (!u) return;
      if (picked.has(u)) picked.delete(u);
      else {
        const p = shown.find(x => x.uid === u);
        if (!p || p.st !== 'ok' || picked.size >= capacity) return;
        picked.set(u, p);
      }
      drawPeople();
      if (picked.has(u)) chosen.scrollLeft = chosen.scrollWidth;
      if (remove) (chosen.querySelector('button') || search).focus({ preventScroll: true });
    });
    submit.addEventListener('click', async () => {
      if (busy || !picked.size || picked.size > capacity) return;
      if (!navigator.onLine) { roomError({}); return; }
      const people = [...picked.values()].map(({ uid, via }) => ({ uid, via }));
      const name = existing ? '' : $in('[name=roomName]').value.trim() || autoName;
      busy = true; drawPeople(); body.inert = true; chosen.inert = true;
      try {
        if (!await askRules() || !panelTop(ov)) return;
        if (pass?.item.valid && !pass.item.valid()) { toast('링크가 바뀌었어요. 다시 확인해 주세요.'); return; }
        await changeRoom(existing ? 'invite' : 'create', id, { name, people });
        if (pass) {
          const key = 'r_' + id;
          await until(() => known(key), 6000);
          const show = panelTop(ov);
          if (show) closeOverlay();
          pass.done(key, show);
          return;
        }
        if (!panelTop(ov)) return;
        if (existing) { closeOverlay(); toast('초대를 보냈어요.', { symbol: 'check' }); }
        else await enterJoined(ov, `r_${id}`);
      } catch (err) { if (panelTop(ov)) roomError(err); }
      finally { busy = false; body.inert = false; chosen.inert = false; update(); }
    });
  }

  /* ── 방 창 ── */
  function openKey(k) {
    if (on && k && invited(k)) { openList(); showInvite(k); return true; }
    if (!on || !known(k)) return false;
    if (k[0] === 'd' && FR.friends && !isFriend(idOf(k)) && !idx.has(k)) return false;
    return openRoom(k);
  }
  function open() {
    if (MODE !== 'live' || !on) return;
    const k = here();
    if (!(k && openRoom(k))) openList();
  }
  function openRoom(key) {
    if (!on || !known(key)) return false;
    if (room) {
      const i = overlays.findIndex(o => o.el === room.ov), same = room.key === key;
      if (i >= 0) closeDown(same ? i + 1 : i);
      if (same) return true;
    }
    const t = info(key), stop = stopOf(key), draft = drafts.get(key);
    opened.add(key);
    const r = room = { key, g: gen, off: null, timer: 0, retry: 0, msgs: new Map(), live: new Set(), els: new Map(), refs: new Map(), peek: new Set(), more: false, loading: false, err: false, server: false, synced: false, wait: true, late: false, placed: false, settling: false,
      read0: -1, mark: '', far: false, bottom: true, unseen: 0, readT: 0, readAt: 0, back: 0, re: (draft && draft.re) || '', pics: (draft && draft.pics) || [], sig: '', press: 0, say: 0 };
    const ov = r.ov = openOverlay(`<div class="sheet-grab"><span></span></div>
      <div class="sheet-h chat-h"><button class="ib ch-back" data-c="list" aria-label="대화 목록">${icon('chev')}<span class="ch-dot" hidden></span></button>
        <div class="ch-caption">
          ${key[0] === 'r' ? '<button class="ch-members" data-c="members" aria-haspopup="dialog"><span class="ch-portrait"></span><span class="ch-context"></span></button>'
            : '<span class="ch-portrait" aria-hidden="true"></span><span class="ch-context"></span>'}
          <h3><button class="ch-switch" data-c="switch" aria-haspopup="dialog"><span></span>${icon('chev')}</button></h3>
        </div>
        <button class="ch-start" data-c="create" title="새 대화방 만들기" aria-label="새 대화방 만들기" aria-haspopup="dialog">${icon('chat-new')}<span>새 방</span></button>
        <button class="ib" data-c="menu" aria-label="대화 메뉴" aria-haspopup="dialog">${icon('more')}</button><button class="x" data-c="close" aria-label="닫기">${icon('x')}</button></div>
      <div class="ch-mid"><div class="ch-log" role="log" aria-live="off" aria-label="메시지" tabindex="0"><div class="ch-top" role="status"></div><div class="ch-rows"></div></div>
        <button type="button" class="ch-pill" data-c="down" aria-label="맨 아래로" hidden>${icon('arrow-down')}<span></span></button><p class="sr" data-say aria-live="polite"></p></div>
      <div class="chat-foot"><div class="ch-reply" hidden></div><div class="ch-pics" role="group" aria-label="보낼 사진" hidden></div>
        <form class="ch-form" autocomplete="off"><label class="ch-add"><input type="file" accept="image/*" multiple aria-label="사진 고르기">${icon('chat-album')}</label><textarea name="m" rows="1" maxlength="${MAX}" placeholder="메시지 보내기" aria-label="메시지 보내기" aria-describedby="ch-left" ${coarse() || stop ? '' : 'autofocus'}></textarea><button class="cm-send" type="submit" aria-label="보내기" disabled>${icon('chat-send')}</button></form>
        <p class="ch-left" id="ch-left" hidden></p><p class="ch-no" hidden></p></div>`, { label: `${t.name} 대화`, cls: 'chat-ov', onClose: () => leave(r) });
    r.log = ov.querySelector('.ch-log'); r.rows = ov.querySelector('.ch-rows'); r.top = ov.querySelector('.ch-top'); r.pill = ov.querySelector('.ch-pill'); r.form = ov.querySelector('.ch-form'); r.ta = r.form.m;
    r.ta.value = (draft && draft.text) || '';
    bindRoom(r); drawHead(r); drawBadge(); drawFoot(r); drawPics(r); drawTop(r); fit();
    loadOk();
    if (key[0] === 'd') loadFriends({ maxAge: 30000 }).then(() => { sync(); if (room === r && !isFriend(idOf(key))) need([idOf(key)]); });
    (async () => {
      const waits = [until(() => idxReady, 1500)];
      if (!CR.blocks) { loadBlocks(); waits.push(until(() => CR.blocks, 3000)); } // 차단한 사람의 글이 잠깐 보이지 않게
      await Promise.all(waits);
      if (room !== r) return;
      r.wait = !idxServer || fresh(idx.get(key)); // 새 글이 있을 수 있으면 서버의 글로 자리를 잡음
      setTimeout(() => { if (room === r && !r.placed) { r.late = true; if (r.msgs.size) settle(r); } }, 2500);
      hear(r);
    })();
    return true;
  }
  function leave(r) {
    if (r.gone) return;
    flushRead(r);
    r.gone = true;
    if (r.off) r.off();
    r.off = null;
    for (const t of [r.timer, r.readT, r.press, r.say]) clearTimeout(t);
    r.stopTouch?.();
    if (r.ro) r.ro.disconnect();
    r.passObserver?.disconnect();
    if (window.visualViewport) { visualViewport.removeEventListener('resize', fit); visualViewport.removeEventListener('scroll', fit); }
    window.removeEventListener('resize', fit);
    if (on && known(r.key)) keepDraft(r);
    r.msgs.clear(); r.refs.clear(); r.els.clear();
    if (room === r) room = null;
    if (on) { drawBadge(); drawList(); }
  }
  const isTop = r => !!overlays.length && overlays[overlays.length - 1].el === r.ov;
  /** 창이 보이고 맨 아래를 보고 있는 방 열쇠 */
  const viewing = () => (room && room.placed && room.bottom && !document.hidden && isTop(room) ? room.key : '');
  /** 화면 키보드가 올라와도 입력 줄이 보이게 보이는 영역에 맞춤 (ai.js 의 대화 창과 같은 방법) */
  function fit() {
    const r = room; if (!r) return;
    const vv = window.visualViewport;
    if (vv && vv.scale > 1.01) return;
    r.ov.style.setProperty('--ch-h', `${Math.round(vv ? vv.height : innerHeight)}px`);
    r.ov.style.setProperty('--ch-top', `${Math.max(0, Math.round(vv ? vv.offsetTop : 0))}px`);
    r.ov.classList.toggle('kb', !!vv && innerHeight - vv.height > 120);
  }
  function keepDraft(r) {
    const text = r.ta.value;
    if (text.trim() || r.re || r.pics.length) drafts.set(r.key, { text, re: r.re, pics: r.pics }); else drafts.delete(r.key);
  }
  function grow(r) {
    r.ta.style.height = 'auto';
    r.ta.style.height = `${Math.min(Math.max(r.ta.scrollHeight + 2, 48), 132)}px`;
    const n = r.ta.value.length, left = r.ov.querySelector('.ch-left');
    r.top.classList.toggle('writing', !!n || !!r.pics.length);
    r.form.querySelector('.cm-send').disabled = !(r.ta.value.trim() || r.pics.length) || r.pics.some(x => x.busy);
    left.hidden = n < LEFT_FROM;
    left.textContent = n < LEFT_FROM ? '' : `${MAX - n}자 남았어요`;
    const step = [10, 50, 100].find(x => MAX - n <= x) || 0; // 화면 낭독기에는 100 · 50 · 10자가 남았을 때만
    if (step && step !== r.step) tell(r, `${step}자 남았어요`);
    r.step = step;
  }
  function drawHead(r) {
    const t = info(r.key), n = t.name;
    const b = r.ov.querySelector('.ch-switch');
    b.querySelector('span').textContent = n;
    b.title = `${n} 대화방 전환`;
    b.setAttribute('aria-label', `${n}, 다른 대화방으로 전환`);
    const art = r.ov.querySelector('.ch-portrait'), sub = r.ov.querySelector('.ch-context');
    morphInner(art, t.face);
    if (r.key[0] === 'r') {
      const { members, waiting } = idx.get(r.key), show = r.ov.querySelector('.ch-members');
      show.title = '참여자 보기';
      show.setAttribute('aria-label', `참여자 ${members.length}명 보기${waiting.length ? `, 수락 대기 ${waiting.length}명` : ''}`);
      morphInner(sub, `<span>참여자 ${members.length}명</span>${waiting.length ? `<span class="ch-wait"><span>수락 </span>대기 ${waiting.length}명</span>` : ''}`);
    } else morphInner(sub, r.key[0] === 'd' ? '1:1 대화' : roomKind(t));
    r.sig = sigRoom(r);
  }
  function drawFoot(r) {
    const stop = stopOf(r.key), no = r.ov.querySelector('.ch-no'), rep = r.ov.querySelector('.ch-reply');
    r.form.hidden = !!stop; no.hidden = !stop; no.textContent = stop;
    if (stop) r.ov.querySelector('.ch-left').hidden = true;
    r.ov.querySelector('.ch-pics').hidden = !!stop || !r.pics.length;
    const q = !stop && r.re ? quote(r, r.re) : null;
    rep.hidden = !q;
    morphInner(rep, q ? `${icon('reply')}<span class="ch-q"><b>${q.name ? `${esc(q.name)}에게 답장` : '답장'}</b><span>${esc(q.text)}</span></span><button type="button" class="ib" data-c="unreply" aria-label="답장 취소">${icon('x')}</button>` : '');
  }

  // 읽던 곳에서는 아래로 가는 단추만 보이고, 그동안 새로 온 글이 있으면 수까지 보여 준다.
  function drawJump(r) {
    const { log, pill, unseen } = r;
    const hidden = r.bottom || (!unseen && log.scrollHeight - log.scrollTop - log.clientHeight < 120);
    if (pill.hidden !== hidden) pill.hidden = hidden;
    if (hidden || r.jumpCount === unseen) return;
    r.jumpCount = unseen;
    const label = unseen ? `새 메시지 ${unseen}개` : '';
    pill.classList.toggle('news', !!unseen);
    pill.querySelector('span').textContent = label;
    pill.setAttribute('aria-label', label ? `${label}, 맨 아래로` : '맨 아래로');
  }

  function bindRoom(r) {
    const { ov, log, form, ta } = r;
    r.ro = new ResizeObserver(() => {
      if (room !== r || !r.placed) return;
      if (r.bottom) log.scrollTop = log.scrollHeight;
      else drawJump(r);
    });
    r.ro.observe(log);
    if (window.visualViewport) { visualViewport.addEventListener('resize', fit); visualViewport.addEventListener('scroll', fit); }
    window.addEventListener('resize', fit);
    log.addEventListener('scroll', () => {
      if (room !== r || !r.placed) return;
      const was = r.bottom;
      r.bottom = atBottom(r);
      if (was !== r.bottom) drawBadge();
      if (r.bottom) { r.unseen = 0; readSoon(r); }
      drawJump(r);
      if (log.scrollTop < 240) older(r);
    }, { passive: true });
    ta.addEventListener('input', () => { grow(r); keepDraft(r); });
    ta.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229 || coarse()) return;
      e.preventDefault(); form.requestSubmit();
    });
    form.querySelector('.cm-send').addEventListener('mousedown', e => e.preventDefault()); // 화면 키보드가 내려가지 않게
    form.addEventListener('submit', e => { e.preventDefault(); submit(r); });
    form.querySelector('input[type=file]').addEventListener('change', e => { addPics(r, e.target.files); e.target.value = ''; });
    ta.addEventListener('paste', e => { // 글자가 같이 있으면(문서에서 복사) 글자를 붙임
      const d = e.clipboardData, files = d ? [...d.files].filter(isImage) : [];
      if (!files.length || d.getData('text/plain')) return;
      e.preventDefault(); addPics(r, files);
    });
    ov.addEventListener('click', e => {
      const b = e.target.closest('[data-c]'); if (!b) return;
      const row = b.closest('[data-mid]'), m = row && find(r, row.dataset.k);
      switch (b.dataset.c) {
        case 'close': { const at = [r.ov, listWin && listWin.ov].map(el => overlays.findIndex(o => o.el === el)).filter(i => i >= 0); closeDown(Math.min(...at)); break; }
        case 'list': { const under = !!listWin; closeOverlay(); if (!under) openList(); break; }
        case 'switch': openList(); break;
        case 'create': pickMembers(); break;
        case 'members': showMembers(r.key); break;
        case 'invite': pickMembers(r.key); break;
        case 'greet':
          if (!ta.value && !r.pics.length && !stopOf(r.key)) {
            ta.value = b.textContent; grow(r); keepDraft(r); ta.focus();
          }
          break;
        case 'menu': roomMenu(r); break;
        case 'down': r.bottom = true; r.unseen = 0; r.pill.hidden = true; log.scrollTop = log.scrollHeight; readSoon(r); break;
        case 'unreply': setReply(r, ''); ta.focus(); break;
        case 'pic': if (m && m.pic) viewPic(r, m); break;
        case 'shared': {
          const ref = m && window.TripShare?.fromText(m.text);
          if (ref) window.TripShare.view(ref);
          break;
        }
        case 'unpic': r.pics.splice(0, r.pics.length, ...r.pics.filter(x => x.key !== b.dataset.pk)); keepDraft(r); drawPics(r); r.form.querySelector('input[type=file]').focus({ preventScroll: true }); break;
        case 'older': r.err = false; older(r); break;
        case 'msg': if (m) msgMenu(r, m); break;
        case 'reply': if (m) replyTo(r, m); break;
        case 'peek': if (m) { r.peek.add(m.mid); draw(r); const v = r.els.get(m.k); if (v) { v.el.tabIndex = -1; focusOn(v.el); } } break; // 이 글 하나만. 창을 닫으면 다시 가려짐
        case 'goto': if (m) goTo(r, m.re); break;
        case 'again': if (m && m.item) { m.item.state = 'wait'; m.item.tries = 0; draw(r); pump(r.key); } break;
        case 'toss': if (m && m.item) toss(r, m.item); break;
        default:
      }
    });
    ov.addEventListener('focusin', () => readSoon(r)); // 위에 떠 있던 창이 닫힘
    // 길게 누르기(터치) · 오른쪽 누르기
    let last = ''; // 마지막으로 누른 것의 종류: 오른쪽 누르기에 종류를 적지 않는 브라우저가 있음
    const typeOf = e => e.pointerType || last || 'mouse';
    const hit = e => { const el = e.target.closest('.ch-bub'); return el && !(typeOf(e) === 'mouse' && e.target.closest('a')) ? find(r, el.closest('[data-mid]').dataset.k) : null; }; // 마우스로 누른 링크는 브라우저 메뉴
    let touch = null;
    const stop = () => { clearTimeout(r.press); r.press = 0; };
    const reset = () => {
      stop();
      if (touch?.moving) {
        touch.line.classList.remove('swiping', 'armed');
        touch.line.style.removeProperty('--ch-dx');
      }
      touch = null;
    };
    log.addEventListener('pointerdown', e => {
      reset();
      last = e.pointerType;
      if (e.pointerType === 'mouse' || !e.isPrimary) return;
      const m = hit(e); if (!m) return;
      touch = { id: e.pointerId, x: e.clientX, y: e.clientY, line: e.target.closest('.ch-line'), key: m.k };
      r.press = setTimeout(() => { reset(); if (room !== r) return; eat = true; msgMenu(r, m); }, 480);
    });
    // 수직 스크롤과 확대는 브라우저에 맡긴다. 옆으로 밀고 놓았을 때만 답장을 건다.
    log.addEventListener('pointermove', e => {
      if (!touch || touch.id !== e.pointerId) return;
      const dx = e.clientX - touch.x, dy = e.clientY - touch.y;
      if (!touch.moving) {
        if (Math.hypot(dx, dy) <= 10) return;
        stop();
        if (dx <= Math.abs(dy) * 1.5 || !touch.line.querySelector('.ch-quick')) { reset(); return; }
        touch.moving = true;
        touch.line.classList.add('swiping');
      }
      touch.ready = dx >= 56;
      touch.line.classList.toggle('armed', touch.ready);
      touch.line.style.setProperty('--ch-dx', `${Math.max(0, Math.min(dx, 72))}px`);
    }, { passive: true });
    const finish = e => {
      if (touch && touch.id !== e.pointerId) return;
      const swipe = touch;
      reset();
      if (swipe?.moving && e.type === 'pointerup') {
        eat = true; // 손을 뗄 때 사진이나 링크까지 열리지 않게
        if (swipe.ready && swipe.line.isConnected) replyTo(r, find(r, swipe.key));
      }
      if (eat) setTimeout(() => { eat = false; }, 120);
    };
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    r.stopTouch = () => {
      reset();
      eat = false;
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
    log.addEventListener('contextmenu', e => {
      const m = hit(e); if (!m) return;
      if (typeOf(e) === 'mouse' && String(getSelection())) return; // 글자를 고른 채면 브라우저 메뉴
      e.preventDefault();
      reset();
      msgMenu(r, m); // 길게 누르기가 이미 열었으면 아무 일도 없음
    });
  }

  /** 길게 눌러 연 메뉴의 가림막이 손을 떼는 순간의 누르기로 닫히지 않게 */
  let eat = false;
  document.addEventListener('click', e => { if (eat) { eat = false; e.preventDefault(); e.stopPropagation(); } }, true);

  /* ── 글 읽기 ── */
  const older2 = (a, b) => a.at - b.at || (a.mid < b.mid ? -1 : a.mid > b.mid ? 1 : 0);
  const sorted = r => [...r.msgs.values()].sort(older2);
  const THUMB_RE = /^data:image\/(webp|jpeg);base64,[A-Za-z0-9+/=]+$/;
  const picOf = p => (p && typeof p.thumb === 'string' && THUMB_RE.test(p.thumb) ? { w: Math.max(1, +p.w || 1), h: Math.max(1, +p.h || 1), thumb: p.thumb } : null);
  /** 글을 글자로만 보일 때 (답장 · 낭독) */
  const brief = m => {
    const ref = window.TripShare?.fromText(m.text);
    return ref ? ref.note || `공유한 ${ref.label}` : m.text || (m.pic ? '사진' : '');
  };
  function msgOf(d) {
    const v = d.data({ serverTimestamps: 'estimate' });
    return { mid: d.id, uid: String(v.uid || ''), at: ms(v.at) || Date.now(), text: String(v.text || ''), re: typeof v.re === 'string' ? v.re : '', pic: picOf(v.pic), pending: d.metadata.hasPendingWrites, doc: d };
  }
  function hear(r) {
    const { F } = FB;
    r.off = F.onSnapshot(F.query(chatCol(r.key), F.orderBy('at', 'desc'), F.limit(PAGE)), { includeMetadataChanges: true }, snap => { if (room === r && r.g === gen) take(r, snap); }, e => {
      if (room !== r) return;
      r.off = null; r.synced = false; // 다시 들을 때까지는 화면에 없는 글이 있을 수 있어서 읽음을 쓰지 않음
      if (e.code === 'permission-denied') { shut(r); return; } // 방에서 빠짐: 조용히
      r.timer = setTimeout(() => { if (room === r) hear(r); }, Math.min(2000 * 2 ** r.retry++, 30000));
    });
  }
  function take(r, snap) {
    const server = !snap.metadata.fromCache, docs = snap.docs, full = docs.length >= PAGE;
    const now = new Map(docs.map(d => [d.id, msgOf(d)])), before = new Set(r.msgs.keys()), newest = Math.max(0, ...[...r.msgs.values()].filter(m => !m.pending).map(m => m.at));
    const first = server && !r.server;
    r.synced = server;
    if (server) r.retry = 0;
    const gap = r.live.size > 0 && ![...r.live].some(id => now.has(id)); // 끊긴 동안 40개 넘게 옴: 사이가 비므로 옛 글을 버리고 다시 더 읽음
    if (server && (!r.server || (full && gap))) { r.msgs = now; r.more = full; r.err = false; }
    else {
      const edge = docs.length ? now.get(docs[docs.length - 1].id) : null;
      for (const id of r.live) if (!now.has(id)) { // 40개에서 밀려난 글은 그대로, 그 밖에는 지워진 글
        const m = r.msgs.get(id);
        if (!(full && m && older2(m, edge) < 0)) { r.msgs.delete(id); if (m) r.refs.set(id, null); }
      }
      now.forEach((m, id) => r.msgs.set(id, m));
    }
    r.live = new Set(now.keys());
    if (server) r.server = true;
    if (r.key[0] !== 'd') { const g = r.key[0] === 'g' ? (groupById(idOf(r.key)) || {}).people || {} : {}; need([...new Set([...now.values()].map(m => m.uid))].filter(u => !g[u])); }
    if (!r.placed) { if (server || !r.wait || r.late || !navigator.onLine) settle(r); return; }
    const came = [...now.values()].filter(m => !before.has(m.mid) && m.uid !== me && !blocked(m.uid) && m.at > newest);
    if (came.length && !r.bottom) { if (!r.unseen) tell(r, '새 메시지'); r.unseen += came.length; drawJump(r); }
    if (first && came.length && r.more && r.read0 > 0 && sorted(r)[0].at > r.read0 && (r.mark ? !r.msgs.has(r.mark) : r.bottom)) { // 그새 40개 넘게 옴: 읽은 곳까지 더 읽고 자리를 다시 잡음
      r.placed = r.settling = false;
      settle(r); return;
    }
    if (first && came.length && r.bottom && !r.mark) { mark(r); } // 기기 사본으로 먼저 보여 준 방: 그새 온 첫 글에 줄을 두고 그 자리로
    else draw(r);
    if (came.length) {
      if (r.bottom) say(r, came[came.length - 1]);
      if (viewing() === r.key) window.TripAlerts?.clear?.(r.key);
    }
    readSoon(r);
  }
  /** 처음 자리: 안 읽은 첫 글 위에 줄을 두고 그 자리로, 없으면 맨 아래 */
  async function settle(r) {
    if (r.settling) return;
    r.settling = true;
    const x = idx.get(r.key);
    r.read0 = x && x.read ? x.read : -1; // 색인이 늦었어도(안 읽음이 아니라고 적혀 있어도) 읽은 때보다 새 글이면 그 위에 줄
    if (r.read0 > 0) {
      for (let i = 0; ; i++) {
        const list = sorted(r);
        if (!list.length || list[0].at <= r.read0 || !r.more || !list.some(m => m.uid !== me && m.at > r.read0)) break;
        if (i === 3 || !await older(r, true)) { r.far = true; break; } // 읽은 곳까지 다 못 감: 받은 것 가운데 가장 옛 글에
        if (room !== r) return;
      }
    }
    if (room !== r) return;
    r.placed = true;
    mark(r);
    if (r.log.scrollTop < 240) older(r);
    window.TripAlerts?.clear?.(r.key);
    readSoon(r);
  }
  /** 읽은 때보다 새 첫 글 위에 줄을 두고 그 자리로, 없으면 맨 아래 */
  function mark(r) {
    const m = r.read0 > 0 && sorted(r).find(x => x.uid !== me && !blocked(x.uid) && x.at > r.read0);
    r.mark = m ? m.mid : '';
    draw(r);
    const line = r.mark && r.els.get('mark');
    r.log.scrollTop = line ? line.el.offsetTop - 12 : r.log.scrollHeight;
    r.bottom = atBottom(r);
    drawJump(r);
  }
  /** 옛 글 40개 더. 보던 자리는 그대로 */
  async function older(r, first = false) {
    if (r.loading || !r.more || r.err || !r.server || (!first && !r.placed)) return false;
    if (!navigator.onLine) { drawTop(r); return false; }
    const last = sorted(r).find(m => !m.pending); if (!last) return false;
    const { F } = FB;
    r.loading = true; drawTop(r);
    let ok = false;
    try {
      const s = await F.getDocsFromServer(F.query(chatCol(r.key), F.orderBy('at', 'desc'), F.startAfter(last.doc), F.limit(PAGE)));
      if (room !== r) return false;
      s.docs.forEach(d => r.msgs.set(d.id, msgOf(d)));
      r.more = s.docs.length >= PAGE; ok = true;
    } catch (e) { if (room !== r) return false; r.err = true; }
    r.loading = false;
    if (r.placed) draw(r);
    drawTop(r);
    if (ok && r.key[0] !== 'd') need([...new Set([...r.msgs.values()].map(m => m.uid))]);
    return ok;
  }
  function emptyRoom(k) {
    const x = idx.get(k);
    if (k[0] !== 'r' || !x?.members || x.members.length > 1) {
      const starters = stopOf(k) ? '' : `<div class="ch-starters"><button data-c="greet">안녕하세요</button><button data-c="greet">어디서 만날까요?</button></div>`;
      return `<div class="ch-greeting"><div class="ch-postcard" aria-hidden="true">${info(k).face}${icon('chat-pair')}</div><b>아직 메시지가 없어요</b>${starters}</div>`;
    }
    return x.waiting.length
      ? `<div class="ch-greeting">${icon('chat-invite')}<b>초대 수락을 기다리고 있어요</b><span>먼저 남긴 메시지도 참여하면 볼 수 있어요.</span></div>`
      : `<div class="ch-greeting">${icon('chat-members')}<b>대화할 사람을 초대해 보세요</b><button class="sbtn" data-c="invite">초대하기</button></div>`;
  }
  function drawTop(r) {
    const h = !r.placed ? '<span class="spin"></span><span class="sr">불러오는 중</span>' : r.loading ? '<span class="spin"></span><span class="sr">지난 메시지를 불러오는 중</span>'
      : r.err ? '지난 메시지를 불러오지 못했어요 <button type="button" class="btn text" data-c="older">다시 시도</button>'
      : (r.more || !r.server) && !navigator.onLine ? `인터넷에 연결되면 ${r.msgs.size ? '지난 ' : ''}메시지를 볼 수 있어요`
      : !r.server ? '<span class="spin"></span><span class="sr">불러오는 중</span>'
      : r.server && !r.msgs.size && !waiting(r.key).length ? emptyRoom(r.key) : '';
    const none = !(r.placed ? r.msgs : r.els).size; // 글이 있으면(자리를 다시 잡는 동안에는 그려 둔 글이 있으면) 위쪽 칸은 제 높이만
    if (r.topH === h && r.none === none) return;
    const keep = r.placed && !r.bottom, was = keep ? r.rows.offsetTop : 0, had = r.top.contains(document.activeElement);
    if (r.topH !== h) { r.topH = h; r.top.innerHTML = h; }
    r.none = none; r.top.classList.toggle('none', none);
    if (keep) r.log.scrollTop += r.rows.offsetTop - was; // 보던 글이 밀리지 않게
    if (had && isTop(r)) focusOn(r.log); // 누른 ‘다시 시도’가 없어짐
  }
  const tell = (r, t) => { r.ov.querySelector('[data-say]').textContent = t; };
  /** 화면 낭독기: 맨 아래를 볼 때 온 남의 글만, 몰리면 마지막 것 하나 */
  function say(r, m) {
    clearTimeout(r.say);
    r.say = setTimeout(() => { if (room === r) tell(r, `${who(r.key, m.uid).name}, ${clip(brief(m), 100)}`); }, 900);
  }

  /* ── 글 그리기: 바뀐 줄만 ── */
  const waiting = k => (boxes.get(k) || { items: [] }).items;
  const find = (r, k) => shown(r).find(m => m.k === k) || null;
  /** 보일 글: 서버의 글(때 순서) + 아직 보내는 글(맨 끝). 보내는 글의 사본은 한 번만 */
  function shown(r) {
    const items = waiting(r.key), mids = new Set(items.map(x => x.mid).filter(Boolean));
    return sorted(r).filter(m => !(m.uid === me && mids.has(m.mid))).map(m => ({ ...m, k: domKey.get(m.mid) || m.mid, st: m.uid === me && m.pending ? 'wait' : '' }))
      .concat(items.map(x => ({ mid: x.mid || x.id, k: x.id, uid: me, at: x.at, text: x.text, re: x.re, pic: x.pic, pending: true, st: x.state, item: x })));
  }
  const dayText = d => `${d.slice(0, 4) !== ymd(new Date()).slice(0, 4) ? `${+d.slice(0, 4)}년 ` : ''}${md(d)}`;
  /** 답하는 글: { name, text, gone } */
  function quote(r, mid) {
    const m = r.msgs.get(mid), uid = (midRe.exec(mid) || [])[2] || '', name = uid === me ? '나' : who(r.key, uid).name;
    if (blocked(uid)) return { name: '', text: '차단한 사람의 메시지' };
    if (m) return { name, text: clip(brief(m), 80) };
    const x = r.refs.get(mid);
    if (x === null) return { name: '', text: '지워진 글' };
    if (x) return { name, text: clip(brief(x), 80) };
    if (x === undefined && r.server) lookUp(r, mid);
    return { name, text: '메시지' };
  }
  /** 읽어 둔 글에 없는 답장의 원래 글: 한 번만 읽음 */
  async function lookUp(r, mid) {
    r.refs.set(mid, false);
    try {
      const d = await FB.F.getDoc(msgRef(r.key, mid));
      if (room !== r) return;
      r.refs.set(mid, d.exists() ? msgOf(d) : null);
    } catch (e) { return; } // 오프라인: 이번에 연 동안은 ‘메시지’로
    draw(r); if (r.re === mid) drawFoot(r);
  }
  /** 목록의 작은 그림: 가로세로 비율로 자리를 먼저 잡음. 글이나 답장이 같이 있으면 너무 좁지 않게 */
  function picHTML(m) {
    const { w, h, thumb } = m.pic, s = Math.min(240 / w, 300 / h), W = Math.round(Math.min(240, Math.max(m.text || m.re ? 180 : 88, w * s))), H = Math.round(Math.min(300, Math.max(64, h * s)));
    return `<button type="button" class="ch-pic" data-c="pic" style="width:${W}px;aspect-ratio:${W}/${H}" aria-label="사진 크게 보기"><img src="${esc(thumb)}" alt="" width="${W}" height="${H}" draggable="false" decoding="async"></button>`;
  }
  function messageBody(r, m) {
    const ref = !m.pic && window.TripShare?.fromText(m.text);
    if (!ref) return m.text || !m.pic ? `<div class="ch-x">${linkify(m.text)}</div>` : '';
    const item = r.cards?.get(ref.key);
    return `<button type="button" data-c="shared" data-ref="${ref.key}" class="ch-shared">${window.TripShare.card(ref, item)}</button>` +
      (ref.note ? `<div class="ch-x">${linkify(ref.note)}</div>` : '');
  }
  // 방을 열 때 현재 화면에 들어온 링크만 읽는다. 같은 원본을 여러 번 공유해도 방을 여는 동안 한 번만 받는다.
  function watchCards(r) {
    const cards = r.rows.querySelectorAll('.ch-shared[data-ref]');
    if (!cards.length) return;
    if (!r.cards) {
      r.cards = new Map();
      r.passObserver = new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
          if (!isIntersecting || room !== r) continue;
          r.passObserver.unobserve(target);
          const ref = window.TripShare.fromText(find(r, target.closest('[data-k]')?.dataset.k)?.text);
          if (!ref || r.cards.has(ref.key)) continue;
          r.cards.set(ref.key, undefined);
          window.TripShare.preview(ref).then(v => {
            if (room !== r) return;
            r.cards.set(ref.key, v); draw(r);
          });
        }
      }, { root: r.log });
    }
    for (const b of cards) if (!r.cards.has(b.dataset.ref)) r.passObserver.observe(b);
  }
  function rowHTML(r, m, first, last) {
    const mine = m.uid === me, at = `data-mid="${esc(m.mid)}" data-k="${esc(m.k)}"`;
    if (!mine && blocked(m.uid) && !r.peek.has(m.mid)) return `<div class="ch-m ch-cut" ${at}><p>차단한 사람의 메시지</p><button type="button" class="btn text" data-c="peek" aria-label="이 메시지 보기">보기</button></div>`;
    const p = who(r.key, m.uid), q = m.re ? quote(r, m.re) : null;
    const re = q ? `<button type="button" class="ch-re" data-c="goto">${q.name ? `<b>${icon('reply')}${esc(q.name)}</b>` : ''}<span>${esc(q.text)}</span></button>` : '';
    const quick = !m.pending && !stopOf(r.key) && !blocked(m.uid) ? `<button type="button" class="ib ch-quick" data-c="reply" aria-label="답장" title="답장">${icon('reply')}</button>` : '';
    const bad = m.st === 'fail' ? `<div class="ch-bad" role="alert"><span>${icon('alert', 'sm')}보내지 못했어요</span><button type="button" class="btn text" data-c="again">다시 보내기</button><button type="button" class="btn danger" data-c="toss">지우기</button></div>` : '';
    const side = m.st === 'wait' ? `<span class="ch-t">${navigator.onLine ? '보내는 중' : '연결되면 보내요'}</span>` : m.st !== 'fail' && last ? `<time class="ch-t">${esc(timeText(m.at))}</time>` : '';
    return `<div class="ch-m${mine ? ' mine' : ''}${first ? ' first' : ''}${m.st ? ` ${m.st}` : ''}" ${at}>${mine ? '' : first ? faceHTML(p.wait ? '?' : p.name, p.photo) : '<span class="ch-face"></span>'}
      <div class="ch-b">${first && !mine ? `<b class="ch-n">${esc(p.name)}</b>` : `<span class="sr">${mine ? '나' : esc(p.name)}</span>`}
        <div class="ch-line"><div class="ch-bub${m.pic ? ' pic' : ''}">${re}${m.pic ? picHTML(m) : ''}${messageBody(r, m)}</div>${side}${quick}${m.item ? '' : `<button type="button" class="ib ch-more" data-c="msg" aria-label="메시지 메뉴" aria-haspopup="dialog">${icon('more')}</button>`}</div>${bad}</div></div>`;
  }
  function rowsOf(r) {
    const list = shown(r), out = [];
    let day = '';
    list.forEach((m, i) => {
      const d = ymd(new Date(m.at)), pv = list[i - 1], nx = list[i + 1], turn = d !== day, cut = !!r.mark && m.mid === r.mark;
      const joins = (a, b) => !!a && !!b && a.uid === b.uid && b.at - a.at < GAP && ymd(new Date(a.at)) === ymd(new Date(b.at)) && b.mid !== r.mark && !(a.st === 'fail');
      if (turn) { out.push({ k: `day-${d}`, html: `<p class="ch-day"><span>${esc(dayText(d))}</span></p>` }); day = d; }
      if (cut) out.push({ k: 'mark', html: '<p class="ch-mark"><span>' + (r.far ? '안 읽은 메시지' : '여기까지 읽었어요') + '</span></p>' });
      out.push({ k: m.k, html: rowHTML(r, m, !joins(pv, m), !joins(m, nx)) });
    });
    return out;
  }
  const tpl = document.createElement('template');
  const make = html => { tpl.innerHTML = html; return tpl.content.firstElementChild; };
  function draw(r) {
    if (room !== r || !r.placed) return;
    const items = rowsOf(r), keep = new Set(items.map(x => x.k)), a = r.bottom ? null : anchor(r), was = document.activeElement, row = r.rows.contains(was) ? was.closest('[data-k]') : null;
    let lost = null; // 초점이 있던 줄이 없어지면 이웃한 글로
    for (const [k, v] of r.els) if (!keep.has(k)) {
      if (v.el.contains(was)) { const near = d => { let e = v.el[d]; while (e && !(e.matches('[data-k]') && keep.has(e.dataset.k))) e = e[d]; return e; }; lost = near('nextElementSibling') || near('previousElementSibling') || r.log; }
      v.el.remove(); r.els.delete(k);
    }
    let at = r.rows.firstElementChild;
    for (const x of items) {
      let v = r.els.get(x.k);
      if (!v) { v = { el: make(x.html), html: x.html }; r.els.set(x.k, v); }
      else if (v.html !== x.html) { morphNode(v.el, make(x.html)); v.html = x.html; }
      if (v.el === at) at = at.nextElementSibling; else r.rows.insertBefore(v.el, at);
    }
    drawTop(r); watchCards(r);
    if (r.re) drawFoot(r); // 답하는 글이 이제 왔거나 지워짐
    if (r.bottom) r.log.scrollTop = r.log.scrollHeight;
    else if (a && a.el.isConnected) r.log.scrollTop += a.el.getBoundingClientRect().top - a.top;
    if (lost && isTop(r)) focusOn(lost === r.log ? lost : lost.querySelector('.ch-more, button') || r.log);
    else if (row && row.isConnected && (was === row || !was.isConnected) && isTop(r)) { row.tabIndex = -1; focusOn(row); } // 줄은 남고 누른 버튼만 없어짐(다시 보내기)
  }
  const focusOn = el => { if (el) el.focus({ preventScroll: true }); };
  const atBottom = r => r.log.scrollHeight - r.log.scrollTop - r.log.clientHeight < 48;
  function anchor(r) {
    const top = r.log.getBoundingClientRect().top;
    for (const el of r.rows.children) { const b = el.getBoundingClientRect(); if (b.bottom > top + 1) return { el, top: b.top }; }
    return null;
  }

  /* ── 읽음 ── */
  /** 내가 쓴 글도 봄: 읽은 때가 내 글보다 앞이면 안 읽은 수에 내 글이 섞임 */
  function needRead(r) {
    const x = idx.get(r.key), read = x ? x.read : 0;
    return fresh(x) || [...r.msgs.values()].some(m => !m.pending && m.at > read);
  }
  /** 읽음을 써도 되는지: 서버와 맞춰진 글을 보고 있을 때만 (오프라인에서 쓴 읽음은 연결된 뒤의 시각이 되어 못 본 글까지 읽은 것이 됨) */
  const inSync = r => r.synced && navigator.onLine && !FB.wiping;
  /** 창을 닫거나 앱을 가릴 때: 묶어 두고 기다리던 읽음을 바로 */
  function flushRead(r) {
    if (!r.readT) return;
    clearTimeout(r.readT); r.readT = 0;
    if (!on || r.g !== gen || !r.bottom || !known(r.key) || !inSync(r) || !needRead(r)) return;
    r.readAt = Date.now();
    writeRead(r.key);
  }
  /** 맨 아래를 보고 있는 동안 묶어서 */
  function readSoon(r) {
    if (r.readT || viewing() !== r.key || !inSync(r) || !needRead(r)) return;
    r.readT = setTimeout(() => {
      r.readT = 0;
      if (room !== r) return;
      if (viewing() !== r.key) { drawBadge(); return; }
      if (!inSync(r) || !needRead(r)) return;
      r.readAt = Date.now();
      writeRead(r.key);
      window.TripAlerts?.clear?.(r.key);
    }, Math.max(400, READ_EVERY - (Date.now() - r.readAt)));
  }
  /** 읽은 때(서버 시각)를 쓰고, 그 값으로 기기 시계와의 차이를 어림함 */
  async function writeRead(k) {
    const g = gen, ref = roomRef(k), a = Date.now();
    try {
      await FB.F.setDoc(ref, { read: FB.F.serverTimestamp() }, { merge: true });
      const b = Date.now();
      if (g !== gen || b - a > 8000) return;
      const t = ms((await FB.F.getDocFromCache(ref)).get('read'));
      if (g === gen && t) skew = t - (a + b) / 2;
    } catch (e) { /* 다음에 다시 */ }
  }
  /** 읽은 때 뒤의 글이 모두 내 것인지 서버에서 확인 (색인은 늦을 수 있고, 내 글이 뒤에 오면 남의 글이 가려짐). 못 읽으면 아니라고 봄 */
  async function onlyMine(k) {
    const g = gen, { F } = FB, x = idx.get(k);
    try {
      const s = await F.getDocsFromServer(F.query(chatCol(k), ...(x && x.read ? [F.where('at', '>', x.readTs)] : []), F.limit(PAGE)));
      return g === gen && s.docs.length < PAGE && s.docs.every(d => d.data().uid === me);
    } catch (e) { return false; }
  }
  /** 보내는 중에 닫은 방: 내 글까지 읽은 것으로 (안 그러면 안 읽은 수에 내 글이 섞임). 남의 안 읽은 글이 있으면 쓰지 않음 */
  async function readMine(k) { if (viewing() !== k && await onlyMine(k) && known(k) && !FB.wiping) writeRead(k); }

  /* ── 보내기 ── */
  async function loadOk() {
    if (agreed !== null) return agreed;
    const g = gen;
    try { const d = await FB.F.getDoc(FB.F.doc(FB.db, 'users', me)); if (g === gen && agreed === null) agreed = d.exists() && d.data().chatOk >= 1; }
    catch (e) { return false; }
    return !!agreed;
  }
  /** 대화 규칙: 처음 한 번 (계정마다 users/{나}.chatOk) */
  async function askRules() {
    if (await loadOk()) return true;
    const line = (ic, t) => `<p class="help-row">${icon(ic)}<span>${t}</span></p>`;
    return new Promise(resolve => {
      let yes = false;
      const ov = openOverlay(sheetShell('대화 규칙', `<div class="help-list">${line('alert', '불법 촬영물과 성 착취물은 보낼 수 없어요.')}${line('users', '괴롭힘과 혐오, 사기와 광고도 안 돼요.')}${line('lock', '다른 사람의 개인정보를 보내지 말아 주세요.')}${line('eye', '신고된 메시지는 운영자가 확인할 수 있어요.')}${line('clock', '메시지는 6개월 뒤 지워져요.')}</div>`,
        '<button class="btn ghost" data-close>취소</button><button class="btn primary" data-ok>동의하고 시작</button>'), { label: '대화 규칙', onClose: () => resolve(yes) });
      ov.querySelector('[data-ok]').addEventListener('click', () => { yes = agreed = true; updateMe({ chatOk: 1 }).catch(() => { }); closeOverlay(); });
    });
  }
  async function submit(r) {
    const can = () => { const text = r.ta.value.trim(); return !!(text || r.pics.length) && !r.pics.some(x => x.busy) && text.length <= MAX && !stopOf(r.key); };
    if (!can() || r.asking) return;
    r.asking = true;
    const ok = await askRules() && await until(() => room !== r || !r.pics.some(x => x.busy), 20000);
    r.asking = false;
    if (!ok || room !== r || !can()) return;
    const text = r.ta.value.trim(), pics = r.pics.splice(0);
    enqueue(r.key, { text, re: r.re, pic: pics[0] });
    pics.slice(1).forEach(pic => enqueue(r.key, { text: '', pic })); // 한 장에 글 하나, 적은 글과 답장은 첫 장에
    r.ta.value = ''; r.re = ''; drafts.delete(r.key);
    drawPics(r); drawFoot(r);
    r.bottom = true; r.unseen = 0; r.pill.hidden = true;
    draw(r);
    if (!coarse()) r.ta.focus();
  }
  /** 보낼 글 하나를 줄에 세움: { id 화면 열쇠, mid 지금 쓰는 글 id, text, re, pic { w, h, thumb, data } | null, at, state wait|fail, tries } */
  function enqueue(k, { text, re = '', pic = null, finish = null }) {
    if (!boxes.has(k)) boxes.set(k, { items: [], busy: false });
    boxes.get(k).items.push({ id: `o${++seq}`, mid: '', text, re, finish, pic: pic && { w: pic.w, h: pic.h, thumb: pic.thumb, data: pic.data }, at: Date.now(), state: 'wait', tries: 0 });
    pump(k);
  }
  /** 방마다 하나씩 차례대로. 오프라인이면 들고 있다가 연결되면 이어서 */
  async function pump(k) {
    const g = gen, box = boxes.get(k);
    if (!box || box.busy) return;
    box.busy = true;
    let sent = false;
    try {
      while (g === gen && boxes.get(k) === box && navigator.onLine && !FB.wiping) {
        const it = box.items.find(x => x.state === 'wait'); if (!it) break;
        const res = await deliver(k, it);
        if (g !== gen || boxes.get(k) !== box) return;
        if (res === 'hold') { if (navigator.onLine) await sleep(3000); continue; }
        if (res === 'ok') { sent = true; domKey.set(it.mid, it.id); if (it.pic) keepFull(k, it.mid, it.pic.data); box.items = box.items.filter(x => x !== it); }
        else {
          it.state = 'fail'; it.mid = '';
          if (k[0] === 'd') loadFriends({ force: true }).then(sync); // 상대가 끊었으면 입력 줄이 바뀜
          if (!(room && room.key === k)) toast('메시지를 보내지 못했어요.', { type: 'error', ms: 5000, action: { label: '보기', fn: () => openKey(k) } });
        }
        if (g === gen) it.finish?.(res === 'ok');
        it.finish = null;
        if (room && room.key === k) draw(room);
      }
      if (sent) readMine(k);
    } finally { box.busy = false; }
  }
  /** 못 보낸 글 지우기: 8초 동안 되돌리기 */
  function toss(r, it) {
    const g = gen, k = r.key, box = boxes.get(k), i = box ? box.items.indexOf(it) : -1; if (i < 0) return;
    box.items.splice(i, 1);
    draw(r);
    toast('메시지를 지웠어요.', { ms: 8000, action: { label: '되돌리기', fn: () => {
      if (g !== gen || !known(k)) return;
      if (!boxes.has(k)) boxes.set(k, box);
      const b = boxes.get(k); b.items.splice(Math.min(i, b.items.length), 0, it);
      if (room && room.key === k) draw(room);
    } } });
  }
  /** 아직 서버에 없는 글이 있는지: 'wait' 보내는 중 · 'fail' 못 보낸 것만 · '' 없음 */
  function unsent() {
    const all = [...boxes.values()].flatMap(b => b.items);
    return all.some(x => x.state === 'wait') ? 'wait' : all.length ? 'fail' : '';
  }
  /** 서버 시각을 어림할 수 있게 (모르면 읽음 표시를 한 번 써서). 보고 있지 않은 방의 읽은 때는 올리지 않고 그냥 보내 봄: must = 그렇게 보냈다가 거절됨. 그때도 남의 안 읽은 글이 있으면 올리지 않음 */
  const clock = async (k, must) => {
    const tune = async () => { if ((viewing() === k && inSync(room)) || (must && await onlyMine(k))) await writeRead(k); };
    if (skew === null) await Promise.race([tune(), sleep(3000)]);
    return Date.now() + (skew || 0);
  };
  async function nextMid(k, must) {
    const mine = room && room.key === k ? [...room.msgs.keys()].filter(id => id.endsWith(`_${me}`)).map(id => +id.slice(0, 10)) : [];
    const now = Math.floor(await clock(k, must) / 1000), sec = Math.max(now, ...mine.concat(lastSec.get(k) || 0).map(s => s + 1).filter(s => s < now + 110)); // 훨씬 앞선 초는 기기 시계가 틀렸을 때의 것
    if (sec - now > 100) await sleep((sec - now - 60) * 1000);
    lastSec.set(k, sec);
    return `${sec}_${me}`;
  }
  /** 글 문서의 칸. 없는 칸은 뺌 */
  function docOf(it, now) {
    const { F } = FB;
    return { uid: me, at: F.serverTimestamp(), expireAt: F.Timestamp.fromMillis(Math.round(now + KEEP_DAYS * 864e5)), text: it.text, ...(it.pic ? { pic: { w: it.pic.w, h: it.pic.h, thumb: it.pic.thumb } } : {}), ...(it.re ? { re: it.re } : {}) };
  }
  function put(k, mid, it, now) {
    const { F, db } = FB, d = docOf(it, now);
    if (!it.pic) return F.setDoc(msgRef(k, mid), d);
    const b = F.writeBatch(db); // 사진 글: 글과 원본이 같이 있어야 규칙이 받음
    b.set(msgRef(k, mid), d);
    b.set(picRef(k, mid), { uid: d.uid, at: d.at, expireAt: d.expireAt, data: it.pic.data });
    return b.commit();
  }
  const same = (d, it) => d.uid === me && d.text === it.text && (d.re || '') === it.re && ((d.pic || {}).thumb || '') === (it.pic ? it.pic.thumb : '');
  /** 글 하나 보내기 → 'ok' | 'fail' | 'hold'(확인하지 못함). 답을 못 받은 id 는 서버에서 먼저 확인해서 두 번 생기지 않게 */
  async function deliver(k, it) {
    const g = gen;
    for (;;) {
      if (it.mid && it.unsure) {
        let d;
        try { d = await FB.F.getDocFromServer(msgRef(k, it.mid)); } catch (e) { if (e.code !== 'permission-denied') return 'hold'; return 'fail'; }
        if (g !== gen) return 'hold';
        it.unsure = false;
        if (d.exists()) {
          if (same(d.data(), it)) return 'ok';
          it.mid = ''; continue; // 같은 계정의 다른 기기가 그 초를 씀
        }
        if (++it.tries > 1) return 'fail';
        skew = null; lastSec.delete(k); // 어림한 시각이 틀렸을 수 있음
      }
      const mid = await nextMid(k, it.tries > 0);
      if (g !== gen) return 'hold';
      if (!navigator.onLine) return 'hold';
      it.mid = mid;
      try { await put(k, mid, it, Date.now() + (skew || 0)); return 'ok'; }
      catch (e) { if (g !== gen) return 'hold'; it.unsure = true; }
    }
  }
  window.addEventListener('online', () => { if (!on) return; [...boxes.keys()].forEach(pump); drawList(); if (room) { draw(room); drawTop(room); readSoon(room); } });
  window.addEventListener('offline', () => { if (!on) return; drawList(); if (room) { draw(room); drawTop(room); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden && on && room) flushRead(room); if (!document.hidden && on && room) { fit(); readSoon(room); window.TripAlerts?.clear?.(viewing()); } });

  /* ── 사진 ── */
  /** 고른 사진 → { w, h, data 원본, thumb 작은 그림 }. 화질 → 크기 순으로 낮춰 규칙의 글자 수 안에 (WebP, 못 만드는 브라우저는 JPEG) */
  async function shrinkPic(file) {
    const { src, W, H, done } = await decodeImage(file), cv = document.createElement('canvas'), ctx = cv.getContext('2d');
    try {
      const paint = side => {
        const s = Math.min(1, side / Math.max(W, H));
        cv.width = Math.max(1, Math.round(W * s)); cv.height = Math.max(1, Math.round(H * s));
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); // 투명 PNG 바탕
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(src, 0, 0, cv.width, cv.height);
      };
      const fitTo = (sides, qs, max) => {
        for (const side of sides) {
          paint(side);
          for (const q of qs) {
            let url = cv.toDataURL('image/webp', q);
            if (!url.startsWith('data:image/webp')) url = cv.toDataURL('image/jpeg', q);
            if (url.length <= max) return { url, w: cv.width, h: cv.height };
          }
        }
        throw new Error('사진이 너무 커서 줄이지 못했어요.');
      };
      const big = fitTo([PIC_SIDE, 1280, 1024, 720], [0.84, 0.74, 0.62], PIC_MAX);
      await sleep(0); // 화면이 멈추지 않게 한 번 쉼
      const small = fitTo([320, 240, 160, 96], [0.7, 0.55, 0.4], THUMB_MAX);
      return { w: big.w, h: big.h, data: big.url, thumb: small.url };
    } finally { cv.width = cv.height = 0; done(); }
  }
  let picJob = Promise.resolve(); // 한 장씩
  function addPics(r, files) {
    if (stopOf(r.key)) return;
    const list = r.pics;
    let over = 0, other = 0;
    for (const f of Array.from(files || [])) {
      if (!isImage(f)) other++;
      else if (list.length >= PICK_MAX) over++;
      else { const x = { key: `p${++seq}`, busy: true }; list.push(x); const file = holdFile(f); picJob = picJob.then(() => ready(list, x, file)); }
    }
    if (over) toast(`사진은 한 번에 ${PICK_MAX}장까지 보낼 수 있어요.`); else if (other) toast('사진 파일만 보낼 수 있어요.', { type: 'error' });
    keepDraft(r); drawPics(r);
    if (!coarse()) r.ta.focus();
  }
  async function ready(list, x, file) {
    try { if (list.includes(x)) Object.assign(x, await shrinkPic(await file), { busy: false }); }
    catch (e) {
      const i = list.indexOf(x); if (i < 0) return; // 그새 뺐거나 로그아웃함
      list.splice(i, 1); toast(e.message || '사진을 열 수 없어요.', { type: 'error', ms: 7000 });
    }
    if (room && room.pics === list) { keepDraft(room); drawPics(room); }
  }
  function drawPics(r) {
    const box = r.ov.querySelector('.ch-pics');
    box.hidden = !r.pics.length || !!stopOf(r.key);
    morphInner(box, r.pics.map((x, i) => `<div class="cmp-ph" data-key="${x.key}">${x.thumb ? `<img src="${esc(x.thumb)}" alt="보낼 사진 ${i + 1}">` : '<span class="spin" role="img" aria-label="사진을 준비하는 중"></span>'}<button type="button" class="rm" data-c="unpic" data-pk="${x.key}" aria-label="이 사진 빼기"><span>${icon('x')}</span></button></div>`).join(''));
    grow(r);
  }
  const fullKey = (k, mid) => `${k}/${mid}`;
  function keepFull(k, mid, data) {
    full.delete(fullKey(k, mid)); full.set(fullKey(k, mid), data);
    while (full.size > FULL_KEEP) full.delete(full.keys().next().value);
  }
  /** 크게 보기: 작은 그림을 흐리게 깔고 원본을 한 번 읽음 */
  async function viewPic(r, m) {
    if (!isTop(r)) return;
    const g = gen, k = r.key, name = m.uid === me ? '나' : who(k, m.uid).name;
    let data = m.item ? m.pic.data : full.get(fullKey(k, m.mid)) || '';
    const ov = openOverlay(`<div class="lb"><div class="lb-track"><div class="lb-slide"><img class="${data ? 'ok' : ''}" src="${esc(data || m.pic.thumb)}" alt="${esc(name)}의 사진"></div></div>
        <button class="lb-x" data-close aria-label="닫기">${icon('x')}</button>
        <button class="lb-save" data-save aria-label="이 사진 저장" ${data ? '' : 'hidden'}>${icon('download')}<span>저장</span></button>
        <div class="lb-who">${esc(name)}, ${esc(agoMs(m.at))}</div></div>`, { label: '사진 크게 보기', cls: 'full' });
    const save = ov.querySelector('[data-save]'), img = ov.querySelector('.lb-slide img');
    save.addEventListener('click', () => {
      const mime = data.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
      downloadFile(`${fileSafe(`${info(k).name}-${name}`)}.${mime === 'image/webp' ? 'webp' : 'jpg'}`, b64ToBlob(data.slice(data.indexOf(',') + 1), mime), mime);
      if (!IS_NATIVE) toast('사진을 저장했어요.');
    });
    if (data) return;
    let why = '사진을 불러올 수 없어요';
    try {
      const d = await FB.F.getDoc(picRef(k, m.mid));
      if (g !== gen) return;
      const v = d.exists() ? String(d.data().data || '') : '';
      if (THUMB_RE.test(v)) { data = v; keepFull(k, m.mid, v); }
    } catch (e) { if (e.code !== 'permission-denied') why = '사진을 불러오지 못했어요. 인터넷 연결을 확인해 주세요'; }
    if (!ov.isConnected) return;
    if (data) { img.src = data; img.classList.add('ok'); save.hidden = false; return; }
    img.closest('.lb-slide').classList.add('gone');
    img.insertAdjacentHTML('afterend', `<span class="gone-t" role="status">${icon('alert', 'sm')}${why}</span>`);
  }

  /* ── 메뉴 ── */
  /** 부르는 말: 이름을 모르거나 탈퇴한 사람에게는 ‘님’을 붙이지 않음 */
  const call = (k, uid) => { const p = who(k, uid); return p.st === 'ok' ? `${p.name}님` : p.st === 'gone' ? p.name : '이 사람'; };
  function setReply(r, mid) { r.re = mid; keepDraft(r); drawFoot(r); }
  function replyTo(r, m) {
    if (!m || m.pending || room !== r || !isTop(r) || stopOf(r.key) || blocked(m.uid)) return;
    setReply(r, m.mid);
    r.ta.focus();
  }
  async function msgMenu(r, m) {
    if (m.item || m.pending || !isTop(r)) return;
    const mine = m.uid === me, no = blocked(m.uid); if (no && !r.peek.has(m.mid)) return;
    const c = await pickMenu(mine ? '내 메시지' : `${call(r.key, m.uid)}의 메시지`, [
      stopOf(r.key) ? '' : menuRow('re', 'reply', '답장'), m.text ? menuRow('copy', 'copy', '복사') : '',
      mine || runs(r.key) ? menuRow('del', 'trash', '지우기', '', true) : '',
      mine || reported(r.key, m.mid) ? '' : menuRow('report', 'alert', '신고', '', true), mine || no ? '' : menuRow('block', 'user-x', '차단', '', true)].join(''));
    if (!c || room !== r) return;
    if (c === 're') { setReply(r, m.mid); r.ta.focus(); return; }
    if (c === 'copy') { copyPlain(m.text, '메시지를 복사했어요.'); return; }
    await sleep(340);
    if (room !== r) return;
    if (c === 'del') wipe(r, m);
    if (c === 'report') report(r.key, m);
    if (c === 'block') block(r.key, m.uid, m);
  }
  async function wipe(r, m) {
    if (!await confirmDialog({ title: '메시지를 지울까요?', message: '모두에게서 지워지고 되돌릴 수 없어요.', ok: '지우기', danger: true })) return;
    if (!await fbDo(() => {
      if (!m.pic) return FB.F.deleteDoc(msgRef(r.key, m.mid));
      const b = FB.F.writeBatch(FB.db); // 사진 글은 원본과 한 묶음으로만 지워짐
      b.delete(msgRef(r.key, m.mid)); b.delete(picRef(r.key, m.mid));
      return b.commit();
    }, '메시지를 지우지 못했어요')) return;
    if (room !== r) return;
    r.msgs.delete(m.mid); r.refs.set(m.mid, null); full.delete(fullKey(r.key, m.mid));
    if (r.re === m.mid) setReply(r, '');
    draw(r);
  }
  /** 답하는 글로: 읽어 둔 글에 없으면 옛 글을 더 읽어서 */
  async function goTo(r, mid) {
    for (let i = 0; i < 8 && !r.msgs.has(mid) && r.refs.get(mid) !== null; i++) {
      const x = r.refs.get(mid), list = sorted(r);
      if (!r.more || (x && list.length && x.at > list[0].at)) break;
      r.bottom = false;
      if (!await older(r)) break;
      if (room !== r) return;
    }
    const v = r.els.get(domKey.get(mid) || mid);
    if (!v) { toast(r.refs.get(mid) === null ? '지워진 글이에요.' : '메시지를 불러오지 못했어요.'); r.bottom = atBottom(r); return; }
    v.el.scrollIntoView({ block: 'center' });
    r.bottom = atBottom(r);
    v.el.tabIndex = -1; focusOn(v.el);
    v.el.classList.remove('hit'); void v.el.offsetWidth; v.el.classList.add('hit');
    setTimeout(() => v.el.classList.remove('hit'), 1600);
  }
  const HELP_ROWS = [
    ['comment', '위쪽 방 이름을 눌러 다른 방으로 옮겨도 앱을 열어 둔 동안은 쓰던 글이 방마다 남아요.'],
    ['reply', '말풍선을 오른쪽으로 밀거나 메시지 메뉴에서 답장을 눌러요. 답장 안의 인용문을 누르면 원래 글로 돌아가요.'],
    ['user-plus', '새 방을 누르면 친구와 그룹, 모임 멤버를 함께 골라 초대할 수 있어요.'],
    ['crown', `초대방에서는 방장이 사람을 더 초대할 수 있어요. 방장과 초대 중인 사람을 포함해 최대 ${ROOM_MAX}명이에요.`],
    ['users', '새로 들어온 멤버도 이전 메시지와 사진을 볼 수 있어요.'],
    ['clock', '메시지는 6개월 뒤 저절로 지워져요.'],
    ['trash', '모임의 주인과 관리자, 그룹의 운영진은 다른 사람의 메시지도 지울 수 있어요.'],
    ['bell', '기기 알림에는 메시지 내용과 보낸 사람이 나오지 않아요.'],
    ['alert', '메시지를 신고하면 운영자가 확인해요.'],
  ];
  async function roomMenu(r) {
    const k = r.key, al = window.TripAlerts, can = !!(al && al.muted && al.mute), off = can && al.muted(k);
    const custom = k[0] === 'r', x = idx.get(k);
    const people = custom ? menuRow('members', 'chat-members', `참여자 ${x.members.length}명`) +
      (hostOf(k) && x.members.length + x.waiting.length < ROOM_MAX ? menuRow('invite', 'user-plus', '이 방에 초대하기') : '') : '';
    const c = await pickMenu(info(k).name, people +
      (can ? menuRow('mute', off ? 'bell' : 'moon', off ? '이 방 알림 켜기' : '이 방 알림 끄기') : '') +
      menuRow('help', 'help', '대화 도움말') + (k[0] === 'd' ? menuRow('block', 'user-x', '차단', '', true) : '') +
      (custom ? menuRow('leave', 'logout', '대화방 나가기', '', true) : ''));
    if (!c) return;
    if (c === 'mute') { const ok = await al.mute(k, !off); toast(!ok ? '알림을 바꾸지 못했어요.' : off ? '이 방의 알림을 켰어요.' : '이 방의 알림을 껐어요.', ok ? { symbol: 'check' } : { type: 'error' }); drawList(); return; }
    await sleep(340);
    if (room !== r) return;
    if (c === 'members') showMembers(k);
    if (c === 'invite') pickMembers(k);
    if (c === 'leave') exitRoom(r);
    if (c === 'help') openOverlay(sheetShell('대화', `<div class="help-list">${helpRows(HELP_ROWS)}</div>`), { label: '대화 도움말', cls: 'help-ov' });
    if (c === 'block') block(k, idOf(k), sorted(r).filter(m => m.uid !== me && !m.pending).pop());
  }

  /* ── 신고 · 차단 ── */
  const repList = () => { const v = loadLS('chatrep', null); return v && v.uid === me && Array.isArray(v.ids) ? v.ids : []; };
  const reported = (k, mid) => repList().includes(`${reportRoom(k)}_${mid}`);
  const remember = (k, mid) => saveLS('chatrep', { uid: me, ids: [...new Set([...repList(), `${reportRoom(k)}_${mid}`])].slice(-300) });
  function report(k, m) {
    const ov = openOverlay(sheetShell('신고', `<form data-rep><p class="confirm-msg">운영자가 이 메시지를 확인해요. ${esc(call(k, m.uid))}에게는 알리지 않아요.</p>
      <p class="ch-rep">${esc(clip(brief(m), 120))}</p>
      <label class="field"><span class="f-label">까닭 (선택)</span><textarea name="why" rows="3" maxlength="200"></textarea></label></form>`,
      '<button class="btn ghost" data-close>취소</button><button class="btn danger solid" data-ok>신고</button>'), { label: '신고' });
    ov.querySelector('[data-ok]').addEventListener('click', async e => {
      const b = e.currentTarget, why = ov.querySelector('textarea').value.trim().slice(0, 200), { F, db } = FB, rm = reportRoom(k), g = gen;
      if (!navigator.onLine) { toast('인터넷에 연결된 뒤에 할 수 있어요.', { type: 'error' }); return; }
      b.disabled = true;
      let code = '';
      try {
        const now = Date.now() + (skew || 0);
        await F.setDoc(F.doc(db, 'reports', `${rm}_${m.mid}_${me}`), { by: me, at: F.serverTimestamp(), expireAt: F.Timestamp.fromMillis(Math.round(now + REPORT_DAYS * 864e5)), room: rm, mid: m.mid, uid: m.uid, text: m.text, pic: !!m.pic, why });
      } catch (x) { code = x.code || 'error'; }
      if (g !== gen) return;
      if (code && code !== 'permission-denied') { b.disabled = false; toast('신고하지 못했어요. 다시 해 주세요.', { type: 'error' }); return; }
      remember(k, m.mid);
      if (overlays.length && overlays[overlays.length - 1].el === ov) closeOverlay();
      if (code) toast('신고하지 못했어요. 이미 신고했거나 지워진 메시지예요.', { type: 'error', ms: 4500 }); else toast('신고했어요.', { symbol: 'check' });
    });
  }
  /** 차단(index.html 의 askBlock). m = 바로 이어서 신고할 수 있는 그 사람의 글: 1:1 방은 닫혀서 더는 고를 수 없음 */
  async function block(k, uid, m) {
    const g = gen;
    if (!navigator.onLine) { toast('인터넷에 연결된 뒤에 할 수 있어요.', { type: 'error' }); return; }
    await loadFriends({ force: true });
    if (g !== gen) return;
    if (!FR.friends) { toast('친구 목록을 불러오지 못했어요.', { type: 'error' }); return; }
    const name = call(k, uid);
    if (!await askBlock(uid, name, { shared: k[0] !== 'd' }) || g !== gen) return;
    const can = m && !reported(k, m.mid);
    toast(`${name}을 차단했어요. 친구 창에서 풀 수 있어요.`, { ms: can ? 8000 : 4000, symbol: 'check', ...(can ? { action: { label: '신고', fn: () => { if (g === gen) report(k, m); } } } : {}) });
  }

  /** 알림을 눌렀을 때 방을 찾는 데 쓰는 열쇠들: 목록과 색인을 받은 뒤 (길어도 6초) */
  async function roomKeys() {
    if (MODE !== 'live') return [];
    const end = Date.now() + 6000;
    let asked = false;
    // 앱이 꺼져 있을 때 온 초대는 기기에 저장된 이전 목록에 없다. 새 색인과 차단 목록까지 기다린다.
    while (Date.now() < end && !(on && (idxServer || (!navigator.onLine && idxReady)) && FB.tripsLoaded && CR.loaded && FR.friends && CR.blocks)) {
      if (on && !asked) { asked = true; loadFriends(); loadBlocks(); }
      await sleep(80);
    }
    if (!on) return [];
    return [...new Set([...S.data.여행.map(g => `g_${g.id}`), ...CR.list.map(c => `c_${c.id}`), ...(FR.friends || []).map(f => `d_${f.uid}`), ...idx.keys()])].filter(k => known(k) || invited(k));
  }

  window.TripChat = { open, openKey, roomKeys, viewing, unsent, drop, start, share };
  start();
})();
