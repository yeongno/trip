// 손으로 한 번 돌리는 화면 캡처: 진짜 OpenFreeMap 지도 그림으로 하루 경로를 봄 (테스트 묶음에 들어가지 않음).
// 실행: node tests/map.realtiles.mjs  — 이 스크립트만 OpenFreeMap(tiles.openfreemap.org)에 나감. Photon · Firebase · Google 은 막음.
// 작은 정적 서버(127.0.0.1:5078)로 이 폴더를 열고, 개발용 데모(?demo)에 넣은 테스트 예시(tests/fixtures/seed.mjs) 세부 1월 14일(오슬롭 · 모알보알) 경로를 라이트/다크로 캡처 → tests/shots/map-real-*.png
// 이어서 같은 여행에 여러 날의 위치를 넣고 ‘전체 동선’(날마다 색 · 점선)도 캡처 → tests/shots/route-all-real-*.png
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BLOCK_REAL_HOSTS, guardPage, realHits } from './guard.mjs';
import { seedPage } from './fixtures/seed.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = join(ROOT, 'tests', 'shots');
const CHROME = [process.env.CHROME_PATH, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome'].find(p => p && existsSync(p));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^[/\\]+/, '') || 'index.html';
  if (path.startsWith('..') || path.startsWith('tests')) { res.writeHead(404); res.end(); return; }
  try { const b = await readFile(join(ROOT, path)); res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' }); res.end(b); } catch (e) { res.writeHead(404); res.end(); }
}).listen(5078, '127.0.0.1');
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Photon 은 막음(이 캡처에는 필요 없음). OpenFreeMap 만 열어 둠 → guard 의 지도 규칙에서 openfreemap 만 뺌
const rules = BLOCK_REAL_HOSTS.split(', ').filter(r => !/openfreemap/.test(r)).join(', ');
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run', `--host-resolver-rules=${rules}`] });
const ofm = [];
const loaded = () => { const m = topMap(); return m && m.map && m.markers.length > 1 && m.map.loaded() && m.map.areTilesLoaded(); };
/** 전체 동선용 일정: 화면 확인만 하는 대략 자리 (이 캡처에서만, 저장 안 함) */
const fillDays = () => {
  const rows = [['13', '21:00', '공항 도착', 10.3075, 123.979], ['14', '07:00', '오슬롭', 9.5204, 123.4335], ['14', '15:00', '모알보알', 9.9372, 123.3921], ['15', '09:00', '배 타기', 10.262, 124.02], ['15', '12:00', '날루수안 섬', 10.187, 124.03],
    ['16', '10:00', '산토니뇨 성당', 10.2944, 123.9022], ['16', '15:00', '레아 신전', 10.375, 123.8715], ['17', '13:00', '공항으로', 10.3077, 123.9793]];
  S.data.일정 = S.data.일정.filter(r => r.여행 !== '세부').concat(rows.map(([d, t, name, lat, lng], i) => normRow('일정', { id: `real-${i}`, 여행: '세부', 날짜: `2027-01-${d}`, 시간: t, 제목: name, 장소: name, 분류: '기타', 순서: i + 1, 위치: { lat, lng } })));
  render();
};
try {
  const page = await browser.newPage();
  page.on('request', r => { if (/openfreemap\.org/.test(r.url())) ofm.push(r.url()); });
  guardPage(page, 'real');
  await seedPage(page); // 테스트 예시 데이터 (앱에는 없음)
  for (const scheme of (process.env.SCHEMES || 'light,dark').split(',')) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
    for (const [w, h] of [[390, 844], [360, 640]]) {
      await page.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      if (w === 390) {
        await page.goto('http://127.0.0.1:5078/?demo&today=2027-01-10', { waitUntil: 'domcontentloaded' });
        // 같은 탭 새로고침은 보던 화면 그대로(두 번째 색부터는 이미 세부 안)
        await page.waitForFunction(() => (!S.hub && S.trip === '세부') || (S.hub && document.querySelector('#view [data-action="open-group"][data-trip="세부"]')), { timeout: 20000 });
        if (await page.evaluate(() => S.hub)) await page.$eval('#view [data-action="open-group"][data-trip="세부"]', b => b.click());
        await page.waitForFunction(() => !S.hub && S.trip === '세부');
        await page.evaluate(() => openRoute('2027-01-14'));
        await page.waitForFunction(() => { const m = topMap(); return m && m.map && m.map.loaded() && m.map.areTilesLoaded(); }, { timeout: 30000 });
      }
      await sleep(2500);
      await page.screenshot({ path: join(SHOTS, `map-real-route-${w}x${h}-${scheme}.png`) });
    }
    await page.evaluate(fillDays);
    for (const [w, h] of [[360, 640], [390, 844]]) {
      await page.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      await page.evaluate(() => { while (overlays.length) closeOverlay(); });
      await sleep(600);
      await page.evaluate(() => { openRoute('all'); });
      await page.waitForFunction(loaded, { timeout: 30000 });
      await sleep(1500);
      await page.screenshot({ path: join(SHOTS, `route-all-real-${w}x${h}-${scheme}.png`) });
    }
  }
} finally {
  await browser.close();
  server.close();
}
// 진짜 OpenFreeMap 요청은 이 스크립트에서만 일부러 허용 → realHits 에서 openfreemap 은 빼고 셈
const other = realHits.filter(x => !/openfreemap\.org/.test(x));
console.log(`OpenFreeMap 요청 ${ofm.length}건 (스타일 · TileJSON · 타일 · 글꼴 · 스프라이트), 그 밖의 진짜 서버 요청 ${other.length}건`);
if (other.length) { console.error(other.join('\n')); process.exit(1); }
