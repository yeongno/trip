// 레시피 찾기 (POST /recipes): 앱의 AI 가 고른 레시피 사이트의 검색 화면과 config.js 의 표에 있는 그 말의 사이트들, 또는 사용자가 준 주소를 읽어 schema.org Recipe 자료(JSON-LD)만 꺼내 준다.
// 여기에는 사이트 이름도 사이트마다의 해석도 적지 않는다(이름은 config.js 의 RECIPE_SITES 에만). 내용은 늘 돌려주는 그 주소에서 읽은 것이다.
// 저장하지 않는다(같은 찾기만 메모리에 잠깐). 요리 이름 · 주소 · 페이지 글은 로그에도 오류에도 넣지 않는다.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import * as logger from 'firebase-functions/logger';
import {
  RECIPE_AT_ONCE, RECIPE_HOPS, RECIPE_ITEMS, RECIPE_LATE_MS, RECIPE_MAX_BYTES, RECIPE_MEMO_CHARS, RECIPE_MEMO_MS, RECIPE_OPENS, RECIPE_PAGES, RECIPE_PAGE_MS, RECIPE_PER_DAY, RECIPE_PER_MINUTE, RECIPE_ROBOTS,
  RECIPE_ROBOTS_MS, RECIPE_SCREENS, RECIPE_SITE_PAGES, RECIPE_TOTAL_MS, RECIPE_YOURS, recipeSites, recipeStand,
} from './config.js';
import { Fail, kstDay } from './core.js';

/* ── 해석: HTML 글자 → 값. 바깥에 닿지 않는다. 남의 페이지라 얼마나 길거나 깨져 있어도 시간이 길이에 비례하게 훑는다 ── */
const MAX_INGREDIENTS = 60, MAX_STEPS = 40, MAX_LINE = 300, MAX_STEP = 600, MAX_PHOTO = 500;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', bull: '•', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', times: '×', deg: '°', frac12: '½', frac14: '¼', frac34: '¾', iexcl: '¡', iquest: '¿', ordf: 'ª', ordm: 'º', frasl: '⁄' };
// 라틴 글자(U+00C0 ~ U+00FF)의 이름. 다른 나라 말의 페이지에 많다
'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'
  .split(' ').forEach((name, i) => { NAMED[name] = String.fromCharCode(0xc0 + i); });
const unescape = s => s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}\d{0,2}));/g, (all, dec, hex, name) => {
  if (name) return Object.hasOwn(NAMED, name) ? NAMED[name] : all;
  const n = dec ? Number(dec) : parseInt(hex, 16);
  return n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : '';
});
const untag = s => s.replace(/<(?:br|\/p|\/li|\/div)\b[^<>]{0,300}>/gi, '\n').replace(/<\/?[a-zA-Z!][^<>]{0,1000}>/g, ' ');
/** 태그와 엔티티를 벗긴 글 (줄바꿈은 남김). 엔티티로 적힌 태그도 벗긴다 */
const plain = v => (typeof v === 'string' || typeof v === 'number' ? untag(unescape(untag(String(v).slice(0, 20_000)))) : '');
// 보이지 않는 글자(제어 문자 · 너비 없는 글자 · 글 방향을 바꾸는 글자)도 지운다
const tidy = s => s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
const cut = (s, n) => { const c = [...s]; return c.length > n ? `${c.slice(0, n - 1).join('').trimEnd()}…` : s; };
const line = (v, n = MAX_LINE) => cut(tidy(plain(v)), n);
const list = v => (Array.isArray(v) ? v : v == null ? [] : [v]);
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const number = v => { const n = Number(String(v ?? '').replace(/,/g, '').trim()); return Number.isFinite(n) && n > 0 ? n : 0; };

