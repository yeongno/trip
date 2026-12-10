// 손으로 한 번 돌리는 화면 캡처: 진짜 OpenFreeMap 지도 그림으로 하루 경로를 봄 (테스트 묶음에 들어가지 않음).
// 실행: node tests/map.realtiles.mjs  — 이 스크립트만 OpenFreeMap(tiles.openfreemap.org)에 나감. Photon · Firebase · Google 은 막음.
// 작은 정적 서버(127.0.0.1:5078)로 이 폴더를 열고, 개발용 데모(?demo)에 넣은 테스트 예시(tests/fixtures/seed.mjs) 세부 1월 14일(오슬롭 · 모알보알) 경로를 라이트/다크로 캡처 → tests/shots/map-real-*.png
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
  }
} finally {
  await browser.close();
  server.close();
}
// 진짜 OpenFreeMap 요청은 이 스크립트에서만 일부러 허용 → realHits 에서 openfreemap 은 빼고 셈
const other = realHits.filter(x => !/openfreemap\.org/.test(x));
console.log(`OpenFreeMap 요청 ${ofm.length}건 (스타일 · TileJSON · 타일 · 글꼴 · 스프라이트), 그 밖의 진짜 서버 요청 ${other.length}건`);
if (other.length) { console.error(other.join('\n')); process.exit(1); }
