// 레시피 찾기 (POST /recipes): 앱의 AI 가 고른 레시피 사이트의 검색 화면이나 사용자가 준 주소를 읽어 schema.org Recipe 자료(JSON-LD)만 꺼내 준다.
// 어느 사이트를 볼지는 부르는 쪽이 정한다: 여기에는 사이트 이름을 적지 않는다. 내용은 늘 돌려주는 그 주소에서 읽은 것이다.
// 저장하지 않는다(같은 찾기만 메모리에 잠깐). 요리 이름 · 주소 · 페이지 글은 로그에도 오류에도 넣지 않는다.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import * as logger from 'firebase-functions/logger';
import {
  RECIPE_AT_ONCE, RECIPE_HOPS, RECIPE_ITEMS, RECIPE_MAX_BYTES, RECIPE_MEMO_CHARS, RECIPE_MEMO_MS, RECIPE_PAGES, RECIPE_PAGE_MS, RECIPE_PER_DAY, RECIPE_PER_MINUTE, RECIPE_ROBOTS, RECIPE_ROBOTS_MS,
  RECIPE_SCREENS, RECIPE_TOTAL_MS, recipeStand,
} from './config.js';
import { Fail, kstDay } from './core.js';

/* ── 해석: HTML 글자 → 값. 바깥에 닿지 않는다. 남의 페이지라 얼마나 길거나 깨져 있어도 시간이 길이에 비례하게 훑는다 ── */
const MAX_INGREDIENTS = 60, MAX_STEPS = 40, MAX_LINE = 300, MAX_STEP = 600;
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

