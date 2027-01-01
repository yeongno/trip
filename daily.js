/* 일상. 기록과 찜 모두 원래의 피드 글 한 건이다. 사진·댓글·좋아요·공유 범위도 같은 글을 따른다. */
const DailyJournal = (() => {
  'use strict';
  const topics = ['영화', '전시', '공연', '책', '맛집', '일상', '정보'];
  // 한 기능은 같은 피드 글을 주제별로 모아 보는 창이다. 메뉴를 꺼도 기록은 유지된다.
  const shelves = {
    movie: { name: '영화', heading: '우리 영화관', art: '영화', topic: '장르', item: '영화 제목', base: '영화',
      tags: ['드라마', '로맨스', '코미디', '액션', '스릴러', 'SF', '애니메이션', '다큐멘터리'],
      modes: ['본 영화', '볼 영화'], add: '영화 추가', search: '제목, 감독, 출연',
      hint: '보고 싶은 영화와 관람평을 한곳에 모아요.', sample: '예: 여름의 끝',
      props: ['감독', '상영분', '개봉', '출연', '줄거리'] },
    recipe: { name: '요리', heading: '우리 레시피', art: '요리', topic: '식사', item: '요리 이름', base: '요리',
      tags: ['아침', '점심', '저녁', '브런치', '간식', '술안주', '야식', '디저트'],
      modes: ['레시피', '찜'], add: '레시피 추가', search: '요리 이름, 재료',
      hint: '끼니별로 정리하고 재료와 조리 순서를 체크해요.', sample: '예: 명란 오일 파스타',
      props: ['몇인분', '조리분', '재료', '조리법'] },
    workout: { name: '운동', heading: '우리 운동 일지', art: '운동', topic: '운동 종류', item: '운동 이름', base: '운동',
      tags: ['러닝', '걷기', '근력', '사이클', '수영', '요가', '필라테스', '등산'],
      modes: ['운동 기록', '계획'], add: '운동 추가', search: '운동 이름, 장소',
      hint: '운동한 시간과 거리를 달마다 모아 봐요.', sample: '예: 한강 저녁 러닝',
      props: ['운동분', '거리km', '세트수', '반복수', '중량kg', '운동법'] },
  };
  const isShelf = k => typeof k === 'string' && Object.hasOwn(shelves, k);
  const kind = r => isShelf(r?.기록종류) ? r.기록종류 : '';
  const fits = (r, k) => kind(r) ? kind(r) === k : postTopic(r) === shelves[k].base;
  const dataOf = (r, k = kind(r)) => Object.fromEntries((shelves[k]?.props || []).map(p => [p, r[p] || '']));
  // 여러 줄 칸과 글자 수. 숫자 칸의 최댓값은 limits
  const many = { 재료: 3000, 조리법: 3000, 운동법: 3000, 줄거리: 1000 };
  const spec = k => { const c = isShelf(k) && shelves[k]; return c ? { name: c.name, topic: c.topic, tags: c.tags.slice(), props: c.props.slice(), modes: c.modes.slice() } : null; };
  const presets = {
    plain: ['feed', 'share'], movie: ['movie', 'poll', 'feed', 'share'],
    recipe: ['recipe', 'prep', 'feed', 'share'], workout: ['workout', 'plan', 'feed'],
  };
  const setup = () => `<section class="jr-setup">
    <div class="jr-setup-h"><b>일상 템플릿</b><div data-kit-templates></div></div>
    <div class="jr-kits" role="group" aria-label="일상 템플릿">${Object.keys(presets).map(k =>
      `<button type="button" data-kit="${k}">${print(shelves[k]?.art || '일상')}${shelves[k]?.name || '기본'}</button>`).join('')}</div>
    <p class="jr-hint" data-kit-hint aria-live="polite"></p>
    <div class="jr-kit-summary"><span data-kit-summary></span><button type="button" data-kit-edit aria-expanded="false">메뉴 편집</button></div>
    <div class="jr-options" data-kit-items hidden>${kindModules('daily').map(k =>
      `<button type="button" data-kit-mod="${k}">${icon(MODULES[k].icon)}${esc(modLabel(k, {kind:'daily'}))}${icon('check')}</button>`).join('')}</div>
    <input type="hidden" data-kit-value>
  </section>`;
  function bindSetup(form, initial) {
    const box = form.querySelector('.jr-setup'), items = box.querySelector('[data-kit-items]');
    const name = form.querySelector('[name="이름"]'), memo = form.querySelector('[name="메모"]');
    let preset = initial ? '' : 'plain', template = initial, mods = (template?.modules || presets.plain).slice();
    const draw = () => {
      for (const b of box.querySelectorAll('[data-kit]')) b.setAttribute('aria-pressed', String(preset === b.dataset.kit));
      for (const b of items.querySelectorAll('button')) {
        const on = mods.includes(b.dataset.kitMod);
        b.setAttribute('aria-pressed', String(on));
        b.disabled = on && mods.length === 1;
      }
      if (name) name.placeholder = {movie:'예: 금요일 영화관', recipe:'예: 우리 집 식탁', workout:'예: 둘이서 한강 러닝'}[preset] || '예: 우리의 문화생활';
      if (memo) memo.placeholder = {movie:'둘이 본 영화와 다음에 볼 작품', recipe:'자주 먹는 메뉴와 요리 팁', workout:'같이 운동한 날과 다음 목표'}[preset] || '함께 본 영화와 가 보고 싶은 전시';
      const choice = box.querySelector('select');
      if (choice) choice.value = template?.id || '';
      box.querySelector('[data-kit-hint]').textContent = template
        ? [template.name, name && tplCount(template)].filter(Boolean).join(' · ')
        : shelves[preset]?.hint || '오늘의 이야기와 다음에 함께할 일을 담아요.';
      box.querySelector('[data-kit-summary]').textContent = ['기록장', ...mods.map(k => modLabel(k, {kind:'daily'}))].join(' · ');
      box.querySelector('[data-kit-value]').value = JSON.stringify([template?.id || '', mods]);
    };
    const myTemplates = list => {
      const saved = list.filter(t => t.kind === 'daily');
      if (!saved.length) return;
      box.querySelector('[data-kit-templates]').innerHTML = `<label class="jr-mine">내 템플릿 ${icon('chev', 'sm')}<select aria-label="내 일상 템플릿">${option('', '내 템플릿', '')}${saved.map(t => option(t.id, t.name, template?.id)).join('')}</select></label>`;
      box.querySelector('select').addEventListener('change', e => {
        template = saved.find(t => t.id === e.target.value) || null;
        preset = template ? '' : 'plain';
        mods = (template?.modules || presets.plain).slice(); draw();
      });
    };
    draw();
    if (TPL.list) myTemplates(TPL.list);
    else loadTemplates().then(list => { if (box.isConnected) myTemplates(list); });
    box.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      if ('kitEdit' in b.dataset) {
        items.hidden = !items.hidden;
        b.setAttribute('aria-expanded', String(!items.hidden));
        b.textContent = items.hidden ? '메뉴 편집' : '편집 완료';
      } else if (b.dataset.kit) {
        template = null; preset = b.dataset.kit; mods = presets[preset].slice();
      } else if (b.dataset.kitMod) {
        const key = b.dataset.kitMod, on = mods.includes(key);
        mods = kindModules('daily').filter(k => k === key ? !on : mods.includes(k));
      }
      draw();
    });
    return {
      get modules() { return mods.slice(); },
      get template() { return template; },
      get bar() { return (template?.bar.length ? template.bar : mods).filter(k => mods.includes(k)).slice(0, 4); },
    };
  }

  // 이미 함께 쓰는 일상에는 메뉴 구성만 적용한다. 내 템플릿의 할 일과 일정도 가져오지 않는다.
  function pickMenus(g) {
    const current = buildTemplate(g, '현재 메뉴', false);
    const foot = '<button type="button" class="btn ghost" data-close>취소</button><button type="button" class="btn primary" data-kit-apply>메뉴 적용</button>';
    const ov = openOverlay(sheetShell('일상 메뉴 불러오기', setup() + '<p class="jr-origin">모든 멤버의 메뉴가 바뀌어요. 기존 기록은 남고 템플릿의 일정이나 할 일은 가져오지 않아요.</p>', foot), { label: '일상 메뉴 불러오기' });
    const kit = bindSetup(ov, current);
    ov.querySelector('[data-kit-apply]').addEventListener('click', () => {
      const t = groupById(g.id);
      if (!t || !canManage(t) || !isDaily(t)) { closeOverlay(); return; }
      const changes = { modules: kit.modules, bar: kit.bar };
      closeOverlay();
      if (MODE === 'live') fbTrack(FB.F.updateDoc(tripRef(t.id), changes), { label: '일상 메뉴를 저장' });
      else updateRow('여행', t.id, changes);
    });
  }
  const wish = r => r?.보관 === '찜';
  const stars = r => /^[1-5]$/.test(r?.별점) ? Number(r.별점) : 0;
  const validDay = v => !!pd(v) && ymd(pd(v)) === v;
  const day = r => !wish(r) && validDay(r.기록일) ? r.기록일 : ymd(new Date(timeOf(r.작성시각)));
  const monthText = v => `${v.slice(0, 4)}년 ${Number(v.slice(5))}월`;
  const title = r => r.제목 || clip(r.본문, 55) || '사진 기록';
  const state = { key: '', mode: 'log', text: '', topic: '', month: '', day: '' };
  function reset(mode = 'log', shelf = isShelf(S.tab) ? S.tab : '') {
    Object.assign(state, { key: S.trip, shelf, mode, text: '', topic: '', month: '', day: ymd(new Date()) });
  }

  // 일상 템플릿과 사진이 없는 기록은 index.html의 그림을 함께 쓴다.
  const covers = { 영화:'cinema', 요리:'kitchen', 운동:'strength', 일상:'diary', 전시:'art', 공연:'vinyl', 책:'book', 맛집:'bowl', 정보:'note' };
  const artMap = {
    movie: { 드라마:'night', 로맨스:'pass', 코미디:'pop', 액션:'bolt', 스릴러:'mystery', SF:'saturn', 애니메이션:'motion', 다큐멘터리:'camera' },
    recipe: { 아침:'salad', 점심:'lunch', 저녁:'dinner', 브런치:'toast', 간식:'snack', 술안주:'pan', 야식:'bowl', 디저트:'cake' },
    workout: { 러닝:'shoe', 걷기:'walk', 근력:'strength', 사이클:'cycle', 수영:'swim', 요가:'lotus', 필라테스:'mat', 등산:'trail' },
  };
  const tile = name => `<svg class="jr-print" aria-hidden="true" viewBox="0 0 78 78"><use href="#journal-${name}"/></svg>`;
  const print = topic => tile(Object.hasOwn(covers, topic) ? covers[topic] : 'note');
  function artwork(r, topic) {
    const k = kind(r), map = artMap[k];
    if (map && Object.hasOwn(map, topic)) return tile(map[topic]);
    if (!k && topic === '일상') return tile('photo');
    return print(shelves[k]?.art || topic);
  }
  function thumb(p) {
    return p && (PHOTO_URL.get(p.id) || (/^data:image\/(jpeg|webp|png);base64,/.test(p.t) ? p.t : ''));
  }
  const photo = p => `<img data-pid="${esc(p.id)}" class="${PHOTO_URL.has(p.id) ? 'ok' : ''}" src="${esc(thumb(p))}" alt="" decoding="async" loading="lazy">`;
  /* 레시피 사이트의 사진. 받아 두지 않고 적어 둔 https 주소를 그대로 부른다. 원문 링크가 없는 기록에는 보이지 않고, 못 불러온 것은 자리째 뺀다. */
  const dead = new Set(), came = new Set();
  addEventListener('online', () => dead.clear());
  document.addEventListener('error', e => {
    const img = e.target;
    if (img.tagName !== 'IMG' || !('site' in img.dataset)) return;
    dead.add(img.src);
    release(img.src);
    (img.closest('.jr-open') || img.closest('.jr-photo') || img).remove();
  }, true);
  document.addEventListener('load', e => { if (e.target.tagName === 'IMG' && 'site' in e.target.dataset) release(e.target.src); }, true);
  const shown = u => { const p = sitePic(u); return dead.has(p) ? '' : p; };
  const siteImg = (u, alt, after = '') => `<img data-site referrerpolicy="no-referrer" loading="lazy" decoding="async" ${after ? `data-after="${esc(after)}" data-src` : 'src'}="${esc(u)}" alt="${esc(alt)}">`;
  // 순서 사진은 대표 사진이 온 뒤에 부른다. 느린 회선에서 맨 위의 큰 사진이 맨 나중에 뜨지 않게. 대표 사진이 늦거나 화면 밖이면 4초 뒤에.
  function release(u) {
    came.add(u);
    document.querySelectorAll('img[data-after]').forEach(img => {
      if (img.dataset.after !== u) return;
      img.src = img.dataset.src;
      img.removeAttribute('data-after'); img.removeAttribute('data-src');
    });
  }
  // 대표 사진. 직접 올린 사진이 있으면 그 사진이 먼저다.
  const heroPic = r => safeLink(r.링크) && !photosOf(r).length ? shown(r.사진주소) : '';
  function hero(r, { credit = true } = {}) {
    const u = heroPic(r);
    return u ? `<span class="jr-guide jr-photo">${siteImg(u, r.제목 ? `${clip(r.제목, 60)} 사진` : '완성 사진')}${credit ? `<small>${esc(host(safeLink(r.링크)))}</small>` : ''}</span>` : '';
  }
  // 피드의 글. 누르면 기록을 여는 것은 그 모임 안에서만(모아 보기는 카드 전체가 버튼이다)
  const cover = (r, open = true) => { const h = hero(r); return h && (open ? `<button class="jr-open" tabindex="-1" aria-hidden="true" data-jr="detail" data-id="${esc(r.id)}">${h}</button>` : `<div class="jr-open">${h}</div>`); };
  function face(r, more = '') {
    const p = photosOf(r)[0], site = heroPic(r);
    return `<span class="jr-thumb">${thumb(p) ? photo(p) : artwork(r, postTopic(r) || '일상') + (site && siteImg(site, ''))}${more}</span>`;
  }
  function rating(r) {
    return !wish(r) && stars(r) ? `<span class="jr-rate" aria-label="별점 ${stars(r)}점">${icon('star')}${stars(r)}<span class="sr">점</span></span>` : '';
  }
  function row(r, count, dated = true) {
    const tp = postTopic(r) || '일상', d = day(r);
    const sub = [...measurements(r), r.장소, kind(r) === 'movie' && r.출연, (r.재료 || steps(r.운동법).join('\n')).split('\n').join(', '), r.제목 && clip(r.본문, 110) || linkLabel(safeLink(r.링크))].filter(Boolean).join(' · ');
    return `<button class="jr-row" data-key="jr-${esc(r.id)}" data-jr="detail" data-id="${esc(r.id)}">
      ${face(r)}
      <span class="jr-copy"><span class="jr-over"><span>${esc(tp)}</span>${rating(r)}${dated ? `<time datetime="${d}">${md(d, false)}</time>` : ''}</span>
      <b>${esc(title(r))}</b>${sub ? `<span class="jr-sub">${esc(sub)}</span>` : ''}
      <span class="jr-by">${esc(r.작성자 || '멤버')}${count ? `<span>댓글 ${count}</span>` : ''}</span></span></button>`;
  }
  const active = (s, choices) => choices.includes(s) ? s : '';
  const option = (v, t, chosen) => `<option value="${esc(v)}"${chosen === v ? ' selected' : ''}>${esc(t)}</option>`;
  function select(key, label, choices, text = v => v) {
    const value = state[key];
    return `<label data-key="choices-${key}-${esc(JSON.stringify([choices,value]))}" class="jr-pick${value ? ' active' : ''}"><span>${esc(value ? text(value) : label)}</span>${icon('chev')}<select aria-label="${label}" data-jr-filter="${key}">${option('', label, value)}${choices.map(v => option(v, text(v), value)).join('')}</select></label>`;
  }
  function matching(items) {
    const q = norm(state.text);
    return items.filter(r => (!state.topic || (postTopic(r) || '일상') === state.topic)
      && (!state.month || day(r).startsWith(state.month))
      && (!q || norm([r.제목, r.본문, r.장소, r.링크, r.작성자, postTopic(r), shelves[kind(r)]?.name, ...Object.values(dataOf(r)), day(r)].join(' ')).includes(q)));
  }
  const canUse = (g, mod) => !!g && hasMod(g, mod) && canEdit(g, mod);
  const candidates = items => [...new Set(items.map(r => clip(title(r), 40)))].slice(0, 20);
  function replies() {
    const counts = new Map();
    for (const c of rowsOf('댓글')) counts.set(c.글id, (counts.get(c.글id) || 0) + 1);
    return counts;
  }
  function results(items) {
    const list = matching(items);
    if (!list.length) return '<div class="jr-none" role="status"><b>맞는 항목이 없어요</b><button class="btn text" data-jr="reset">검색 조건 지우기</button></div>';
    const counts = replies(), months = new Map();
    for (const r of list) {
      const m = day(r).slice(0, 7);
      if (!months.has(m)) months.set(m, []);
      months.get(m).push(r);
    }
    const films = state.shelf === 'movie' && state.mode === 'wish' && canUse(curTrip(), 'poll') ? candidates(list) : [];
    const poll = films.length > 1 ? `<button class="btn ghost jr-bridge" data-jr="poll">${icon('vote', 'sm')}찜한 영화 ${films.length}편으로 투표 만들기</button>` : '';
    return poll + [...months.keys()].sort().reverse().map(m => {
      const rows = months.get(m).sort((a, b) => day(b).localeCompare(day(a)));
      return `<section class="jr-month" data-key="month-${m}"><h3>${monthText(m)}<small>${rows.length}개</small></h3>${rows.map(r => row(r, counts.get(r.id))).join('')}</section>`;
    }).join('');
  }
  // 달력에는 기록만 놓는다. 찜과 계획에는 날짜가 없다.
  function calendar(logs, add, ups) {
    const today = ymd(new Date()), month = state.day.slice(0, 7), first = pd(month + '-01'), days = new Map();
    for (const r of logs) if (day(r).startsWith(month)) days.set(day(r), [...(days.get(day(r)) || []), r]);
    const cell = (_, i) => {
      const d = `${month}-${String(i + 1).padStart(2, '0')}`, list = days.get(d) || [];
      const top = list.find(r => thumb(photosOf(r)[0]) || heroPic(r)) || list[0];
      return `<button data-key="jr-d-${d}" data-jr="day" data-jr-day="${d}" aria-pressed="${d === state.day}"${d === today ? ' aria-current="date"' : ''} aria-label="${md(d)}${list.length ? `, 기록 ${list.length}개` : ''}">
        <span class="jr-num">${i + 1}</span>${top ? face(top, list.length > 1 ? `<span class="jr-more">${list.length}</span>` : '') : ''}</button>`;
    };
    const picked = days.get(state.day) || [], counts = picked.length ? replies() : null;
    const sending = on => ups.filter(u => ((u.journal?.기록일 || ymd(new Date(timeOf(u.created)))) === state.day) === on).map(upHTML).join(''), here = sending(true);
    return `<section class="jr-cal" data-key="jr-cal" aria-label="기록 달력">
      <div class="jr-cal-h"><h3 aria-live="polite">${monthText(month)}</h3><span>${state.day === today ? '' : '<button class="btn text sm" data-jr="today">오늘</button>'}</span>
        <button class="ib" data-jr="prev" aria-label="지난달">${icon('chev')}</button><button class="ib" data-jr="next" aria-label="다음 달">${icon('chev')}</button></div>
      <div class="jr-week" aria-hidden="true">${WD.map(w => `<span>${w}</span>`).join('')}</div>
      <div class="jr-grid" data-key="jr-grid-${month}">${'<span></span>'.repeat(first.getDay())}${Array.from({ length: new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate() }, cell).join('')}</div>
      </section>
      <section class="jr-month jr-day" data-key="jr-day"><div class="jr-day-h"><h3>${md(state.day)}${picked.length ? `<small>${picked.length}개</small>` : ''}</h3>${add}</div>
      ${here}${picked.length ? picked.map(r => row(r, counts.get(r.id), false)).join('') : here ? '' : '<p>이날 남긴 기록이 없어요</p>'}${sending(false)}</section>`;
  }
  // 작은 화면에서는 고른 날의 기록이 탭바 밑이라, 누른 칸이 보이는 만큼만 올린다.
  function showDay(d) {
    const bar = $('#tabbar'), foot = bar.hidden ? innerHeight : bar.getBoundingClientRect().top;
    const box = $('#view .jr-day').getBoundingClientRect(), cell = $(`#view [data-jr-day="${d}"]`).getBoundingClientRect();
    const by = Math.min(Math.min(box.bottom, box.top + 180) + 8 - foot, cell.top - $('#top').getBoundingClientRect().bottom - 8);
    if (by > 0) window.scrollBy({ top: by, behavior: RM.matches ? 'auto' : 'smooth' });
  }
  // 달을 넘기면 그 달의 마지막 기록을 펼친다. 기록이 없는 달은 1일, 이번 달은 오늘.
  function turnMonth(step) {
    const d = pd(state.day), month = ymd(new Date(d.getFullYear(), d.getMonth() + step, 1)).slice(0, 7), today = ymd(new Date());
    state.day = today.startsWith(month) ? today : entries(state.shelf).logs.map(day).filter(v => v.startsWith(month)).sort().pop() || month + '-01';
  }
  function measurements(r) {
    const unit = (n, s) => n ? n + s : '';
    switch (kind(r)) {
      case 'movie': return [unit(r.감독, ' 감독'), unit(r.개봉, '년'), unit(r.상영분, '분')];
      case 'recipe': return [unit(r.몇인분, '인분'), unit(r.조리분, '분')];
      case 'workout': return [unit(r.운동분, '분'), unit(r.거리km, ' km'), unit(r.중량kg, ' kg'), [unit(r.세트수, '세트'), unit(r.반복수, '회')].filter(Boolean).join(' × ')];
      default: return [];
    }
  }
  const sumOf = (rows, key) => Math.round(rows.reduce((n, r) => n + (Number(r[key]) || 0), 0) * 100) / 100;
  function shelfHeader(k, logs, wants) {
    const now = ymd(new Date()).slice(0, 7), open = state.mode === 'cal' ? state.day.slice(0, 7) : '';
    const cfg = shelves[k], chosen = open === now ? '' : open || state.month, month = chosen || now;
    const recent = logs.filter(r => day(r).startsWith(month));
    const rated = logs.filter(stars);
    const quick = k === 'recipe' ? logs.filter(r => +r.조리분 > 0 && +r.조리분 <= 20).length : 0;
    const stats = k === 'movie'
      ? [`${logs.length}편 관람`, rated.length && `평균 ${(sumOf(rated, '별점') / rated.length).toFixed(1)}점`, `찜 ${wants.length}편`]
      : k === 'recipe'
        ? [`레시피 ${logs.length}개`, `찜 ${wants.length}개`, quick && `20분 이내 ${quick}개`]
        : [`${chosen ? monthText(month) : '이번 달'} ${recent.length}회`, `${sumOf(recent, '운동분')}분`, `${sumOf(recent, '거리km')} km`];
    return `<header data-key="jr-${k}" class="jr-shelf js-${k}">${print(cfg.art)}<div>
      <h2>${cfg.heading}</h2><p>${logs.length || wants.length ? stats.filter(Boolean).map(esc).join(' · ') : cfg.hint}</p></div></header>`;
  }
  const filterBar = (cfg, cats) => {
    const order = [...new Set([...cfg.tags.filter(v => cats.includes(v)), ...cats])];
    return `<div class="jr-chips" role="group" aria-label="${cfg.topic} 필터" data-key="jr-chips">${['', ...order].map(tag =>
      `<button data-jr="topic" data-jr-tag="${esc(tag)}" aria-pressed="${tag === state.topic}">${esc(tag || '전체')}</button>`).join('')}</div>`;
  };
  function entries(k) {
    const posts = feedPosts().filter(r => !k || fits(r, k)), logs = posts.filter(r => !wish(r));
    // 다른 멤버가 쓴 찜은 원문을 덮어쓰지 않는다. 연결된 기록을 지우면 찜에 다시 나타난다.
    const done = new Set(logs.map(r => r.이은찜).filter(Boolean));
    return { logs, wants: posts.filter(r => wish(r) && !done.has(r.id)) };
  }
  function home(g, k = '') {
    if (state.key !== S.trip || state.shelf !== k) reset('log', k);
    const cfg = shelves[k], { logs, wants } = entries(k), later = state.mode === 'wish', cal = state.mode === 'cal';
    const items = later ? wants : logs, can = canEdit(g, 'feed'), draft = DRAFTS.has(g.여행);
    const months = [...new Set(items.map(r => day(r).slice(0, 7)))].sort().reverse();
    const cats = [...new Set(items.map(r => postTopic(r) || '일상'))];
    state.month = active(state.month, months); state.topic = active(state.topic, cats);
    const names = cfg?.modes || ['기록', '찜'];
    const addLabel = later ? k === 'workout' ? '계획 추가' : '찜하기' : cfg?.add || '기록 추가';
    const add = can ? `<button class="btn primary sm" data-action="compose" data-mode="${later ? 'wish' : 'log'}"${cal ? ` data-jr-day="${state.day}"` : ''}>${draft ? '이어 쓰기' : addLabel}</button>` : '';
    const toggle = (key, text, n) => `<button data-jr="${key}" aria-pressed="${state.mode === key}">${text}<span>${n}</span></button>`;
    const features = modulesOf(g).filter(isShelf);
    const focus = k || (features.length === 1 ? features[0] : '');
    const prompt = focus ? { movie: later ? '다음에 같이 볼 영화를 찜해 두세요.' : '함께 본 첫 영화에 별점을 남겨 보세요.',
      recipe: later ? '다음에 만들어 볼 요리를 담아 두세요.' : '자주 만드는 요리를 재료와 함께 적어 보세요.',
      workout: later ? '다음에 할 운동과 목표를 적어 두세요.' : '산책부터 시작해도 좋아요. 오늘 얼마나 걸었나요?' }[focus]
      : later ? '보고 싶은 영화나 가 보고 싶은 곳을 담아 두세요.' : '함께 본 영화, 오늘의 사진이나 유용한 링크를 남겨 보세요.';
    const samples = focus === 'recipe' ? ['브런치', '저녁', '간식'] : focus === 'movie' ? ['코미디', '영화', '로맨스'] : focus === 'workout' ? ['러닝', '근력', '걷기'] : later ? ['전시', '책', '맛집'] : ['일상', '영화', '공연'];
    const empty = `<div class="jr-none jr-first">${cfg ? '' : `<div class="jr-collage">${samples.map(topic => artwork({기록종류: focus}, topic)).join('')}</div>`}
       <b>${later ? k === 'workout' ? '아직 운동 계획이 없어요' : '찜한 항목이 없어요' : '아직 기록이 없어요'}</b>
       <p>${can ? prompt : '멤버들이 남긴 글이 여기에 모여요.'}</p>${add}</div>`;
    const ups = [...UP.values()].filter(u => u.trip === S.trip && (!cfg || kind(u.journal) === k)), uploads = cal ? '' : ups.map(upHTML).join('');
    const cover = cfg ? shelfHeader(k, logs, wants) : `<section class="jr-hero" data-key="jr-cover">
      <div class="jr-scene">${groupArt(g)}${canEdit(g, 'info') ? `<button class="hero-camera" data-action="group-art" aria-label="표지 바꾸기">${icon('camera')}</button>` : ''}</div>
      <div class="jr-stub"><span>${esc(g.circle && circleNameOf(g) || '일상')}</span><h2>${esc(g.이름)}</h2>${heroPeople(g)}</div>
      </section>${g.메모 ? `<p data-key="jr-memo" class="jr-memo">${linkify(g.메모)}</p>` : ''}`;
    const search = cfg?.search || (later ? '찜 검색' : '기록 검색');
    return `${cover}<div class="jr-nav" data-key="jr-nav"><div role="group" aria-label="기록장 보기">${toggle('log', names[0], logs.length)}${toggle('wish', names[1], wants.length)}<button data-jr="cal" aria-pressed="${cal}">달력</button></div>${items.length && !cal ? add : ''}</div>
      ${uploads}${cal ? calendar(logs, add, ups) : items.length ? `<div class="jr-tools" data-key="jr-tools-${k}"><label class="jr-search">${icon('search')}<input type="search" autocomplete="off" maxlength="100" data-jr-filter="text" aria-label="${cfg ? search + ' 검색' : '제목, 장소, 내용 검색'}" placeholder="${search}" value="${esc(state.text)}"></label>
        ${cfg ? '' : select('topic', '주제', cats)}${select('month', '연월', months, monthText)}</div>
        ${cfg && cats.length ? filterBar(cfg, cats) : ''}
        <div data-key="jr-list" class="jr-list">${results(items)}</div>` : uploads ? '' : empty}`;
  }

  // 검색 중 한글 조합과 커서는 유지하고, 선택지 목록이 달라진 select만 새로 만든다.
  function filter(e) {
    const key = e.target.dataset?.jrFilter;
    if (!['text','topic','month'].includes(key) || !e.target.closest('#view .jr-tools')) return;
    if (state[key] === e.target.value) return;
    state[key] = e.target.value;
    render();
  }
  document.addEventListener('input', filter);
  document.addEventListener('change', filter);
  document.addEventListener('click', e => {
    const b = e.target.closest('#view [data-jr]');
    if (!b || !curTrip()) return;
    const k = b.dataset.jr;
    if (k === 'detail') { openComments(b.dataset.id, true); return; }
    if (!isDaily(curTrip()) && !isShelf(S.tab)) return;
    if (k === 'poll') {
      if (S.tab !== 'movie' || !canUse(curTrip(), 'poll')) return;
      const choices = candidates(matching(entries('movie').wants));
      if (choices.length >= 2) openPollForm({ kind: '선택', 질문: '다음에 어떤 영화를 볼까요?', 선택지: choices });
      return;
    }
    if (k === 'topic') {
      state.topic = state.topic === b.dataset.jrTag ? '' : b.dataset.jrTag;
      render(); return;
    }
    if (['day', 'today', 'prev', 'next'].includes(k)) {
      if (k === 'day') state.day = b.dataset.jrDay;
      else if (k === 'today') state.day = ymd(new Date());
      else turnMonth(k === 'next' ? 1 : -1);
      render();
      if (k === 'day') showDay(b.dataset.jrDay);
      if (k === 'today') $('#view .jr-grid [aria-pressed=true]')?.focus({ preventScroll: true });
      return;
    }
    if (k !== 'reset' && k === state.mode) return;
    reset(k === 'reset' ? state.mode : k);
    render();
    const field = $('#view .jr-search input');
    if (field) { field.value = ''; if (k === 'reset') field.focus(); }
  });

  const host = u => new URL(u).hostname.replace(/^www\./, '');
  const origin = (r, u) => `<a class="jr-src" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${icon('link')}<span><b>${esc(host(u))}</b><small>${kind(r) ? '원문 열기' : '링크 열기'}</small></span>${icon('chev')}</a>`;
  function postHead(r, full = false) {
    const url = safeLink(r.링크);
    const meta = [wish(r) ? '찜' : '', !wish(r) && validDay(r.기록일) ? rangeText(r.기록일) : '', ...measurements(r), r.장소].filter(Boolean);
    return `<div class="jr-head"><b>${esc(title(r))}</b>
      <div>${meta.map(v => `<span>${esc(v)}</span>`).join('')}${rating(r)}</div>
      ${url ? full ? `<div class="jr-from">${hero(r, { credit: false })}${origin(r, url)}</div>` : linkBtn(url) : ''}</div>`;
  }
  function detail(r) {
    const ph = photosOf(r), id = esc(r.id), own = isMine(r);
    const can = canEdit(curTrip(), 'feed');
    const edit = can && own && !(wideNow(r, curTrip()) && wideLeft(r, curTrip()));
    const counterpart = wish(r) ? rowsOf('피드').find(p => !wish(p) && p.이은찜 === r.id)
      : r.이은찜 && rowsOf('피드').find(p => p.id === r.이은찜 && wish(p));
    const shopping = kind(r) === 'recipe' && lines(r.재료).length && canUse(curTrip(), 'prep')
      ? `<button class="btn ghost jr-bridge" data-x-shop>${icon('check-square', 'sm')}체크 안 한 재료로 장보기 목록 만들기</button>` : '';
    const plan = kind(r) === 'workout' && wish(r) && !counterpart && canUse(curTrip(), 'plan')
      ? `<button class="btn ghost jr-bridge" data-x-plan>${icon('calendar', 'sm')}운동 일정 잡기</button>` : '';
    const main = cooking(r, shopping);
    const action = counterpart ? `<button class="btn ghost sm" data-x-go="${esc(counterpart.id)}">${wish(r) ? '이어 쓴 기록 보기' : '원래 찜 보기'}</button>`
      : wish(r) && (edit || (!own && can)) ? '<button class="btn primary sm" data-x-finish>기록 남기기</button>' : '';
    return `<article class="jr-detail" data-key="read-${id}">
       <div class="jr-author">${rowFace(r, r.작성자, 'sm')}<span>${esc(r.작성자)}</span><span>${esc(postTopic(r) || '일상')}</span>${wideNow(r, curTrip()) ? wideTag() : ''}</div>
       ${postHead(r, true)}
       ${ph.length ? `<div class="jr-pics">${ph.map((p, i) => `<button data-x-img="${i}" aria-label="사진 ${i + 1} 크게 보기">${thumb(p) ? photo(p) : icon('image')}</button>`).join('')}</div>` : ''}
       ${main}${plan}${r.본문 ? `${main ? `<h4>${kind(r) === 'movie' ? '감상' : '메모'}</h4>` : ''}<p>${linkify(r.본문)}</p>` : ''}${also(r)}
       <div class="jr-acts"><button class="ab like" data-x-like aria-pressed="${likedByMe(r)}" aria-label="좋아요 ${likeNames(r).length}개">${icon('heart')}${likeNames(r).length || ''}</button>
         ${edit ? '<button class="btn text sm" data-x-edit>수정</button>' : ''}
         ${own || canModerate() || (wideNow(r, curTrip()) && isCircleRun(circleById(r.폭))) ? `<button class="ib" data-x-menu aria-label="기록 메뉴">${icon('more')}</button>` : ''}${action}</div>
       </article><h4 class="jr-replies">댓글 ${commentsOf(r.id).length}</h4>`;
  }
  function bindDetail(ov, get) {
    ov.addEventListener('click', e => {
      const b = e.target.closest('.jr-detail button'), r = get();
      if (!b || !r) return;
      const d = b.dataset;
      if ('xImg' in d) return openLightbox(r.id, Number(d.xImg));
      if ('xLike' in d) return toggleLike(r.id);
      if ('xShop' in d && kind(r) === 'recipe' && canUse(curTrip(), 'prep')) {
        const done = new Set([...ov.querySelectorAll('.jr-ings input:checked')].map(x => +x.dataset.i));
        const items = lines(r.재료).filter((v, i) => !done.has(i) && !splitAmount(v).head);
        if (!items.length) return toast('이미 재료를 모두 확인했어요.');
        const base = cleanGroup(`장보기 · ${title(r)}`), names = groupNames();
        let name = base;
        for (let i = 2; names.includes(name); ++i) name = `${cleanGroup(base.slice(0, 29 - String(i).length))} ${i}`; // 번호까지 30자
        return openGroupForm({ name, items });
      }
      if ('xPlan' in d && kind(r) === 'workout' && canUse(curTrip(), 'plan')) {
        return openForm('일정', null, { 제목: title(r), 장소: r.장소 || '', 메모: [measurements(r).filter(Boolean).join(' · '), ...steps(r.운동법)].filter(Boolean).join('\n') });
      }
      if ('xGo' in d) { closeOverlay(); setTimeout(() => openComments(d.xGo, true), 330); return; }
      if ('xMenu' in d) return openPostMenu(r.id);
      if (!canEdit(curTrip(), 'feed')) return;
      if ('xEdit' in d && isMine(r)) return openCompose(r.id);
      if (!('xFinish' in d) || !wish(r)) return;
      if (isMine(r)) return openCompose(r.id, { complete: true });
      if (DRAFTS.has(S.trip)) return toast('쓰던 기록을 먼저 마무리해 주세요.');
      openCompose('', { source: r });
    });
  }

  /* GUIDE-CORE: 재료와 순서의 글을 나누는 계산만. 화면도 전역 값도 보지 않는다(tests/text.test.mjs). */
  const lines = s => [].concat(s ?? []).join('\n').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  // 순서에는 번호를 따로 붙인다. 적을 때 이미 붙인 번호는 화면에서만 뗀다(‘1.5컵’은 그대로).
  const steps = s => lines(s).map(x => x.replace(/^(?:\(?\d{1,2}[.)](?!\d)\s*|\d{1,2}단계[.:)]\s*|step\s*\d{1,2}\s*[.:)]\s*|[\u2460-\u2473]\s*|[-*•]\s+)/i, '') || x);
  const stepKey = { recipe: '조리법', workout: '운동법' };

  // 재료 한 줄 → 이름과 글 끝의 양. 못 나누면 통째로 이름이고, 앞에 적힌 양(영어 레시피)은 lead.
  const splitAmount = (() => {
    const frac = '¼½¾⅓⅔⅛⅜⅝⅞', num = `(?:\\d+\\s?[${frac}]|\\d+ \\d+/\\d+|\\d+(?:[.,]\\d+)?(?:\\s?/\\s?\\d+)?|[${frac}])`;
    const qty = `(?:약\\s?)?${num}(?:\\s?[~∼〜–-]\\s?${num})?`;
    const unit = '(?:큰\\s?술|작은\\s?술|테이블\\s?스푼|티\\s?스푼|밥\\s?숟가락|숟가락|숟갈|스푼|컵|줌|꼬집|쪽|대|모|장|공기|봉지?|캔|팩|마리|덩이|덩어리|포기|뿌리|단|알|톨|토막|조각|움큼|국자|방울|바퀴|그릇|판|근|잎|줄기?|통|병|인분|송이|가닥|개|그램|리터|kg|g|mg|ml|mL|l|L|cc|T|t|oz|lbs?|cups?|tbsps?|tsps?|tablespoons?|teaspoons?|pounds?|ounces?|cloves?|cans?|pieces?|slices?|sticks?|pinch(?:es)?|bunch(?:es)?|stalks?|sprigs?|個|本|枚|片|杯|束|丁|缶|袋|株|玉|合|パック)';
    const spoon = `(?:(?:大さじ|小さじ|カップ)\\s?${num})`, one = `(?:${spoon}|${qty}(?:\\s?${unit}|[^\\s\\d(),/~]{1,7})?(?:\\s?반)?)`;
    const few = `(?:한두|두세|서너|다섯|여섯|한|두|세|네|반)\\s?${unit}(?:\\s?반)?`;
    const word = '조금씩?|약간씩?|소량|적당량|적당히|적당|넉넉히|듬뿍|취향껏|취향대로|기호에 맞게|원하는 만큼|필요한 만큼|to taste|as needed|a pinch|a dash|a handful|少々|適量|適宜|お好みで|ひとつまみ';
    const tail = '(?:\\s?(?:정도|가량|분량|내외|이상|이내|쯤|씩))?', note = '(?:\\s?[(（]([^()（）]{1,40})[)）])?$';
    const apart = new RegExp(`^(.+?)(?:\\s*[:：…]+\\s*|\\s+[-–]\\s+|\\s+)(${one}(?:(?:\\s+|\\s?[~∼〜–-]\\s?)${one}){0,2}${tail}|${few}${tail}|${word})${note}`, 'i');
    const tight = new RegExp(`^(.*?[^\\s\\d.,/~–-])(${spoon}|${qty}${unit}(?:\\s?반)?${tail})${note}`, 'i');
    const size = new RegExp(`^(?:${spoon}|${qty}\\s?${unit})${tail}$`, 'i');
    const front = new RegExp(`^(${qty}(?:\\s?${unit})?(?=\\s))\\s+(\\S.*)$`, 'i');
    return line => {
      if (/^[[【<〈].{1,24}[\]】>〉]$|^[^\d]{1,24}[:：]$/.test(line)) return { name: line.replace(/^[[【<〈]|[\]】>〉:：]$/g, ''), head: true }; // ‘[양념]’ 같은 묶음 이름
      const m = line.length <= 90 && (apart.exec(line) || tight.exec(line)), name = m && m[1].replace(/[\s:：…,、–-]+$/, '');
      if (!m || !name || /\s[\d¼½¾⅓⅔⅛]/.test(name) || /\s(?:또는|혹은|or|and)$/.test(name)) { // ‘물 2컵, 소금 1큰술’처럼 둘을 적은 줄
        const f = line.length <= 90 && front.exec(line);
        return f ? { lead: f[1], name: f[2] } : { name: line };
      }
      if (/^약/.test(m[2]) && /[가-힣]$/.test(m[1]) && line.startsWith(m[1] + m[2])) return { name: `${m[1]}약`, qty: m[2].slice(1).trim(), note: m[3] ? m[3].trim() : '' }; // ‘멀미약2개’ 의 약은 이름
      const keep = m[3] && size.test(m[3].trim()) && m[2].length + m[3].length <= 14; // ‘2컵 (400ml)’은 양, ‘5쪽 (다진 것)’ · ‘3개 (껍질째 4등분)’은 이름 쪽에
      return { name, qty: m[2].trim() + (keep ? ` (${m[3].trim()})` : ''), note: m[3] && !keep ? m[3].trim() : '' };
    };
  })();

  const norm = s => s.normalize('NFC').toLowerCase().replace(/\s/g, '');
  // 할 일 한 줄 → 같은 재료끼리 모을 열쇠와 이름, 양, 손질. 화면을 그릴 때마다 불려서 기억해 둔다.
  const parted = new Map(), more = /^(?:(?:to|or|and|plus|x)\s*[\d¼-¾⅐-⅞]|[-+~/×&–—\d]|[(（]|(?:lbs?|pounds?|oz|ounces?|c|cups?|qt|pt|t|tbsp?s?|tablespoons?|tsps?|teaspoons?|g|ml|pkg)[./,])/i;
  // 이름에 양이 또 들어 있으면(‘flour, plus 2 tbsp for dusting’) 하나만 더한 글이 틀린 양이 된다. ‘5G 유심’ · ‘300g짜리’ 는 이름.
  const again = /[\d¼-¾⅐-⅞]\s?(?:kg|g|ml|mL|l|L|cc|oz|lbs?|[Cc]ups?|[Tt]bsps?|[Tt]sps?|[Tt]ablespoons?|[Tt]easpoons?|cans?|cloves?|slices?|sticks?|컵|큰\s?술|작은\s?술|스푼|숟가락)(?![A-Za-z가-힣])/;
  const trade = /^(?:\d+\s?[단대]|\dG)$/; // ‘3단 도시락통’ · ‘4대 보험’ · ‘5G 유심’ 의 앞은 양이 아님
  function itemParts(text) {
    const line = String(text ?? '').normalize('NFC').trim();
    if (!parted.has(line)) {
      const a = splitAmount(line);
      const lead = a.lead;
      let { name, qty = '', note = '' } = a;
      if (lead) { // 앞에 적힌 양: 크기 괄호는 양 쪽에. 양이 더 이어지거나(‘2 to 3 cups’) ‘2 차 장소’ 같은 글이면 나누지 않는다
        const [, size, rest] = /^([(（][^()（）]*\d[^()（）]*[)）])\s*(\S.*)$/.exec(name) || [];
        qty = size ? `${lead} ${size}` : lead;
        name = (rest || name).replace(/^of\s+/i, '');
      }
      if (a.head || /\d[:：]\d/.test(line) || (lead && (more.test(name) || trade.test(lead) || (/^[\d.,/\s]+$/.test(lead) && /^[가-힣]/.test(name)))) || again.test(name.replace(/[(（][^()（）]*[)）]/g, ''))) { name = line; qty = note = ''; }
      if (parted.size >= 2000) parted.clear();
      parted.set(line, Object.freeze({ key: norm(name), name, qty, note, front: !!lead && !!qty }));
    }
    return parted.get(line);
  }
  // 같은 재료의 양을 더한 글. 단위와 손질이 같은 것만 더하고, 다르거나 못 읽은 것은 적힌 그대로 ‘ + ’ 로 나란히 둔다.
  const addUp = (() => {
    const han = { 반: .5, 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6 };
    // 적는 법만 다른 같은 단위. 스푼과 숟가락은 얼마인지 알 수 없어서 넣지 않는다.
    const alike = { __proto__: null, T: '큰술', Ts: '큰술', tb: '큰술', 테이블스푼: '큰술', tbsp: '큰술', tablespoon: '큰술', t: '작은술', ts: '작은술', TS: 'TS', 티스푼: '작은술', tsp: '작은술', teaspoon: '작은술',
      숟갈: '숟가락', 봉지: '봉', 그램: 'g', 그람: 'g', 킬로: 'kg', 키로: 'kg', 킬로그램: 'kg', cc: 'ml', 밀리리터: 'ml', 밀리: 'ml', 미리: 'ml', 리터: 'l', pound: 'lb', ounce: 'oz' };
    const kilo = { __proto__: null, kg: 'g', l: 'ml' }, decimal = /^(?:mg|g|ml|cm)$/, korean = /[가-힣]/;
    // 더해도 되는 단위만 적는다. 등급 · 시각 · 번호 · 함량은 더하면 없는 값이 된다(1등급 둘은 2등급이 아니다).
    const counted = new Set(('큰술 작은술 스푼 숟가락 밥숟가락 컵 종이컵 소주컵 잔 줌 주먹 꼬집 쪽 대 모 장 공기 봉 포 포대 캔 팩 마리 덩이 덩어리 포기 뿌리 단 다발 묶음 알 톨 토막 조각 움큼 국자 방울 바퀴 그릇 접시 쟁반 판 근 잎 줄 줄기 통 병 인분 송이 가닥 마디 꼭지 개 매 상자 박스 망 롤 세트 자루 권 벌 켤레 명 티백 '
      + 'g mg ml cm lb oz cup clove can piece slice stick pinch bunch stalk sprig 大さじ 小さじ カップ 個 本 枚 片 杯 束 丁 缶 袋 株 玉 合 パック').split(' ').map(u => u.normalize('NFKC')));
    const trait = /^(?:등급|%|퍼센트|프로|도|°c?|시|분|초|일|월|년|학년|번|번째|호|호실|호차|층|차|단계|사이즈|인치|mm|mah|[gmt]b|[vw])$/;
    const word = /^(?:cup|can|clove|piece|slice|stick|pinch|bunch|stalk|sprig|pound|ounce|tablespoon|teaspoon)$/i;
    const single = u => u.replace(/(ch|sh|ss|x)es$|([a-z][a-rt-z])s$/i, '$1$2'), plural = u => u + (/(?:ch|sh|ss|x)$/i.test(u) ? 'es' : 's');
    const num = '(?:\\d{1,6} )?\\d{1,6}\\s?/\\s?\\d{1,3}|\\d{1,6}(?:[.,]\\d{1,4})?|한(?!두)|두(?!세)|세(?!네)|네|다섯|여섯|반';
    const shape = new RegExp(`^(약\\s?)?(?:(大さじ|小さじ|カップ)(\\s?))?(${num})(\\s?)(쟁반|[^\\s\\d.,()/~∼〜–+-]{0,12}?)(\\s?반)?(\\s?(?:정도|쯤|가량|내외))?$`);
    function read(qty, lead) { // lead = 글 앞에 적힌 양(‘3 eggs’). 글 끝의 수에 단위가 없으면 번호일 수 있어 더하지 않는다(‘과제 1’ 과 ‘과제 2’)
      const text = qty.replace(/\s?[(（][^()（）]*[)）]$/, '').trim();
      const s = text.replace(/(\d\s?)?([¼-¾⅐-⅞])/g, (_, n, c) => (n ? n.trim() + ' ' : '') + c.normalize('NFKC').replace('⁄', '/')).replace(/(큰|작은|테이블|티|밥)\s(?=술|스푼|숟가락)/, '$1');
      const [all, about, front, space, n, gap, unit, half, around] = text.length <= 40 && shape.exec(s) || [];
      if (!all || (front && unit)) return { text, word: !/\d|^(?:한|두|세|서너|네|다섯|여섯|반)/.test(s) };
      const [, whole, top, under] = /^(?:(\d+) )?(\d+)\s?\/\s?(\d+)$/.exec(n) || [];
      const v = (under ? (+whole || 0) + top / under : han[n] || +n.replace(/^([1-9]\d{0,2}),(\d{3})$/, '$1$2').replace(',', '.')) + (half ? .5 : 0);
      const u = single((front || unit).normalize('NFKC')), key = u === 'TB' ? 'tb' : alike[u] || alike[u.toLowerCase()] || u.toLowerCase();
      const date = under && !u && !(+under <= 4 && +top < +under); // ‘1/13’ 은 날짜
      if (trait.test(key)) return { text, once: true };
      if (!Number.isFinite(v) || date || (!u && !lead) || (u && !counted.has(kilo[key] || key))) return { text };
      return { text, v, unit: front || unit, key: kilo[key] || key, scale: kilo[key] ? 1000 : 1, front, gap: korean.test(unit) ? '' : space || gap, about: about || around, under };
    }
    const short = (v, n) => +(v + 1e-9).toFixed(n); // 더한 차례에 따라 1.125 가 1.12 로도 1.13 으로도 되지 않게
    // 2.5 → ['2', '1/2']. 분모가 8 을 넘으면 없음. 소수로만 적힌 양은 5분의 몇으로 바꾸지 않는다.
    function mixed(v, split) {
      for (let d = 1; d <= 8; d++) {
        const n = Math.round(v * d);
        if (Math.abs(v * d - n) < 1e-6 && (split || d !== 5)) return [String(Math.floor(n / d) || ''), n % d ? `${n % d}/${d}` : ''];
      }
      return null;
    }
    function total(list) {
      if (list.length === 1 || list[0].once) return list[0].text;
      const sum = list.reduce((n, a) => n + a.v * a.scale, 0), big = sum > 999.9999 ? 1000 : 1;
      const a = list.every(x => x.scale === list[0].scale) ? list[0] : list.find(x => x.scale === big), v = sum / a.scale, split = list.some(x => x.under), nice = mixed(v, split), about = list.some(x => x.about) || (!nice && split && !decimal.test(a.key)) ? '약 ' : ''; // 1/3 과 1/4 은 약 0.6
      if (decimal.test(a.key)) return about + short(v, a.scale > 1 ? 3 : 2) + a.gap + a.unit;
      const [whole, rest] = nice || [String(short(v, split ? 1 : 2)), ''], n = [whole, rest].filter(Boolean).join(' ') || '0', u = single(a.unit);
      if (korean.test(a.unit)) return about + (whole && rest === '1/2' ? `${whole}${a.unit} 반` : n + a.unit);
      if (a.front) return about + a.unit + a.gap + n;
      return about + n + a.gap + (word.test(u) ? v > 1 ? plural(u) : u : alike[u.toLowerCase()] ? u : a.unit);
    }
    return parts => {
      const has = parts.filter(p => p.qty), rows = new Map();
      if (has.length < 2) return has.length ? has[0].qty : '';
      let some = ''; // ‘조금’ · ‘적당량’ 은 맨 뒤에 하나만
      for (const p of has) {
        const a = read(p.qty, p.front), note = p.note || '';
        if (a.word) { some = some || a.text; continue; }
        // 괄호 안이 ‘약 22ml’ 처럼 무게나 부피뿐이면 손질이 아니라 크기다
        const key = a.once ? `= ${a.text}` : a.unit === undefined ? a : `${/^(?:mg|g|ml)$/.test(read(note).key) ? '' : norm(note)} ${a.key}`;
        rows.set(key, [...(rows.get(key) || []), a]);
      }
      return [...rows.values()].map(total).concat(some || []).join(' + ');
    };
  })();

  // ‘고기 볶기: 설명’ → [할 일, 설명]. ‘2:1’ · 주소 · 긴 문장 뒤의 쌍점은 제목으로 보지 않는다.
  // 운동은 쌍점 없이 적은 ‘런지 10회 3세트’ 도 동작 이름과 횟수로 나눈다(‘가볍게 10분 걷기’ 는 그대로).
  function splitStep(line, k = '') {
    const g = k === 'workout' && /^([^\d,.:：]{2,24}?)\s+((?:\d+(?:[.,]\d+)?(?:\s?[~–-]\s?\d+)?\s?(?:회|세트|초|분|개|번|kg|km|m|reps?|sets?)(?:\s?씩)?\s*(?:[x×]\s*)?)+(?:[,(（].*)?)$/i.exec(line);
    if (g) return [g[1], g[2]];
    const m = /^((?:[^:：.!?。]|\.(?=\d)){1,60}?)\s*(?::(?![/\d])|：)\s*(\S.*)$/.exec(line);
    const wide = m && Array.from(m[1]).reduce((n, c) => n + (c > '\u10ff' ? 2 : 1), 0);
    return m && wide <= 48 && !/\d$/.test(m[1]) ? [m[1], m[2]] : ['', line];
  }
  // 문장마다 한 줄. ‘1.5큰술’ · 괄호 안 · 영어 줄임말 뒤에서는 나누지 않는다.
  function sentences(text) {
    const out = [], n = (s, c) => s.split(c).length;
    let at = 0;
    for (const m of text.matchAll(/[.!?]+["'”’)\]]*\s+|[。！？]+["”’」』）]*\s*/g)) {
      const end = m.index + m[0].length, s = text.slice(at, end).trim(), next = text.slice(end);
      if (!next || /^[a-z]/.test(next) || n(s, '(') > n(s, ')') || /(?:^|[\s(])(?:\d{1,2}|approx|tbsp|tsp|oz|lbs?|mins?|hrs?|secs?|e\.g|i\.e|etc|vs|no)\.$/i.test(s)) continue;
      out.push(s); at = end;
    }
    return out.concat(text.slice(at).trim()).filter(Boolean);
  }
  // 불 세기, 시간, 온도와 운동의 횟수, 세트, 무게. 글에서 굵게 짚을 자리를 [글, 굵게] 로 나눈다.
  const keyParts = (() => {
    const n = '[\\d０-９]+(?:[.,][\\d０-９]+)?', r = `${n}(?:\\s?[~∼〜～–-]\\s?${n})?`;
    const base = ['(?:아주\\s|가장\\s)?(?:센|강한|중간|약한|여린|뭉근한)\\s?불', '(?:중강|중약|강중|강|중|약|잔)불', '강\\s?[~∼-]\\s?중불',
      `(?:섭씨\\s|화씨\\s)?${r}\\s?(?:℃|℉|°\\s?[CF]?|도(?!막))`,
      `${r}\\s?(?:시간(?:\\s?반|\\s?${n}\\s?분)?|분(?!량|의|할|도|리)(?:\\s?반|\\s?${n}\\s?초)?|초)`, '(?:한|두|세|네|반)\\s?시간(?:\\s?반)?', '하룻밤|반나절',
      '\\b(?:medium[- ](?:low|high)|low|medium|high|gentle)(?:\\s(?:to|or)\\s(?:low|medium|high))?[- ]heat\\b', `${r}(?:\\s?(?:to|or)\\s${n})?[\\s-]?(?:minutes?|mins?|hours?|hrs?|seconds?|secs?)\\b`, `${r}\\s?degrees?(?:\\s?[CF]\\b)?`, '\\d{2,3}\\s?[CF]\\b', '\\bovernight\\b',
      '強めの中火|弱めの中火|中強火|中弱火|強火|中火|弱火|とろ火|大火|小火', `${r}\\s?(?:時間半?|小时|小時|秒間?|分(?![量の])[間半钟鐘]?|度)`];
    const gym = [`${r}\\s?(?:회(?![전차])|세트|번(?!째|갈)|킬로(?:그램|미터)?|㎏|파운드|미터|보(?!다)|랩|라운드|回|セット)`, `${r}\\s?(?:kg|km|lbs?|m|reps?|sets?|rounds?)\\b`, '\\d+\\s?[x×]\\s?\\d+'];
    const all = list => new RegExp(list.join('|'), 'gi'), food = all(base), move = all(gym.concat(base));
    return (text, k) => {
      const out = [];
      let at = 0;
      for (const m of text.matchAll(k === 'workout' ? move : food)) {
        if (/^[가-힣]/.test(m[0]) && /시간|반나절/.test(m[0]) && /[가-힣]/.test(text[m.index - 1] || '')) continue; // ‘충분한 시간’
        if (m.index > at) out.push([text.slice(at, m.index), false]);
        out.push([m[0], true]); at = m.index + m[0].length;
      }
      return at < text.length ? out.concat([[text.slice(at), false]]) : out;
    };
  })();

  // 사이트 사진의 주소. 순서사진은 조리법의 줄과 같은 차례로 한 줄에 하나, 없는 줄은 ‘-’.
  const sitePic = u => {
    const s = String(u ?? '').trim();
    if (s.length > 500 || !/^https:\/\/[^\s"<>\\]+$/i.test(s)) return '';
    try { const x = new URL(s); return /[a-z]/i.test(x.hostname) && x.hostname.includes('.') && !x.username && !x.password && x.href.length <= 500 ? x.href : ''; } catch { return ''; }
  };
  const picList = v => { const s = [].concat(v ?? []).join('\n'); return s ? s.split('\n').map(sitePic) : []; };
  // 줄 수가 다르면 어느 순서의 사진인지 알 수 없어서 쓰지 않는다.
  const picsOf = (r, n) => { const list = picList(r.순서사진); return list.length === n ? list : []; };
  const packPics = list => {
    const s = list.map(u => u || '-');
    while (s.join('\n').length > 9000) s[s.reduce((at, u, i) => (u === '-' ? at : i), 0)] = '-';
    return s.some(u => u !== '-') ? s.join('\n') : '';
  };
  // 순서를 고친 뒤: 글이 그대로인 줄은 사진이 따라가고, 줄 수가 같으면 고친 줄도 제자리의 것을, 아니면 뺀다.
  function movePics(from, pics, to) {
    const used = new Set(), at = to.map((t, i) => {
      const j = from[i] === t && !used.has(i) ? i : from.findIndex((x, k) => x === t && !used.has(k));
      if (j >= 0) used.add(j);
      return j;
    });
    return at.map((j, i) => pics[j >= 0 ? j : from.length === to.length && !used.has(i) ? i : -1] || '');
  }
  // 다른링크: 같은 요리를 다룬 다른 사이트. 한 줄이 ‘https주소 제목’, 세 줄까지. 원문(link)이나 앞줄과 같은 주소는 뺀다.
  function alsoList(v, link = '') {
    const key = u => { try { const x = new URL(u); return x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '') + x.search; } catch { return ''; } };
    const seen = new Set([key(link)]), out = [];
    for (const line of lines(v)) {
      const [, at, name] = /^(\S+)\s*(.*)$/.exec(line), url = sitePic(at);
      if (!url || seen.has(key(url)) || out.length === 3) continue;
      seen.add(key(url));
      out.push({ url, title: Array.from(name.replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim()).slice(0, 90).join('').trim() });
    }
    return out;
  }
  const packAlso = list => list.map(a => `${a.url} ${a.title}`.trim()).join('\n');
  /* /GUIDE-CORE */

  const linkHost = u => { const s = safeLink(u); return s ? host(s) : ''; };
  // 다른 사이트 레시피. 상세, 공유한 글, 챗봇 카드가 같이 쓴다(카드의 값에는 기록종류가 없다).
  function also(r) {
    const list = ['', 'recipe'].includes(kind(r)) ? alsoList(r.다른링크, r.링크) : [];
    return list.length ? `<section class="jr-also"><h4>다른 사이트 레시피</h4>${list.map(a =>
      `<a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer"><span><b>${esc(a.title || host(a.url))}</b>${a.title ? `<small>${esc(host(a.url))}</small>` : ''}</span>${icon('out')}</a>`).join('')}</section>` : '';
  }
  const strong = (text, k) => keyParts(text, k).map(([t, on]) => on ? `<b>${esc(t)}</b>` : esc(t)).join('');
  // 재료와 순서. 상세와 공유한 글은 체크하며 따라가고(체크는 저장하지 않음), 챗봇 카드는 같은 모양을 작게 쓴다.
  function guide(r, { check = false, kind: k = kind(r), mid = '' } = {}) {
    const items = k === 'recipe' ? lines(r.재료) : [], list = steps(r[stepKey[k]]);
    const pics = safeLink(r.링크) ? picsOf(r, list.length).map(shown) : [], top = pics.some(Boolean) ? heroPic(r) : '', after = came.has(top) ? '' : top;
    if (after) setTimeout(release, 4000, after);
    const item = (line, i) => {
      const a = splitAmount(line);
      if (a.head) return `<li class="jr-sub-h" data-key="재료-${i}-${esc(line)}">${esc(a.name)}</li>`;
      const body = `<span>${a.lead ? `<b>${esc(a.lead)}</b> ` : ''}${esc(a.name)}${a.note ? ` <small>${esc(a.note)}</small>` : ''}</span>${a.qty ? `<b>${esc(a.qty)}</b>` : ''}`;
      return `<li data-key="재료-${i}-${esc(line)}">${check ? `<label class="jr-ing"><input type="checkbox" data-i="${i}">${body}</label>` : `<div class="jr-ing">${body}</div>`}</li>`;
    };
    const step = (line, i) => {
      const [name, text] = splitStep(line, k);
      return `<li data-key="순서-${i}-${esc(line)}">${check ? `<input class="jr-tick" type="checkbox" aria-label="${i + 1}번 ${esc(name || clip(line, 30))} 마침">` : ''}<i aria-hidden="true"><span>${i + 1}</span>${check ? icon('check') : ''}</i>
        <div>${name ? `<b>${esc(name)}</b>` : ''}${sentences(text).map(s => `<p>${strong(s, k)}</p>`).join('')}</div>${pics[i] ? `<span class="jr-photo">${siteImg(pics[i], `${i + 1}번 순서 사진`, after)}</span>` : ''}</li>`;
    };
    const head = (name, n) => `<h4>${name} <small>${n}</small></h4>`;
    return items.length || list.length ? `<div class="jr-guide${check ? '' : ' mini'}">${items.length ? `<section class="jr-ings">${head('재료', items.filter(v => !splitAmount(v).head).length)}<ul role="list">${items.map(item).join('')}</ul></section>${mid}` : ''}
      ${list.length ? `<section class="jr-flow">${head(k === 'workout' ? '운동 순서' : '만드는 순서', list.length)}<ol role="list">${list.map(step).join('')}</ol></section>` : ''}</div>` : '';
  }
  // 상세와 공유한 글의 본론: 재료와 순서, 운동법, 영화 정보
  function cooking(r, mid = '') {
    const story = (key, name) => r[key] ? `<section class="jr-story"><h4>${name}</h4><p>${esc(r[key])}</p></section>` : '';
    return kind(r) === 'movie' ? story('출연', '출연') + story('줄거리', '줄거리') : guide(r, { check: true, mid });
  }
  // 숫자 항목은 단위를 분리해 저장해야 합계와 검색에 쓸 수 있다.
  const limits = { 상영분: 1440, 몇인분: 999, 조리분: 9999, 운동분: 1440, 거리km: 9999, 세트수: 999, 반복수: 9999, 중량kg: 9999 };
  const decimal = k => ['거리km', '중량kg', '몇인분'].includes(k);
  const validNum = (k, v) => (decimal(k) ? /^\d+(?:\.\d{1,2})?$/ : /^\d+$/).test(v) && +v > 0 && +v <= limits[k];
  const validYear = v => /^(?:18|19|20|21)\d\d$/.test(v);
  // 밖에서 채워 준 값(AI 제안). 이 종류의 칸만 남기고, 맞지 않는 값은 비워 저장 버튼이 바로 눌리게 한다.
  function tidy(k, p) {
    const out = {}, put = (key, v) => { if (v) out[key] = v; }, long = (v, n) => String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, n).trim();
    put('제목', clip(p.제목, 100)); put('본문', long(p.본문, 2000)); put('토픽', cleanNick(p.토픽)); put('장소', clip(p.장소, 120)); put('링크', safeLink(p.링크));
    if (validDay(p.기록일)) out.기록일 = p.기록일;
    if (stars(p)) out.별점 = String(p.별점);
    for (const key of shelves[k]?.props || []) {
      const v = clip(p[key], 100);
      if (many[key]) put(key, long(lines(p[key]).join('\n'), many[key]));
      else if (limits[key] ? validNum(key, v) : key !== '개봉' || validYear(v)) put(key, v);
    }
    if (k === 'recipe') put('다른링크', packAlso(alsoList(p.다른링크, out.링크)));
    if (out.링크) { // 출처 없이 사진만 남지 않게
      const key = stepKey[k], pics = picList(p.순서사진), n = lines(out[key]).length;
      put('사진주소', sitePic(p.사진주소));
      if (n && pics.length <= lines(p[key]).length) put('순서사진', packPics(pics.slice(0, n).concat(Array(Math.max(0, n - pics.length)).fill(''))));
    }
    return out;
  }
  function specialFields(r) {
    const input = (k, name, ph) => `<label class="field"><span class="f-label">${name}</span><input name="${k}" autocomplete="off" value="${esc(r[k])}" placeholder="${ph}" ${k === '개봉' ? 'inputmode="numeric" maxlength="4"' : limits[k] ? `inputmode="${decimal(k) ? 'decimal' : 'numeric'}" maxlength="8"` : 'maxlength="100"'}></label>`;
    const area = (k, name, ph, hint = '한 줄에 하나씩') => `<label class="field jr-instructions"><span class="f-label">${name}${hint ? `<i class="req">${hint}</i>` : ''}</span><textarea name="${k}" rows="3" maxlength="${many[k]}" placeholder="${ph}">${esc(r[k])}</textarea></label>`;
    // 자주 안 쓰는 칸은 접어 둔다. 적은 값이 있으면 펼친 채로 연다.
    const fold = (name, keys, html) => `<details class="jr-fold"${keys.some(k => r[k]) ? ' open' : ''}><summary>${name}${icon('chev')}</summary>${html}</details>`;
    const pair = (...fields) => `<div class="jr-values">${fields.join('')}</div>`;
    switch (kind(r)) {
      case 'movie': return pair(input('감독', '감독', '감독 이름'), input('상영분', '상영 시간(분)', '120'))
        + fold('개봉, 출연, 줄거리', ['개봉', '출연', '줄거리'], pair(input('개봉', '개봉 연도', '2019'), input('출연', '출연', '배우 이름'))
          + area('줄거리', '줄거리', '어떤 이야기인가요?', ''));
      case 'recipe': return pair(input('몇인분', '분량(인분)', '2'), input('조리분', '조리 시간(분)', '20'))
        + area('재료', '재료', '달걀 2개&#10;식빵 2장&#10;버터 1큰술')
        + area('조리법', '만드는 순서', '빵 적시기: 달걀물에 담가요.&#10;굽기: 중불에서 3분씩 구워요.');
      case 'workout': return pair(input('운동분', '운동 시간(분)', '30'), input('거리km', '거리(km)', '5.2'))
        + pair(input('세트수', '세트', '3'), input('반복수', '횟수', '12'), input('중량kg', '무게(kg)', '20'))
        + fold('운동 순서', ['운동법'], area('운동법', '<span class="sr">운동 순서</span>', '스쿼트: 12회씩 3세트 해요.&#10;플랭크: 1분 버텨요.'));
      default: return '';
    }
  }
  function compose(mode, day) {
    const g = curTrip(), choices = modulesOf(g).filter(isShelf);
    if (!isDaily(g) || isShelf(S.tab) || !choices.length || DRAFTS.has(g.여행)) return openCompose('', { mode, day });
    const name = mode === 'wish' ? '어떤 찜을 추가할까요?' : '무엇을 기록할까요?';
    const html = [''].concat(choices).map(k => `<button class="set-row jr-choice" data-jr-write="${k}">
      ${print(shelves[k]?.art || '일상')}<span class="body"><span class="t">${k ? MODULES[k].label : '일상'}</span>
      <span class="d">${k ? MODULES[k].desc : '사진, 이야기, 정보 공유'}</span></span>${icon('chev')}</button>`).join('');
    const ov = openOverlay(sheetShell(name, html, ''), {label:name});
    ov.addEventListener('click', e => {
      const b = e.target.closest('[data-jr-write]');
      if (!b) return;
      closeOverlay();
      openCompose('', { mode, day, shelf: b.dataset.jrWrite });
    });
  }
  function tagsFor(g, r, extra) {
    const k = kind(r);
    const defaults = k ? shelves[k].tags : topics;
    const own = k ? feedPosts().filter(p => kind(p) === k).map(postTopic) : topicList(g);
    return [...new Set([...defaults, ...own.filter(Boolean).slice(0, 30), postTopic(r), extra].filter(Boolean))];
  }

  function fields(r = {}) {
    const cfg = shelves[kind(r)];
    const opt = (k, label) => `<button type="button" data-x-mode="${k}" aria-pressed="${k === (wish(r) ? 'wish' : 'log')}">${label}</button>`;
    return `<div class="jr-mode" role="group" aria-label="저장할 곳">${opt('log', cfg?.modes[0] || '기록') + opt('wish', cfg?.modes[1] || '찜')}</div>
      ${r.이은찜 ? '<p class="jr-origin">상대가 찜한 글에 내 기록을 연결해요. 원래 글과 댓글은 그대로 남아요.</p>' : ''}
      <label class="field"><span class="f-label">${cfg?.item || '제목'}<i class="req">필수</i></span><input name="xtitle" autocomplete="off" maxlength="100" value="${esc(r.제목)}" placeholder="${cfg?.sample || '작품 이름이나 짧은 제목'}"></label>`;
  }
  function extras(r = {}) {
    const rate = stars(r), k = kind(r);
    return `${specialFields(r)}<div data-x-log${wish(r) ? ' hidden' : ''}>
      <label class="field"><span class="f-label">날짜</span><input type="date" name="xdate" value="${esc(r.기록일 ?? ymd(r.작성시각 ? new Date(timeOf(r.작성시각)) : new Date()))}"></label>
      <div class="jr-stars"${k === 'workout' ? ' hidden' : ''} role="group" aria-label="별점"><span class="f-label">별점</span>${[1,2,3,4,5].map(n =>
        `<button type="button" data-x-rate="${n}" aria-label="${n}점" aria-pressed="${rate === n}" class="${n <= rate ? 'on' : ''}">${icon('star')}</button>`).join('')}</div>
      </div>
      <label class="field"><span class="f-label">${k === 'movie' ? '관람처' : '장소'}</span><input name="xplace" autocomplete="off" maxlength="120" value="${esc(r.장소)}" placeholder="${k === 'movie' ? '영화관, 넷플릭스 등' : k === 'workout' ? '공원, 체육관 등' : k === 'recipe' ? '우리 집, 캠핑장 등' : '영화관, 동네, 전시관 등'}"></label>
      <label class="field"><span class="f-label">링크</span><input name="xlink" type="url" inputmode="url" maxlength="2000" autocomplete="off" value="${esc(r.링크)}" placeholder="https://"></label><div class="jr-keep" data-x-site hidden></div><div class="jr-keep" data-x-also hidden></div>`;
  }

  // 작성 창에 입력칸이 없는 값. 원고와 찜에서 이어 쓸 때도 들고 간다.
  const unseen = ['사진주소', '순서사진', '다른링크'];
  function bind(ov, initial) {
    const get = name => ov.querySelector(`[name="${name}"]`);
    let later = wish(initial), rate = stars(initial);
    const sync = () => {
      ov.querySelector('[data-x-log]').hidden = later;
      for (const b of ov.querySelectorAll('[data-x-mode]')) b.setAttribute('aria-pressed', String((b.dataset.xMode === 'wish') === later));
      for (const b of ov.querySelectorAll('[data-x-rate]')) {
        b.setAttribute('aria-pressed', String(Number(b.dataset.xRate) === rate));
        b.classList.toggle('on', Number(b.dataset.xRate) <= rate);
      }
      get('text').placeholder = { movie: later ? '기대되는 점이나 예고편 메모' : '한 줄 감상이나 기억에 남은 장면', recipe: '맛있게 만드는 팁이나 메모', workout: later ? '운동 목표' : '오늘의 컨디션과 메모' }[kind(initial)] || (later ? '어떤 점이 끌렸나요?' : '함께 나누고 싶은 이야기나 감상');
      if (!initial.이은찜) return;
      ov.querySelector('[data-x-mode="wish"]').disabled = true;
    };
    sync();
    // 여러 줄 칸은 적힌 만큼 늘린다. 접힌 칸을 펼치거나 화면 폭이 바뀌면 다시 잰다.
    const grow = t => { if (t.scrollHeight > t.clientHeight) t.style.height = `${t.scrollHeight + t.offsetHeight - t.clientHeight}px`; };
    const growAll = () => ov.querySelectorAll('textarea').forEach(grow);
    growAll();
    // 사이트 사진은 화면에 칸이 없다. 순서를 고치면 줄을 따라 옮기고, 링크를 지우거나 다른 사이트로 바꾸면 뺀다.
    const key = stepKey[kind(initial)], from = lines(initial[key]), pics = picsOf(initial, from.length), site = linkHost(initial.링크), box = ov.querySelector('[data-x-site]');
    let noPics = false;
    const sitePics = () => {
      if (!site || linkHost(get('xlink').value) !== site) return null;
      const to = key ? lines(get(key).value) : [], same = to.join('\n') === from.join('\n');
      return { 사진주소: sitePic(initial.사진주소), 순서사진: same ? String(initial.순서사진 || '') : packPics(movePics(from, pics, to)) };
    };
    const paintSite = () => {
      const v = sitePics(), list = v ? [v.사진주소, ...picList(v.순서사진)].filter(Boolean) : [], pic = list.find(u => !dead.has(u));
      box.hidden = !list.length;
      const html = !list.length ? '' : noPics ? '<span>사이트 사진을 뺐어요</span><button type="button" class="btn text sm">되돌리기</button>'
        : `${pic ? `<span class="jr-photo">${siteImg(pic, '')}</span>` : ''}<span><b>사이트 사진 ${list.length}장</b><small>${esc(site)}</small></span><button type="button" class="btn text sm">사진 빼기</button>`;
      if (box.dataset.now !== html) { box.dataset.now = html; box.innerHTML = html; }
    };
    // 다른 사이트의 링크도 화면에 칸이 없다. 원문 링크를 바꿔도 남고, 원문과 같아진 줄만 뺀다.
    const more = ov.querySelector('[data-x-also]');
    let noAlso = false;
    const alsoNow = () => alsoList(initial.다른링크, get('xlink').value.trim());
    const paintAlso = () => {
      const list = alsoNow(), b = name => `<button type="button" class="btn text sm" aria-label="다른 사이트 링크 ${name}">${name}</button>`;
      more.hidden = !list.length;
      const html = !list.length ? '' : noAlso ? `<span>다른 사이트 링크를 뺐어요</span>${b('되돌리기')}`
        : `<span><b>다른 사이트 링크 ${list.length}개</b><small>${esc([...new Set(list.map(a => host(a.url)))].join(', '))}</small></span>${b('빼기')}`;
      if (more.dataset.now !== html) { more.dataset.now = html; more.innerHTML = html; }
    };
    paintSite(); paintAlso();
    box.addEventListener('click', e => { if (e.target.closest('button')) { noPics = !noPics; paintSite(); box.querySelector('button').focus(); } });
    more.addEventListener('click', e => { if (e.target.closest('button')) { noAlso = !noAlso; paintAlso(); more.querySelector('button').focus(); } });
    ov.addEventListener('input', e => { if (['xlink', key].includes(e.target.name)) { paintSite(); paintAlso(); } });
    const ro = new ResizeObserver(() => requestAnimationFrame(growAll));
    ov.querySelectorAll('textarea').forEach(t => ro.observe(t));
    ov.addEventListener('input', e => { if (e.target.matches('textarea')) grow(e.target); });
    ov.addEventListener('click', e => {
      const b = e.target.closest('[data-x-mode],[data-x-rate]');
      if (!b) return;
      if (b.dataset.xMode) {
        if (later && b.dataset.xMode === 'log' && !get('xdate').value) get('xdate').value = ymd(new Date());
        later = b.dataset.xMode === 'wish';
      }
      else rate = rate === Number(b.dataset.xRate) ? 0 : Number(b.dataset.xRate);
      sync();
    });
    return (validate = true) => {
      const name = get('xtitle').value.trim(), date = get('xdate').value, url = get('xlink').value.trim();
      const fail = (key, msg) => { const f = get(key).closest('details'); if (f) f.open = true; get(key).focus(); toast(msg); return null; };
      if (validate) {
        if (!name) return fail('xtitle', '기록을 찾을 수 있도록 제목을 적어 주세요.');
        if (!later && date && !validDay(date)) return fail('xdate', '날짜를 확인해 주세요.');
        if (url && !safeLink(url)) return fail('xlink', 'http:// 또는 https://로 시작하는 주소를 적어 주세요.');
      }
      const k = kind(initial), values = {};
      for (const p of shelves[k]?.props || []) {
        const v = get(p).value.trim();
        if (validate && v && p === '개봉' && !validYear(v)) return fail(p, '개봉 연도를 네 자리로 적어 주세요.');
        if (validate && v && limits[p]) {
          if (!validNum(p, v)) return fail(p, `0보다 크고 ${limits[p]} 이하인 ${decimal(p) ? '수(소수점 두 자리까지)' : '정수'}를 입력해 주세요.`);
        }
        values[p] = v;
      }
      const kept = { ...(noPics ? {} : sitePics()), 다른링크: noAlso ? '' : packAlso(alsoNow()) };
      for (const p of unseen) if (kept[p] || (initial.id && initial[p])) values[p] = kept[p] || ''; // 없던 칸은 만들지 않는다
      return { ...(k ? { 기록종류: k } : {}), ...values, 제목: name, 보관: later ? '찜' : '기록', 기록일: later && validate ? '' : date, 별점: rate && !(later && validate) ? String(rate) : '',
        장소: get('xplace').value.trim(), 링크: url, ...(initial.이은찜 ? { 이은찜: initial.이은찜 } : {}) };
    };
  }
  function seed(post, draft, {mode, source, complete, shelf, day, fill}) {
    const k = isShelf(shelf) ? shelf : '';
    if (post) return { ...post, ...(k && !kind(post) && fits(post, k) ? { 기록종류: k } : {}), ...(complete ? { 보관: '기록', 기록일: ymd(new Date()) } : {}) };
    if (draft?.journal) return validDay(day) && day !== ymd(new Date()) ? { ...draft.journal, 기록일: day } : draft.journal;
    if (source) return { 보관: '기록', 제목: title(source), 장소: source.장소, 링크: source.링크, 이은찜: source.id,
      기록종류: kind(source) || k, ...dataOf(source), ...Object.fromEntries(unseen.filter(p => source[p]).map(p => [p, source[p]])) };
    return { 보관: mode === 'wish' ? '찜' : '기록', ...(k ? { 기록종류: k } : {}), ...(validDay(day) ? { 기록일: day } : {}), ...fill };
  }
  const hasProps = r => Object.values(dataOf(r)).some(Boolean);
  const saved = entry => {
    if (!entry || (S.tab !== 'home' && !isShelf(S.tab))) return;
    const k = kind(entry), cal = state.mode === 'cal' && !wish(entry);
    if (isShelf(S.tab) && k !== S.tab) {
      setTab(k && hasMod(curTrip(), k) ? k : isDaily(curTrip()) ? 'home' : hasMod(curTrip(), 'feed') ? 'feed' : 'home');
    }
    reset(wish(entry) ? 'wish' : cal ? 'cal' : 'log');
    if (cal && validDay(entry.기록일)) state.day = entry.기록일; // 달력에서 올리면 그날을 펼친 채로
    const field = $('#view .jr-search input');
    if (field) field.value = '';
    render();
  };
  return { setup, bindSetup, pickMenus, home, postHead, detail, bindDetail, fields, extras, bind, seed, reset, saved,
    compose, kind, isShelf, fits, hasProps, tagsFor, measurements, cooking, guide, hero, cover, also, tidy, spec, limits, many, itemParts, addUp, config: r => shelves[kind(r)] };
})();