/** 페이지 안의 JSON-LD 덩어리들 */
function ldBlocks(html) {
  const out = [], open = /<script\b/gi, close = /<\/script/gi;
  for (let m; (m = open.exec(html));) {
    const head = html.indexOf('>', m.index);
    if (head < 0) break;
    close.lastIndex = head;
    const end = close.exec(html);
    if (!end) break;
    open.lastIndex = end.index + 8;
    if (!/application\/ld\+json/i.test(html.slice(m.index, Math.min(head, m.index + 1000)))) continue;
    const raw = html.slice(head + 1, end.index).replace(/^\s*(?:<!--|\/\*<!\[CDATA\[\*\/|<!\[CDATA\[)|(?:-->|\]\]>)\s*$/g, '');
    try { out.push(JSON.parse(raw)); }
    catch { try { out.push(JSON.parse(raw.replace(/[\u0000-\u001f]/g, ' '))); } catch { /* 깨진 덩어리는 없는 것으로 */ } } // 글 안에 줄바꿈을 그대로 넣은 사이트가 있다
  }
  return out;
}
const isRecipe = o => list(o['@type']).some(t => typeof t === 'string' && /^(?:https?:\/\/schema\.org\/)?Recipe$/i.test(t));
function recipesIn(v, out = [], depth = 0) {
  if (depth > 6 || out.length >= 20) return out;
  if (Array.isArray(v)) { for (const x of v.slice(0, 200)) recipesIn(x, out, depth + 1); return out; }
  if (!isObj(v)) return out;
  if (isRecipe(v)) out.push(v);
  else for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage']) recipesIn(v[k], out, depth + 1);
  return out;
}

/** schema.org image(글자 · 목록 · ImageObject)에 적힌 주소들, 앞의 열 개까지. 그림 주소를 '@id' 에만 적은 사이트도 있다 */
function imagesIn(v, out = [], depth = 0) {
  if (out.length >= 10 || depth > 4) return out;
  if (typeof v === 'string') { if (v.trim() && v.length <= 2000) out.push(v.trim()); }
  else if (Array.isArray(v)) for (const x of v.slice(0, 10)) imagesIn(x, out, depth + 1);
  else if (isObj(v)) for (const x of v.contentUrl || v.url ? [v.contentUrl, v.url] : [/^[^#]+\.(?:jpe?g|png|webp|avif|gif)(?:\?[^#]*)?$/i.test(String(v['@id'] ?? '').slice(0, 2000)) && v['@id']]) imagesIn(x, out, depth + 1);
  return out;
}
/** '@id' 로 가리키기만 한 사진('…/#primaryimage')은 같은 페이지의 그 이름표를 단 ImageObject 로 바꾼다 */
function namedImages(v, blocks) {
  const all = list(v).slice(0, 10), named = x => isObj(x) && x['@id'] && !x.contentUrl && !x.url;
  if (!all.some(named)) return all;
  const nodes = blocks.flatMap(b => (isObj(b) ? list(b['@graph']) : list(b))).slice(0, 500).filter(n => isObj(n) && list(n['@type']).includes('ImageObject') && (n.contentUrl || n.url));
  return all.map(x => (named(x) && nodes.find(n => n['@id'] === x['@id'])) || x);
}
/** 그 가운데 쓸 수 있는 첫 번째 것의 https 주소, 없으면 ''. 주소만 보고 사진은 받지 않는다 */
function photoOf(images, base) {
  for (const s of images) { try { const u = openable(new URL(unescape(s), base).href.replace(/^http:/, 'https:')).href; if (u.length <= MAX_PHOTO) return u; } catch { /* 다음 것 */ } }
  return '';
}
/** 같은 사진인지 견주는 글자: 크기만 다른 주소(photo-300x200.jpg · photo.jpg?w=300)는 같은 것으로 */
const photoKey = s => { const u = new URL(s); return u.host + u.pathname.replace(/-\d{2,4}x\d{2,4}(?=\.\w+$)/, '') + (/\.(?:jpe?g|png|webp|gif|avif)$/i.test(u.pathname) ? '' : u.search); };

/** 순서가 적힌 글들 { text, step(사이트가 한 단계로 나눠 둔 것), images(그 단계의 사진 주소들) }: 글자 하나 · 글자 목록 · HowToStep · HowToSection · ItemList 를 차례대로 */
function stepsIn(v, out = [], depth = 0) {
  if (depth > 6 || out.length >= 200) return out;
  const add = (x, step, images = []) => { const text = plain(x); if (tidy(text)) out.push({ text, step, images }); return !!tidy(text); };
  if (Array.isArray(v)) for (const x of v.slice(0, 200)) stepsIn(x, out, depth + 1);
  else if (isObj(v)) {
    const kids = v.itemListElement ?? v.steps, from = out.length;
    if (add(v.text, true, imagesIn([v.image, ...list(kids).slice(0, 9).map(k => k?.image)]))) return out; // 사진을 단계 안(HowToDirection)에 둔 사이트도 있다
    if (kids) {
      stepsIn(kids, out, depth + 1);
      // 단계의 사진은 그 단계에서 나온 첫 줄에. 묶음(HowToSection)의 사진은 어느 단계의 것인지 알 수 없어서 쓰지 않는다
      if (out.length > from && !out.slice(from).some(x => x.images.length) && list(v['@type']).some(t => typeof t === 'string' && /(?:^|\/)HowToStep$/i.test(t))) out[from].images = imagesIn(v.image);
    } else if (v.item) stepsIn(v.item, out, depth + 1);
    else add(v.name, true, imagesIn(v.image));
  } else if (typeof v === 'string') add(v, false);
  return out;
}
/** 긴 글을 문장에서 끊어 max 글자쯤씩 묶는다. 마침표 뒤가 소문자나 숫자면 줄인 말(ca. 20 Min. kochen)로 보고 끊지 않는다 */
function pieces(text, max) {
  if (text.length <= max) return text ? [text] : [];
  const out = [];
  for (const s of text.replace(/([.!?…]["'”’)\]]*) (?=["“‘(¿¡]?[\p{Lu}\p{Lo}])/gu, '$1\n').replace(/([。！？][」』）]*)(?!$)/g, '$1\n').split('\n')) {
    const last = out.at(-1), both = last && `${last}${/[。！？」』）]$/.test(last) ? '' : ' '}${s}`;
    if (both && both.length <= max) out[out.length - 1] = both; else out.push(s);
  }
  return out;
}
/** 순서 한 줄씩 [글, 사진 주소들]. 글 하나에 다 적은 사이트면 줄과 문장으로 나누고, 이미 나눠 둔 것은 그대로(너무 긴 것만 끊음) */
function stepsOf(v) {
  const all = stepsIn(v), alone = all.length === 1;
  return all.flatMap(({ text, step, images }) => (step && !alone ? [text] : text.split('\n')).flatMap(t => pieces(tidy(t), alone ? 200 : MAX_STEP)).map((t, i) => [cut(t, MAX_STEP), i ? [] : images])).slice(0, MAX_STEPS);
}
/** 줄마다의 사진(없는 줄은 '', 한 장도 없으면 빈 목록). 대표 사진이나 똑같은 그림 하나를 단계마다 넣어 둔 것은 그 단계의 사진이 아니다 */
function stepPhotosOf(rows, hero, base) {
  const photos = rows.map(([, images]) => photoOf(images, base)).map(p => (p && (!hero || photoKey(p) !== photoKey(hero)) ? p : '')), keys = photos.filter(Boolean).map(photoKey);
  return !keys.length || (keys.length > 1 && new Set(keys).size === 1) ? [] : photos;
}
const minutesOf = v => {
  const m = typeof v === 'string' && /^P(?:0{1,4}Y)?(?:0{1,4}M)?(?:(\d{1,3})D)?(?:T(?:(\d{1,4})H)?(?:(\d{1,5})M)?(?:[\d.]{1,8}S)?)?$/i.exec(v.trim());
  return m ? Number(m[1] || 0) * 1440 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : 0;
};
/** 몇 인분인지: 그 페이지에 적힌 글자 그대로('4 servings' · '2인분'), 숫자만 있으면 숫자 */
function servingsOf(v) {
  const all = list(v).map(x => line(x, 30)).filter(Boolean);
  return all.find(x => !/^\d+$/.test(x)) || all[0] || '';
}
// 다섯 점 만점일 때만: 다른 만점을 다섯 점으로 고쳐 적으면 그 페이지의 값이 아니다
function ratingOf(a) {
  const r = list(a).find(isObj) ?? {}, n = number(r.ratingValue), best = number(r.bestRating) || 5;
  return { rating: best === 5 && n <= 5 ? Math.round(n * 10) / 10 : 0, reviews: Math.round(number(r.reviewCount) || number(r.ratingCount)) };
}
const plainPath = s => { try { return decodeURI(s); } catch { return s; } }; // 한글 길을 그대로 적은 것과 %로 적은 것을 같게
const pathOf = u => { try { const x = new URL(u); return x.hostname.replace(/^(?:www|m)\./, '') + x.pathname.replace(/\/$/, ''); } catch { return ''; } };

/** 레시피 페이지 → 레시피 하나. 이름과 재료나 순서가 없으면 null. 여럿이면 이 페이지를 가리키는 것, 없으면 첫 번째 */
export function readRecipe(html, url) {
  const blocks = ldBlocks(html), found = blocks.flatMap(b => recipesIn(b)), here = pathOf(url);
  const self = r => [r.url, r['@id'], isObj(r.mainEntityOfPage) ? r.mainEntityOfPage['@id'] : r.mainEntityOfPage].some(u => typeof u === 'string' && pathOf(u) === here);
  for (const r of [...found.filter(self), ...found.filter(r => !self(r))]) {
    const title = line(r.name ?? r.headline, 120);
    const ingredients = list(r.recipeIngredient ?? r.ingredients).slice(0, 200).flatMap(v => plain(v).split(/\n/)).map(v => cut(tidy(v), MAX_LINE)).filter(Boolean).slice(0, MAX_INGREDIENTS);
    const rows = stepsOf(r.recipeInstructions);
    if (!title || (!ingredients.length && !rows.length)) continue;
    const photo = photoOf(imagesIn(namedImages(r.image, blocks)), url);
    const by = list(r.author).map(a => line(isObj(a) ? a.name : a, 60)).filter(Boolean).slice(0, 3).join(', ');
    return { title, by, ...ratingOf(r.aggregateRating), views: '', servings: servingsOf(r.recipeYield), minutes: minutesOf(r.totalTime) || minutesOf(r.prepTime) + minutesOf(r.cookTime), ingredients, steps: rows.map(([t]) => t), photo, stepPhotos: stepPhotosOf(rows, photo, url) };
  }
  return null;
}

/** 페이지가 적어 둔 사이트 이름(og:site_name), 없으면 호스트 이름 */
export function siteOf(html, url) {
  for (let i = -1, n = 0; n < 5 && (i = html.indexOf('og:site_name', i + 1)) >= 0; n++) {
    const from = html.lastIndexOf('<', i);
    if (i - from > 500 || !/^<meta\b/i.test(html.slice(from, from + 6))) continue;
    const tag = html.slice(from, i + 500).split('<')[1], m = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(tag), name = m && line(m[1] ?? m[2] ?? m[3], 60);
    if (name) return name;
  }
  return new URL(url).hostname.replace(/^www\./, '');
}

/* ── 검색 화면 → 레시피 페이지일 것 같은 주소 ── */
/** 견주는 글자: 띄어쓰기 · 기호 · 대소문자 · 악센트를 없앤 것 */
const squeeze = s => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
const NOT_FOOD = /^(?:recipes?|레시피|황금레시피|조리법|만드는|만들기|만드는법|끓이는|끓이기|끓이는법|법|レシピ|作り方|食谱|食譜|做法|recetas?|recettes?|rezepte?|ricett[ae]|receitas?)$/i;
const PARTS = /[|｜:：,，、()（）[\]【】「」『』!！?？~〜～–—/·•\n]+| - /;
/** 요리 이름 → 글이 그 요리를 말하는지 보는 함수. 낱말이 모두 들어 있어야 한다(영어의 복수는 떼고).
    거기 붙은 far(글)은 이름에서 먼 정도: 0 이름뿐 · 1 덧붙은 글자가 이름만큼까지 · 2 이름의 두 배까지 · 3 그보다 많음. 이름의 낱말 사이에 다른 말이 끼면(Chicken Lentil Soup) 한 단계 멀다.
    제목은 기호로 나눈 토막 가운데 이름이 든 가장 가까운 것만 본다 */
export function matcher(q) {
  const all = q.split(/\s+/), food = all.filter(w => !NOT_FOOD.test(w)), words = (food.length ? food : all).map(squeeze).filter(Boolean).map(w => (/^[a-z]{5,}$/.test(w) ? w.replace(/e?s$/, '') : w));
  if (!words.length) return null;
  const match = text => { const t = squeeze(text); return words.every(w => t.includes(w)); }, name = words.join(''), size = Math.max(name.length, /[a-z]/.test(name) ? 8 : 2); // 짧은 이름(국 · pasta)에는 덧붙는 말이 길어 보이지 않게
  const over = text => {
    const t = squeeze(text.split(/\s+/).filter(w => !NOT_FOOD.test(w)).join('').replace(/の?(?:レシピ|作り方)|的?做法|食[谱譜]|\p{N}/gu, ''));
    return words.reduce((rest, w) => rest.replaceAll(w, ''), t).length / size + (t.includes(name) ? 0 : 1);
  };
  match.far = text => {
    const t = text.slice(0, 1000), parts = t.split(PARTS).filter(match), least = (parts.length || !match(t) ? parts : [t]).reduce((n, p) => Math.min(n, over(p)), Infinity);
    return Math.min(3, Math.max(0, Math.ceil(least - 0.15))); // 조금 다른 것(영어의 복수)은 같은 이름으로
  };
  return match;
}
// 같은 사이트: 등록 도메인이 같은 곳. 공개 접미사 목록을 들이지 않고, 나라 도메인 앞의 흔한 두 번째 칸(co.kr · com.au …)만 안다. 넉넉하게 봐도 읽는 것은 같은 규칙을 거친다
const siteKey = host => { const p = host.replace(/\.$/, '').split('.'); return p.slice(p.at(-1).length === 2 && /^(?:com?|net|org|edu|gov?|gob|gouv|ac|or|ne|re|pe|nom|web)$/.test(p.at(-2)) ? -3 : -2).join('.'); };
const attr = (tag, name) => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag); return m ? m[1] ?? m[2] ?? m[3] : ''; };
/** 화면의 링크 [주소, 글자(링크 글 · title · 이미지 alt)] */
function linksIn(html) {
  return html.split(/<a(?=\s)/i, 5000).slice(1).map(part => { // 링크 안에는 링크가 없어서, 다음 링크 앞까지가 이 링크
    const end = part.search(/<\/a\b/i), all = part.slice(0, Math.min(end < 0 ? 300 : end, 6000)), head = all.split('<')[0], alts = all.split(/<img(?=\s)/i).slice(1).map(x => attr(x, 'alt'));
    return [attr(head, 'href'), [attr(head, 'title'), attr(head, 'aria-label'), ...alts, all.replace(/^[^>]*>/, '')].map(plain).join('\n')];
  });
}
/** 화면의 JSON-LD 에 적힌 목록(ItemList)과 레시피들 [주소, 이름] */
function listedIn(html) {
  const out = [], walk = (v, depth) => {
    if (depth > 6 || out.length >= 60) return;
    if (Array.isArray(v)) { for (const x of v.slice(0, 200)) walk(x, depth + 1); return; }
    if (!isObj(v)) return;
    if (isRecipe(v)) out.push([v.url ?? v['@id'] ?? v.mainEntityOfPage, v.name]);
    else if (list(v['@type']).some(t => typeof t === 'string' && /(?:^|\/)ItemList$/.test(t))) for (const x of list(v.itemListElement).slice(0, 60)) { if (isObj(x)) { const it = isObj(x.item) ? x.item : { url: x.item }; out.push([x.url ?? it.url ?? it['@id'], x.name ?? it.name]); } }
    else for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement']) if (!/Breadcrumb/.test(String(v['@type']))) walk(v[k], depth + 1);
  };
  walk(ldBlocks(html), 0);
  return out;
}
/** 주소의 모양: 숫자가 있거나 긴 칸과 마지막 칸은 무엇이든 같은 것으로. /recipe/123 과 /recipe/456 이 같다 */
const shapeOf = u => `${u.hostname.replace(/^(?:www|m)\./, '')}/${u.pathname.split('/').filter(Boolean).map((s, i, all) => (i === all.length - 1 || /\d/.test(s) || s.length > 20 ? '*' : s)).join('/')}?${[...u.searchParams.keys()]}`;
const NEAR = 12; // 이보다 뒤의 것은 이름이 더 가까워도 앞으로 당기지 않는다: 사이트가 매긴 차례에도 뜻이 있다
/** 검색 화면 하나 → 같은 사이트의 후보 주소들. 화면의 JSON-LD 목록이 먼저, 그다음 글자가 요리 이름과 맞는 링크를 같은 모양끼리 묶어 많은 묶음부터:
    검색 결과는 같은 모양이 되풀이되고, 추천 검색어 · 상품 · 분류는 그보다 적다. 묶음 안에서는 화면의 앞쪽 것들을 요리 이름에 가까운 것부터, 같으면 화면 차례 */
export function candidates(html, url, match) {
  const here = new URL(url), inPath = match(plainPath(here.pathname)) ? shapeOf(here) : '', texts = new Map(), listed = [], groups = new Map();
  const key = href => {
    if (typeof href !== 'string' || !href.trim()) return '';
    let u; try { u = openable(unescape(href.trim()).slice(0, 2000), here); } catch { return ''; }
    // 이 화면과 길이 같거나, 검색어를 길에 적는 화면이면 모양이 같은 것은 다른 검색 · 다음 쪽 · 정렬
    return siteKey(u.hostname) === siteKey(here.hostname) && u.pathname !== '/' && u.pathname !== here.pathname && shapeOf(u) !== inPath ? u.href : '';
  };
  for (const [href, text] of linksIn(html)) { const k = key(href); if (k) texts.set(k, `${texts.get(k) ?? ''}\n${text}`); } // 사진과 이름이 따로 링크인 화면이 많아서 같은 주소의 글자를 모은다
  for (const [href, name] of listedIn(html)) { const k = key(href), text = plain(name) || texts.get(k) || ''; if (k && (!text.trim() || match(text))) { listed.push(k); texts.set(k, text); } }
  for (const [k, text] of texts) if (match(text)) { const shape = shapeOf(new URL(k)); if (groups.has(shape)) groups.get(shape).push(k); else groups.set(shape, [k]); }
  const near = keys => [...keys.slice(0, NEAR).map(k => [match.far(texts.get(k)), k]).sort((a, b) => a[0] - b[0]).map(x => x[1]), ...keys.slice(NEAR)];
  const out = new Set();
  for (const keys of [listed, ...[...groups.values()].sort((a, b) => b.length - a.length)]) { if (out.size >= 100) break; for (const k of near(keys)) out.add(k); }
  return [...out].slice(0, 100);
}

/* ── robots.txt (RFC 9309) ── */
const BOT = 'RecipeReader', MAX_RULES = 5000;
/** robots.txt → 우리가 따를 규칙 [[길, 허용인지]]. 우리 이름으로 적은 것이 있으면 그것만, 없으면 * 에 적은 것 */
export function robotsRules(text) {
  const mine = [], any = [];
  let named = false, agents = new Set(), open = false;
  for (const raw of text.split(/[\r\n]+/)) {
    const row = raw.split('#')[0], i = row.indexOf(':');
    if (i < 0) continue;
    const key = row.slice(0, i).replace('\ufeff', '').trim().toLowerCase(), v = row.slice(i + 1).trim();
    if (key === 'user-agent') {
      if (open) { agents = new Set(); open = false; }
      const name = /^(?:\*|[a-z_-]+)/i.exec(v)?.[0].toLowerCase();
      if (name === BOT.toLowerCase()) { named = true; agents.add(mine); } else if (name === '*') agents.add(any);
    } else if (key === 'allow' || key === 'disallow') {
      open = true;
      if (v) for (const to of agents) to.push([plainPath(v.slice(0, 2000)), key === 'allow']);
    }
  }
  const rules = named ? mine : any;
  return rules.length > MAX_RULES ? [['/', false]] : rules; // 너무 많으면 다 볼 수 없으니 읽지 않는 사이트로
}
/** 규칙의 길(* = 아무 글자나, 끝의 $ = 여기서 끝)이 이 주소에 맞는지. 뒤로 돌아가며 맞추지 않아서 일부러 길게 적은 규칙에도 오래 붙들리지 않는다 */
function robotsHit(rule, path) {
  const end = rule.endsWith('$'), parts = (end ? rule.slice(0, -1) : rule).split('*'), last = parts.pop();
  let at = 0;
  for (const [i, p] of parts.entries()) {
    const k = i ? path.indexOf(p, at) : path.startsWith(p) ? 0 : -1;
    if (k < 0) return false;
    at = k + p.length;
  }
  if (!parts.length) return end ? path === last : path.startsWith(last);
  return end ? path.length - last.length >= at && path.endsWith(last) : path.indexOf(last, at) >= 0;
}
/** 가장 길게 맞은 규칙을 따르고, 길이가 같으면 허용, 맞은 것이 없어도 허용 */
export function robotsAllow(rules, path) {
  const here = plainPath(path);
  let best = -1, ok = true;
  for (const [rule, allow] of rules) {
    if ((rule.length > best || (rule.length === best && allow)) && robotsHit(rule, here)) { best = rule.length; ok = allow; }
  }
  return ok;
}

/* ── 바깥 주소 ── */
const V4 = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) V4.addSubnet(net, bits, 'ipv4');
// IPv6 은 공개 대역(2000::/3)만 받고, 그 안에서 IPv4 를 품거나 특별한 대역은 뺀다
const V6 = new BlockList(), V6_NO = new BlockList();
V6.addSubnet('2000::', 3, 'ipv6');
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) V6_NO.addSubnet(net, bits, 'ipv6');
export const isPublic = ip => { const v = isIP(ip); return v === 4 ? !V4.check(ip, 'ipv4') : v === 6 && V6.check(ip, 'ipv6') && !V6_NO.check(ip, 'ipv6'); };

const refused = () => new Fail(400, 'bad_request', 'url is not allowed');
/** 이름을 풀어 모두 공개 주소일 때만 그 주소를 연결에 넘긴다: 확인한 주소와 연결하는 주소가 늘 같다 */
export const publicLookup = (resolve = dns.lookup) => (host, options, cb) => resolve(host, { family: options.family, hints: options.hints, all: true }, (e, all) => {
  if (e) return cb(e);
  if (!all.length || !all.every(a => isPublic(a.address))) return cb(refused());
  return options.all ? cb(null, all) : cb(null, all[0].address, all[0].family);
});

/** 열어도 되는 주소인지: https · 443 · 사용자 이름 없음 · 호스트가 IP 가 아님 */
export function openable(text, base) {
  let u;
  try { u = new URL(text, base); } catch { throw refused(); }
  if (u.protocol !== 'https:' || u.port || u.username || u.password || !u.hostname || u.hostname.startsWith('[') || isIP(u.hostname.replace(/\.$/, ''))) throw refused();
  u.hash = '';
  return u;
}

const HEADERS = { 'user-agent': `Mozilla/5.0 (compatible; ${BOT}/1.0)`, accept: 'text/html,application/xhtml+xml,text/plain;q=0.5', 'accept-language': '*', 'accept-encoding': 'gzip, deflate, br' };
function request(u, signal) {
  const fake = recipeStand() && u.hostname.endsWith('.test') ? new URL(recipeStand()) : null;
  return new Promise((ok, no) => {
    const o = { method: 'GET', headers: HEADERS, signal, agent: false, path: u.pathname + u.search };
    const req = fake ? http.request({ ...o, host: fake.hostname, port: fake.port, headers: { ...HEADERS, host: u.hostname } })
      : https.request({ ...o, host: u.hostname, port: 443, lookup: publicLookup() });
    req.on('error', no); req.on('response', ok); req.end();
  });
}
const CLOSED = new Error('robots.txt does not allow it');
/** 주소를 열어 { u(넘겨준 뒤의 주소), res }. 넘겨줄 때마다 열어도 되는 주소인지 다시 보고, may 가 있으면 읽어도 되는 곳인지(robots.txt)도 묻는다 */
async function open(u, signal, may) {
  for (let hop = 0; ; hop++) {
    if (may && !(await may(u))) throw CLOSED;
    const res = await request(u, signal);
    if (![301, 302, 303, 307, 308].includes(res.statusCode) || !res.headers.location) return { u, res };
    res.destroy();
    if (hop >= RECIPE_HOPS) throw refused();
    u = openable(res.headers.location, u);
  }
}
/** 본문을 압축을 풀며 max 바이트까지 → { all, over(더 있음) } */
async function bodyOf(res, max) {
  const unzip = { gzip: createGunzip, 'x-gzip': createGunzip, deflate: createInflate, br: createBrotliDecompress }[String(res.headers['content-encoding'] || '').trim().toLowerCase()];
  const body = unzip ? unzip() : res, chunks = [];
  if (unzip) { res.on('error', e => body.destroy(e)); res.on('aborted', () => body.destroy(new Error('aborted'))); res.pipe(body); }
  let size = 0;
  try {
    for await (const c of body) { size += c.length; chunks.push(c); if (size > max) break; }
  } finally { res.destroy(); }
  return { all: Buffer.concat(chunks), over: size > max };
}
const decoder = (type, head) => {
  const name = /charset\s*=\s*["']?([\w-]{2,20})/i.exec(type)?.[1] || /<meta[^<>]{0,200}charset\s*=\s*["']?([\w-]{2,20})/i.exec(head)?.[1];
  try { return new TextDecoder(name || 'utf-8'); } catch { return new TextDecoder(); }
};
/** 페이지 하나 → { url(넘겨준 뒤의 주소), html }. 답은 왔지만 읽을 것이 아니면 html 이 '' . 답이 없거나 사이트가 막으면 던진다 */
async function readPage(from, signal, may) {
  const { u, res } = await open(from, AbortSignal.any([signal, AbortSignal.timeout(RECIPE_PAGE_MS)]), may), status = res.statusCode, type = String(res.headers['content-type'] || '');
  if (status !== 200 || !/^\s*text\/html\b/i.test(type) || Number(res.headers['content-length']) > RECIPE_MAX_BYTES) {
    res.destroy();
    if (status === 429 || status === 401 || status === 403 || status >= 500) throw new Error('site refused');
    return { url: u.href, html: '' };
  }
  const { all, over } = await bodyOf(res, RECIPE_MAX_BYTES);
  return { url: u.href, html: over ? '' : decoder(type, all.subarray(0, 4096).toString('latin1')).decode(all) };
}
async function readOne(u, signal, may) {
  const p = await readPage(u, signal, may), recipe = readRecipe(p.html, p.url);
  return recipe && JSON.parse(JSON.stringify({ url: p.url, site: siteOf(p.html, p.url), ...recipe })); // 잘라 낸 글자가 몇 MB 짜리 페이지를 메모리에 붙들고 있지 않게 새로 적는다
}

/* 호스트마다 robots.txt 를 메모리에 잠깐. 없으면(404) 모두 허용, 그 밖에 읽지 못하면 그 사이트는 읽지 않는다 */
const robots = new Map();
async function readRobots(host) {
  const { res } = await open(new URL(`https://${host}/robots.txt`), AbortSignal.timeout(RECIPE_ROBOTS_MS));
  if (res.statusCode === 200) return robotsRules((await bodyOf(res, 500_000)).all.toString('utf8'));
  res.destroy();
  return res.statusCode === 404 ? [] : null;
}
async function mayRead(u, now) {
  let kept = robots.get(u.hostname);
  if (!kept || kept.until <= now) {
    kept = { until: now + RECIPE_MEMO_MS, rules: readRobots(u.hostname).catch(() => null) };
    robots.delete(u.hostname); robots.set(u.hostname, kept);
    if (robots.size > RECIPE_ROBOTS) robots.delete(robots.keys().next().value); // 오래된 것부터
  }
  const rules = await kept.rules;
  return !!rules && robotsAllow(rules, u.pathname + u.search);
}

/* ── 찾기 ── */
const shuffle = all => all.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
/** 표에서 어느 말의 사이트를 볼지: 요리 이름의 글자가 먼저, 여러 말이 쓰는 글자(한자 · 라틴)는 lang 으로. 표에 없는 글자면 '' */
export function tongueOf(q, lang) {
  const mine = /^[a-z]{2,3}(?![a-z])/i.exec(lang)?.[0].toLowerCase() ?? '';
  if (/\p{Script=Hangul}/u.test(q)) return 'ko';
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(q)) return 'ja';
  if (/\p{Script=Han}/u.test(q)) return mine === 'ja' ? 'ja' : 'zh';
  return !/\p{Script=Latin}/u.test(q) ? '' : !['ko', 'ja', 'zh'].includes(mine) && Object.hasOwn(recipeSites(), mine) ? mine : 'en';
}
/** 볼 검색 화면들: 받은 것 모두 + 표에서 섞어 고른 것, 사이트마다 하나. 받은 것이 표에 있는 사이트면 확인해 둔 그 사이트의 주소로 바꾼다 */
export function screensFor({ q, pages, tongue, only }) {
  const sites = recipeSites(), fill = t => new URL(t.replace('{q}', encodeURIComponent(q))), key = u => siteKey(u.hostname);
  const known = new Map(Object.values(sites).flat().map(fill).map(u => [key(u), u])), out = new Map(pages.map(u => [key(u), known.get(key(u)) ?? u]));
  if (!only && Object.hasOwn(sites, tongue)) for (const u of shuffle(sites[tongue].map(fill))) if (out.size < RECIPE_SCREENS) out.set(key(u), u);
  return shuffle([...out.values()]);
}
const spot = url => pathOf(url) + new URL(url).search;
const liked = r => Math.max(0, r.rating - 3) * Math.log10(1 + r.reviews); // 별 셋을 보통으로 보고 그보다 높은 만큼에, 후기 수를 곱한다(수백 배씩 차이가 나서 자릿수로)
/** 사이트마다 많아야 셋씩, 모두 합쳐 셋: 사이트마다 하나씩 먼저. 차례는 사이트 안에서만 매기고(이름이 가까운 것 → 별점과 후기 → 화면 차례) 사이트끼리는 섞는다. 별점을 적지 않는 사이트가 밀리지 않게 */
export function choose(sites) {
  const lists = shuffle(sites.filter(l => l.length)).map(l => [...l].sort((a, b) => a.far - b.far || liked(b.recipe) - liked(a.recipe) || a.at - b.at));
  lists.sort((a, b) => (a[0].far === 3) - (b[0].far === 3)); // 이름이 먼 것밖에 없는 사이트는 뒤로
  return Array.from({ length: RECIPE_ITEMS }, (_, i) => lists.flatMap(l => l[i] ?? [])).flat().slice(0, RECIPE_ITEMS).map(x => x.recipe);
}
/** 검색 화면들을 열고, 화면이 오는 대로 그 사이트의 후보를 읽는다. 서로 다른 사이트 셋이 모이면 나머지는 그만둔다. 막히거나 답하지 않는 곳은 없는 것으로 */
async function search({ screens, match, signal, tally, now }) {
  const stop = new AbortController(), until = AbortSignal.any([signal, stop.signal]), may = u => mayRead(u, now), going = new Set(), seen = new Set();
  const sites = screens.map(screen => ({ screen, queue: null, got: [], busy: 0, tried: 0 })); // queue 가 null 이면 화면을 아직 못 봄
  let left = RECIPE_PAGES, due = Infinity;
  const start = (s, job) => {
    s.busy++; tally.pages++;
    const p = job.catch(e => { if (!stop.signal.aborted) tally[e === CLOSED ? 'closed' : 'failed']++; }).finally(() => { s.busy--; s.queue ??= []; going.delete(p); });
    going.add(p);
  };
  const look = async s => { const p = await readPage(s.screen, until, may); s.queue = [...new Map(candidates(p.html, p.url, match).map(u => [spot(u), new URL(u)])).values()]; };
  const read = async (s, u, at) => {
    const r = await readOne(u, until, may);
    if (r && r.ingredients.length && r.steps.length && match(r.title) && !seen.has(spot(r.url))) { seen.add(spot(r.url)); s.got.push({ recipe: r, far: match.far(r.title), at }); }
    else if (!r) { const same = shapeOf(u); s.queue.sort((a, b) => (shapeOf(a) === same) - (shapeOf(b) === same)); } // 레시피가 아닌 글이 섞인 사이트: 모양이 다른 주소부터
  };
  const more = s => !s.queue || (s.queue.length > 0 && s.tried < RECIPE_SITE_PAGES);
  /** 열 것이 있으면 하나 연다. 사이트마다 두 장(사이트가 적으면 더)을 얻을 때까지, 덜 연 사이트부터, 한 사이트에 한꺼번에 세 장까지만. 세 장째부터는 아직 두 장을 못 연 사이트의 몫을 남기고 */
  const openNext = () => {
    const fresh = sites.find(s => !s.queue && !s.busy);
    if (fresh) { start(fresh, look(fresh)); return true; }
    const want = Math.max(2, Math.ceil(RECIPE_SITE_PAGES / sites.filter(s => s.busy || s.got.length || more(s)).length));
    const s = sites.filter(x => x.queue && more(x) && x.busy < 3 && x.busy + x.got.length < want).sort((a, b) => a.tried - b.tried)[0];
    const kept = s && s.tried >= 2 ? sites.reduce((n, x) => n + (more(x) ? Math.max(0, 2 - x.tried) : 0), 0) : 0;
    if (!s || left <= kept) return false;
    left--; start(s, read(s, s.queue.shift(), s.tried++));
    return true;
  };
  while (!signal.aborted) {
    while (going.size < RECIPE_OPENS && openNext());
    const found = sites.filter(s => s.got.some(x => x.far < 3)), t = Date.now();
    if (!going.size || found.filter(s => !s.busy).length >= RECIPE_ITEMS) break;
    if (found.length >= RECIPE_ITEMS) due = Math.min(due, t + RECIPE_LATE_MS); // 셋은 모였고 같은 사이트의 더 나은 것만 기다리는 중
    else if (sites.reduce((n, s) => n + s.got.length, 0) >= RECIPE_ITEMS) due = Math.min(due, t + 4 * RECIPE_LATE_MS); // 줄 것은 있고 다른 사이트를 기다리는 중
    if (due <= t) break;
    await Promise.race([...going, ...(due < Infinity ? [wait(due - t, null, { ref: false })] : [])]);
  }
  stop.abort();
  tally.sites = sites.filter(s => s.got.length).length;
  return choose(sites.map(s => s.got));
}

/* 메모리에만 있는 것: 같은 찾기의 답 · 사람마다 부른 때 · 사람마다 오늘 찾은 수 · 지금 읽는 수 */
const memo = new Map(), calls = new Map(), finds = new Map();
let memoChars = 0, running = 0, findDay = '';
const busy = () => new Fail(429, 'recipes_busy', 'try again later');
const forget = key => { memoChars -= memo.get(key).chars; memo.delete(key); };
function remember(key, items, now) {
  const chars = JSON.stringify(items).length;
  if (memo.has(key)) forget(key);
  memo.set(key, { items, chars, until: now + RECIPE_MEMO_MS }); memoChars += chars;
  for (const [k, v] of memo) { if (v.until > now && memoChars <= RECIPE_MEMO_CHARS) break; forget(k); } // 오래된 것부터
}
function countCall(uid, now) {
  const mine = (calls.get(uid) ?? []).filter(t => t > now - 60_000);
  if (mine.length >= RECIPE_PER_MINUTE) throw busy();
  calls.delete(uid); calls.set(uid, [...mine, now]);
  for (const [k, v] of calls) { if (v.at(-1) > now - 60_000) break; calls.delete(k); }
}
function countFind(uid, now) {
  const day = kstDay(now), n = (day === findDay && finds.get(uid)) || 0;
  if (day !== findDay) { findDay = day; finds.clear(); }
  if (n >= RECIPE_PER_DAY) throw busy();
  finds.set(uid, n + 1);
}

export async function findRecipes({ uid, body, now = Date.now() }) {
  const bad = new Fail(400, 'bad_request', 'send either q or url');
  if (!isObj(body) || (body.q === undefined) === (body.url === undefined)) throw bad;
  const address = v => { if (typeof v !== 'string' || v.length > 2000) throw bad; return openable(v.trim()); };
  let match = null, ask = null, url = null, slot = '';
  if (body.q !== undefined) {
    const q = typeof body.q === 'string' && body.q.length <= 400 ? tidy(body.q.normalize('NFC')) : '';
    const { pages = [], lang = '', only = false } = body;
    if (!q || [...q].length > 40 || !Array.isArray(pages) || pages.length > RECIPE_YOURS || typeof lang !== 'string' || lang.length > 40 || typeof only !== 'boolean' || (only && !pages.length)) throw bad;
    match = matcher(q); ask = { q, pages: pages.map(address), tongue: only ? '' : tongueOf(q, lang), only };
    if (!match) throw bad;
    slot = JSON.stringify([q.toLowerCase(), only, ask.tongue, ...ask.pages.map(String)]);
  } else url = address(body.url);
  countCall(uid, now);
  const kept = slot && memo.get(slot);
  if (kept && kept.until > now) return { items: kept.items };
  if (running >= RECIPE_AT_ONCE) throw busy();
  if (slot) countFind(uid, now);
  running++;
  const signal = AbortSignal.timeout(RECIPE_TOTAL_MS), tally = { pages: 0, failed: 0, closed: 0 };
  let items = null, why = '';
  try {
    if (slot) {
      items = await search({ screens: screensFor(ask), match, signal, tally, now });
      if (items.length || !tally.failed) remember(slot, items, now);
    } else {
      tally.pages++;
      const one = await readOne(url, signal); // 사람이 직접 준 주소라 robots.txt 를 보지 않고 그 한 장만
      items = one ? [one] : [];
    }
  } catch (e) {
    if (e instanceof Fail) throw e;
    why = e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'timeout' : 'failed';
  } finally {
    running--;
    logger.info('recipes', { by: slot ? 'search' : 'url', ...tally, found: items?.length ?? 0, why, ms: Date.now() - now });
  }
  if (!items) throw new Fail(502, 'recipes_unavailable', 'site did not answer');
  return { items };
}