/** 순서가 적힌 글들 { text, step(사이트가 한 단계로 나눠 둔 것) }: 글자 하나 · 글자 목록 · HowToStep · HowToSection · ItemList 를 차례대로 */
function stepsIn(v, out = [], depth = 0) {
  if (depth > 6 || out.length >= 200) return out;
  const add = (x, step) => { const text = plain(x); if (tidy(text)) out.push({ text, step }); return !!tidy(text); };
  if (Array.isArray(v)) for (const x of v.slice(0, 200)) stepsIn(x, out, depth + 1);
  else if (isObj(v)) {
    if (add(v.text, true)) return out;
    if (v.itemListElement ?? v.steps) stepsIn(v.itemListElement ?? v.steps, out, depth + 1);
    else if (v.item) stepsIn(v.item, out, depth + 1);
    else add(v.name, true);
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
/** 순서 한 줄씩. 글 하나에 다 적은 사이트면 줄과 문장으로 나누고, 이미 나눠 둔 것은 그대로(너무 긴 것만 끊음) */
function stepsOf(v) {
  const all = stepsIn(v), alone = all.length === 1;
  return all.flatMap(({ text, step }) => (step && !alone ? [text] : text.split('\n')).flatMap(t => pieces(tidy(t), alone ? 200 : MAX_STEP))).map(t => cut(t, MAX_STEP)).slice(0, MAX_STEPS);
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
  const found = ldBlocks(html).flatMap(b => recipesIn(b)), here = pathOf(url);
  const self = r => [r.url, r['@id'], isObj(r.mainEntityOfPage) ? r.mainEntityOfPage['@id'] : r.mainEntityOfPage].some(u => typeof u === 'string' && pathOf(u) === here);
  for (const r of [...found.filter(self), ...found.filter(r => !self(r))]) {
    const title = line(r.name ?? r.headline, 120);
    const ingredients = list(r.recipeIngredient ?? r.ingredients).slice(0, 200).flatMap(v => plain(v).split(/\n/)).map(v => cut(tidy(v), MAX_LINE)).filter(Boolean).slice(0, MAX_INGREDIENTS);
    const steps = stepsOf(r.recipeInstructions);
    if (!title || (!ingredients.length && !steps.length)) continue;
    const by = list(r.author).map(a => line(isObj(a) ? a.name : a, 60)).filter(Boolean).slice(0, 3).join(', ');
    return { title, by, ...ratingOf(r.aggregateRating), views: '', servings: servingsOf(r.recipeYield), minutes: minutesOf(r.totalTime) || minutesOf(r.prepTime) + minutesOf(r.cookTime), ingredients, steps };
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
const NOT_FOOD = /^(?:recipes?|레시피|조리법|만드는|만들기|법|レシピ|作り方|食谱|食譜|做法|recetas?|recettes?|rezepte?|ricett[ae]|receitas?)$/i;
/** 요리 이름 → 글이 그 요리를 말하는지 보는 함수. 낱말이 모두 들어 있어야 한다(영어의 복수는 떼고) */
export function matcher(q) {
  const all = q.split(/\s+/), food = all.filter(w => !NOT_FOOD.test(w)), words = (food.length ? food : all).map(squeeze).filter(Boolean).map(w => (/^[a-z]{5,}$/.test(w) ? w.replace(/e?s$/, '') : w));
  return words.length ? text => { const t = squeeze(text); return words.every(w => t.includes(w)); } : null;
}
// 같은 사이트: 등록 도메인이 같은 곳. 공개 접미사 목록을 들이지 않고, 나라 도메인 앞의 흔한 두 번째 칸(co.kr · com.au …)만 안다. 넉넉하게 봐도 읽는 것은 같은 규칙을 거친다
const siteKey = host => { const p = host.replace(/\.$/, '').split('.'); return p.slice(p.at(-1).length === 2 && /^(?:com?|net|org|edu|gov?|gob|gouv|ac|or|ne|re|pe|nom|web)$/.test(p.at(-2)) ? -3 : -2).join('.'); };
const attr = (tag, name) => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag); return m ? m[1] ?? m[2] ?? m[3] : ''; };
/** 화면의 링크 [주소, 글자(링크 글 · title · 이미지 alt)] */
function linksIn(html) {
  return html.split(/<a(?=\s)/i, 5000).slice(1).map(part => { // 링크 안에는 링크가 없어서, 다음 링크 앞까지가 이 링크
    const end = part.search(/<\/a\b/i), all = part.slice(0, Math.min(end < 0 ? 300 : end, 6000)), head = all.split('<')[0], alts = all.split(/<img(?=\s)/i).slice(1).map(x => attr(x, 'alt'));
    return [attr(head, 'href'), [attr(head, 'title'), attr(head, 'aria-label'), ...alts, all.replace(/^[^>]*>/, '')].map(plain).join(' ')];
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
/** 검색 화면 하나 → 같은 사이트의 후보 주소들. 화면의 JSON-LD 목록이 먼저, 그다음 글자가 요리 이름과 맞는 링크를 같은 모양끼리 묶어 많은 묶음부터(묶음 안에서는 화면 차례):
    검색 결과는 같은 모양이 되풀이되고, 추천 검색어 · 상품 · 분류는 그보다 적다 */
export function candidates(html, url, match) {
  const here = new URL(url), inPath = match(plainPath(here.pathname)) ? shapeOf(here) : '', texts = new Map(), listed = [], groups = new Map();
  const key = href => {
    if (typeof href !== 'string' || !href.trim()) return '';
    let u; try { u = openable(unescape(href.trim()).slice(0, 2000), here); } catch { return ''; }
    // 이 화면과 길이 같거나, 검색어를 길에 적는 화면이면 모양이 같은 것은 다른 검색 · 다음 쪽 · 정렬
    return siteKey(u.hostname) === siteKey(here.hostname) && u.pathname !== '/' && u.pathname !== here.pathname && shapeOf(u) !== inPath ? u.href : '';
  };
  for (const [href, text] of linksIn(html)) { const k = key(href); if (k) texts.set(k, `${texts.get(k) ?? ''} ${text}`); } // 사진과 이름이 따로 링크인 화면이 많아서 같은 주소의 글자를 모은다
  for (const [href, name] of listedIn(html)) { const k = key(href), text = plain(name) || texts.get(k) || ''; if (k && (!text.trim() || match(text))) listed.push(k); }
  for (const [k, text] of texts) if (match(text)) { const shape = shapeOf(new URL(k)); if (groups.has(shape)) groups.get(shape).push(k); else groups.set(shape, [k]); }
  return [...new Set([...listed, ...[...groups.values()].sort((a, b) => b.length - a.length).flat()])];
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
  return recipe && { url: p.url, site: siteOf(p.html, p.url), ...recipe };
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
const spot = url => pathOf(url) + new URL(url).search;
const liked = r => Math.max(0, r.rating - 3) * Math.log10(1 + r.reviews); // 별 셋을 보통으로 보고 그보다 높은 만큼에, 후기 수를 곱한다(수백 배씩 차이가 나서 자릿수로)
/** 검색 화면들에서 고른 후보를 많아야 여섯 장 읽어, 제목이 요리 이름과 맞고 재료와 순서가 모두 있는 것 가운데 셋. 막히거나 답하지 않는 곳은 없는 것으로 */
async function search({ screens, match, signal, tally, now }) {
  const may = u => mayRead(u, now), quiet = e => { tally[e === CLOSED ? 'closed' : 'failed']++; return null; };
  const lists = await Promise.all(screens.map(u => readPage(u, signal, may).then(p => candidates(p.html, p.url, match), quiet)));
  const urls = new Map(); // 사이트마다 하나씩 돌아가며: 한 곳이 여섯을 다 차지하지 않게
  for (let i = 0; i < RECIPE_PAGES; i++) for (const l of lists) if (l?.[i] && urls.size < RECIPE_PAGES && !urls.has(spot(l[i]))) urls.set(spot(l[i]), new URL(l[i]));
  tally.pages += screens.length + urls.size;
  const read = await Promise.all([...urls.values()].map(u => readOne(u, signal, may).catch(quiet))), seen = new Set();
  return read.filter(r => r && r.ingredients.length && r.steps.length && match(r.title) && !seen.has(spot(r.url)) && seen.add(spot(r.url)))
    .sort((a, b) => liked(b) - liked(a)).slice(0, RECIPE_ITEMS); // 같으면 화면 차례 그대로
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
  const bad = new Fail(400, 'bad_request', 'send either q with pages or url');
  if (!isObj(body) || (body.q === undefined) === (body.url === undefined)) throw bad;
  const address = v => { if (typeof v !== 'string' || v.length > 2000) throw bad; return openable(v.trim()); };
  let match = null, screens = null, url = null, slot = '';
  if (body.q !== undefined) {
    const q = typeof body.q === 'string' && body.q.length <= 400 ? tidy(body.q.normalize('NFC')) : '';
    if (!q || [...q].length > 40 || !Array.isArray(body.pages) || !body.pages.length || body.pages.length > RECIPE_SCREENS) throw bad;
    match = matcher(q); screens = body.pages.map(address);
    if (!match) throw bad;
    slot = JSON.stringify([q.toLowerCase(), ...screens.map(String)]);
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
      items = await search({ screens, match, signal, tally, now });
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
