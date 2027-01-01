// 시뮬레이터에서 앱을 열어 화면을 찍는다 (맥에서만. .github/workflows/ios.yml 이 부름)
//   node scripts/ios/shots.mjs <App.app> <결과 폴더>
// 1) 진짜 앱: 로그인 화면이 뜨는지만 봄 (로그인하지 않음)
// 2) 예시 데이터판: 빌드한 앱의 사본에서 웹뷰 주소를 localhost 로 바꿔 ?demo 로 열고, 이 스크립트가 보내는 명령(127.0.0.1)대로 화면을 옮겨 가며 찍음.
//    명령을 받는 코드는 이 사본에만 들어가고 저장소의 앱에는 없음
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { demoData } from '../../tests/fixtures/seed.mjs';

const [APP, OUT] = process.argv.slice(2), ID = 'com.yeongno.urimoim', PORT = 8787;
const sh = (c, ...a) => execFileSync(c, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sim = (...a) => sh('xcrun', 'simctl', ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
if (OUT) mkdirSync(OUT, { recursive: true });
const report = { device: '', checks: [], errors: [], metrics: {} };
const check = (ok, name, more = '') => { report.checks.push({ ok: !!ok, name, more }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${more ? ` (${more})` : ''}`); };

/* ── 시뮬레이터 ── */
const all = Object.entries(JSON.parse(sim('list', 'devices', 'available', '-j')).devices).filter(([k]) => /iOS/.test(k))
  .sort(([a], [b]) => b.localeCompare(a, 'en', { numeric: true })).flatMap(([k, l]) => l.map(d => ({ ...d, os: k.split('.').pop() })));
const dev = ['iPhone 17e', 'iPhone 18 Pro', 'iPhone 17'].map(n => all.find(d => d.name === n)).find(Boolean) || all.find(d => /^iPhone/.test(d.name));
if (!dev) throw Error('쓸 수 있는 아이폰 시뮬레이터가 없음');
report.device = `${dev.name} ${dev.os}`; console.log('기기', report.device);
if (process.argv[2] === 'boot') { if (dev.state !== 'Booted') sim('boot', dev.udid); process.exit(0); } // 빌드하는 동안 미리 켜 둠
if (dev.state !== 'Booted') sim('boot', dev.udid);
sim('bootstatus', dev.udid, '-b');
try { sim('status_bar', dev.udid, 'override', '--time', '9:41', '--batteryLevel', '100', '--batteryState', 'charged', '--cellularBars', '4'); } catch (e) { console.log('상태바 고정 안 됨'); }
const shot = n => { sim('io', dev.udid, 'screenshot', join(OUT, `${n}.png`)); console.log('화면', n); };
const alive = () => sim('spawn', dev.udid, 'launchctl', 'list').split('\n').some(l => l.includes(ID) && /^\d+/.test(l.trim()));
const open = log => { const p = spawn('xcrun', ['simctl', 'launch', '--console', '--terminate-running-process', dev.udid, ID, '-AppleLanguages', '(ko-KR)', '-AppleLocale', 'ko_KR']); let s = '';
  p.stdout.on('data', d => { s += d; }); p.stderr.on('data', d => { s += d; }); return () => { p.kill(); writeFileSync(join(OUT, log), s); return s; }; };

/* ── 1) 진짜 앱 ── */
sim('install', dev.udid, APP);
sim('ui', dev.udid, 'appearance', 'light');
let end = open('app-real.log');
await sleep(12000); shot('02-login');
check(alive(), '진짜 앱: 열고 12초 뒤에도 꺼지지 않음');
end(); await sleep(1000); end = open('app-real2.log'); // 다시 켜서 시작하는 동안을 잇따라 찍음
for (let i = 1; i <= 6; i++) shot(`01-start-${i}`);
await sleep(6000);
sim('ui', dev.udid, 'appearance', 'dark'); await sleep(1500); shot('03-login-dark');
sim('ui', dev.udid, 'appearance', 'light');
end(); await sleep(1000); sim('uninstall', dev.udid, ID); // 켠 명령을 끝내면 앱도 같이 꺼짐

/* ── 2) 예시 데이터판 ── */
const DEMO = join(OUT, '..', 'build', 'Demo.app');
rmSync(DEMO, { recursive: true, force: true }); cpSync(APP, DEMO, { recursive: true, verbatimSymlinks: true });
const cfgFile = join(DEMO, 'capacitor.config.json'), cfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
cfg.server = { ...cfg.server, hostname: 'localhost' }; writeFileSync(cfgFile, JSON.stringify(cfg));
sh('plutil', '-insert', 'NSAppTransportSecurity', '-json', '{"NSAllowsArbitraryLoads":true}', join(DEMO, 'Info.plist'));
const client = `(() => {
  history.replaceState(null, '', '/?demo');
  window.__uritripSeed = ${JSON.stringify(demoData()).replace(/</g, '\\u003c')};
  const B = 'http://127.0.0.1:${PORT}', say = (k, v) => fetch(B + '/' + k, { method: 'POST', body: JSON.stringify(v) }).catch(() => {});
  addEventListener('error', e => say('err', String(e.message || (e.target && (e.target.src || e.target.href)) || 'error')), true);
  addEventListener('unhandledrejection', e => say('err', 'promise ' + String((e.reason && e.reason.stack) || e.reason)));
  const ce = console.error; console.error = (...a) => { say('err', 'console ' + a.map(String).join(' ')); ce.apply(console, a); };
  (async () => { for (;;) { try { const r = await fetch(B + '/next'); if (r.status === 200) { const { id, js } = await r.json(); let v, x = '';
    try { v = await (0, eval)('(async () => {' + js + '})()'); } catch (e) { x = String((e && e.stack) || e); }
    await say('done', { id, v: v === undefined ? null : v, x }); } } catch (e) { await new Promise(r => setTimeout(r, 500)); } } })();
})();`;
const html = join(DEMO, 'public', 'index.html');
writeFileSync(html, readFileSync(html, 'utf8').replace(/<head[^>]*>/i, m => `${m}<script>${client.replace(/<\/script/gi, '<\\/script')}</script>`));

let job = null, wake = null, seq = 0;
const srv = createServer((q, r) => {
  r.setHeader('Access-Control-Allow-Origin', '*'); r.setHeader('Access-Control-Allow-Headers', '*'); r.setHeader('Access-Control-Allow-Private-Network', 'true');
  if (q.method === 'OPTIONS') { r.end(); return; }
  if (q.url === '/next') {
    const give = () => { wake = null; if (!job || job.sent) { r.statusCode = 204; r.end(); return; } job.sent = true; r.end(JSON.stringify({ id: job.id, js: job.js })); };
    if (job && !job.sent) give(); else { const t = setTimeout(give, 8000); wake = () => { clearTimeout(t); give(); }; }
    return;
  }
  let b = ''; q.on('data', d => { b += d; }); q.on('end', () => { r.end('{}'); const v = JSON.parse(b || 'null');
    if (q.url === '/err') { report.errors.push(v); console.log('오류', v); }
    if (q.url === '/done' && job && job.id === v.id) { const j = job; job = null; v.x ? j.no(Error(v.x)) : j.ok(v.v); } });
}).listen(PORT, '127.0.0.1');
const run = (js, ms = 30000) => new Promise((ok, no) => { const id = ++seq, t = setTimeout(() => { job = null; no(Error(`답이 없음: ${js.slice(0, 60)}`)); }, ms);
  job = { id, js, sent: false, ok: v => { clearTimeout(t); ok(v); }, no: e => { clearTimeout(t); no(e); } }; if (wake) wake(); });
const step = async (name, js, wait = 1200) => { try { const v = await run(js); await sleep(wait); shot(name); return v; } catch (e) { check(false, name, e.message); try { shot(`${name}-fail`); } catch (x) { /* 없음 */ } return null; } };

sim('install', dev.udid, DEMO);
end = open('app-demo.log');
try {
  const ready = await run(`for (let i = 0; i < 100 && !(typeof S === 'object' && S.data && S.data.여행.length); i++) await new Promise(r => setTimeout(r, 200));
    const cs = getComputedStyle(document.body), d = document.createElement('div'); d.style.cssText = 'position:fixed;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)'; document.body.append(d); const p = getComputedStyle(d);
    return { origin: location.origin, ios: IS_IOS, site: SITE, invite: inviteURL({ id: 'x', inviteCode: 'y', 이름: '확인' }).split('?')[0], groups: S.data.여행.length, w: innerWidth, h: innerHeight, dpr: devicePixelRatio, top: p.paddingTop, bottom: p.paddingBottom, secure: isSecureContext, subtle: !!(crypto && crypto.subtle), locks: !!navigator.locks, share: !!navigator.share, shareFile: !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'a.ics', { type: 'text/calendar' })] })), notif: typeof Notification, font: cs.fontFamily.slice(0, 60), ua: navigator.userAgent };`, 60000);
  report.metrics = ready; console.log(JSON.stringify(ready, null, 1));
  check(ready.ios && ready.groups > 0, '예시 데이터판: 아이폰 앱으로 알아보고 모임을 읽음');
  check(ready.invite === 'https://localhost/', '초대 링크가 capacitor:// 가 아니라 https 주소', ready.invite);
  const wide = n => run(`return [document.documentElement.scrollWidth, innerWidth]`).then(([a, b]) => check(a <= b, `${n}: 옆으로 넘치지 않음`, `${a}/${b}`));
  const trip = `const t = S.data.여행.find(x => kindOf(x) === 'trip');`;
  await step('10-hub', `if (!S.hub) goHub(); await new Promise(r => setTimeout(r, 300)); window.scrollTo(0, 0)`); await wide('내 모임');
  await step('11-home', `${trip} openGroup(t.여행)`); await wide('여행 홈');
  for (const [n, k] of [['12-plan', 'plan'], ['13-book', 'book'], ['14-money', 'money'], ['15-feed', 'feed'], ['16-prep', 'prep']]) { await step(n, `${trip} openGroup(t.여행, { push: false, tab: '${k}' })`); await wide(n); }
  await step('17-route', `${trip} openGroup(t.여행, { push: false, tab: 'plan' }); await new Promise(r => setTimeout(r, 400)); document.querySelector('[data-action="route"]').click()`, 9000);
  await step('18-form', `closeOverlay(true); await new Promise(r => setTimeout(r, 700)); document.querySelector('[data-action="add"][data-sheet="일정"]').click()`);
  await step('19-settings-dark', `closeOverlay(true); await new Promise(r => setTimeout(r, 700)); goHub()`, 300);
  sim('ui', dev.udid, 'appearance', 'dark'); await sleep(1500); shot('20-hub-dark');
  await step('21-home-dark', `${trip} openGroup(t.여행)`);
  sim('ui', dev.udid, 'appearance', 'light');
  await step('22-app-dark-only', `goHub(); S.theme = 'dark'; applyTheme()`); // 기기는 밝게, 앱만 어둡게: 시계 글자가 흰색이어야 함
  await step('23-settings', `S.theme = 'auto'; applyTheme(); document.querySelector('[data-action="settings"]').click()`);
  await step('24-meetup', `closeOverlay(true); await new Promise(r => setTimeout(r, 700)); const t = S.data.여행.find(x => kindOf(x) === 'meetup'); openGroup(t.여행)`);
  check(alive(), '예시 데이터판: 끝까지 꺼지지 않음');
} catch (e) { check(false, '예시 데이터판', e.message); try { shot('99-fail'); } catch (x) { /* 없음 */ } }
end(); srv.close(); srv.closeAllConnections();
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 1));
const bad = report.checks.filter(c => !c.ok).length;
console.log(`확인 ${report.checks.length}개 중 실패 ${bad}개, 화면 오류 ${report.errors.length}개`);
process.exit(bad ? 1 : 0);
