// 실제 Firebase · Google 서버로 가는 요청 막기 (화면 테스트 공용)
// index.html 에 실제 프로젝트 설정이 들어 있어서, 주소를 잘못 열면(?emu · ?demo 없이) 진짜 프로젝트에 붙을 수 있다.
// 테스트는 에뮬레이터(?emu)나 둘러보기(?demo)만 쓴다. 혹시 진짜 서버로 가는 요청이 생기면
//   1) 브라우저가 그 주소를 찾지 못하게 막고(BLOCK_REAL_HOSTS → --host-resolver-rules)
//   2) 요청을 기록해 두었다가 테스트를 실패로 끝낸다(guardPage · realHits).
// gstatic 의 SDK CDN 과 에뮬레이터 포트(127.0.0.1)는 괜찮다.
const HOSTS = ['firestore.googleapis.com', 'identitytoolkit.googleapis.com', 'securetoken.googleapis.com', 'apis.google.com', 'accounts.google.com'];
const DOMAINS = ['firebaseapp.com', 'web.app']; // 이 아래 모든 주소(*.firebaseapp.com · *.web.app)

export const REAL_BACKEND = new RegExp(
  `^(https?|wss?)://(${HOSTS.map(h => h.replace(/\./g, '\\.')).join('|')}|([^/?#@]*\\.)?(${DOMAINS.map(h => h.replace(/\./g, '\\.')).join('|')}))(:\\d+)?([/?#]|$)`, 'i');

/** --host-resolver-rules 에 덧붙일 규칙 (이 주소들은 아예 찾지 못함) */
export const BLOCK_REAL_HOSTS = [...HOSTS, ...DOMAINS.flatMap(d => [d, `*.${d}`])].map(h => `MAP ${h} ~NOTFOUND`).join(', ');

/** 테스트 중 진짜 서버로 간 요청 ('[페이지] GET 주소') */
export const realHits = [];
const guarded = new WeakSet();
/** 이 페이지(안의 iframe 포함)의 요청 중 진짜 서버로 가는 것을 기록 */
export function guardPage(page, name = 'page') {
  if (guarded.has(page)) return page;
  guarded.add(page);
  page.on('request', r => { if (REAL_BACKEND.test(r.url())) realHits.push(`[${name}] ${r.method()} ${r.url()} (페이지: ${page.url()})`); });
  return page;
}
/** 앱이 스스로 연 창(팝업 등)까지 지켜봄 */
export function guardBrowser(browser) {
  browser.on('targetcreated', async t => { try { const p = await t.page(); if (p) guardPage(p, 'tab'); } catch (e) { /* 페이지가 아님 */ } });
}
export const guardSummary = () => `진짜 Firebase · Google 서버로 간 요청 ${realHits.length}건`;
