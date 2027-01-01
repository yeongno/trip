// AI 서버(functions/) 테스트 실행기: npm --prefix tests run server
//   화면까지 같이: npm --prefix tests run ai:server (인자 ai → 호스팅 에뮬레이터도 띄우고 ai.server.mjs)
// Auth · Firestore · Functions 에뮬레이터를 띄우고 server.test.mjs 를 돌린 뒤, 에뮬레이터 로그 전체에 키와 글 내용이 없는지 본다.
// 필요: Java 21+(PATH), firebase-tools, npm --prefix functions install. 진짜 제공사도 운영 프로젝트도 부르지 않는다(가짜 키 · 가짜 서버 · demo-uritrip).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const KEY = 'sk-ant-FAKE-server-test-key-0123456789';
const secret = join(root, 'functions', '.secret.local');
if (existsSync(secret)) { console.error('functions/.secret.local 이 이미 있어요. 진짜 키로 돌지 않게 멈춥니다. 잠깐 다른 곳으로 옮기고 다시 돌려 주세요.'); process.exit(2); }

// functions/config.js 의 표(말마다 확인한 레시피 사이트) 대신 쓸 가짜 사이트들. 에뮬레이터에서만 본다
const SITES = { ko: [1, 2, 3, 4].map(n => `https://ko${n}.test/find/many?q={q}`), en: ['https://en1.test/find/many?q={q}'] };

const dir = mkdtempSync(join(tmpdir(), 'uritrip-server-'));
const log = join(dir, 'emulator.log');
writeFileSync(log, '');
writeFileSync(secret, `ANTHROPIC_API_KEY=${KEY}\n`);
const ui = process.argv[2] === 'ai', only = `auth,firestore,functions${ui ? ',hosting' : ''}`, run = ui ? 'node tests/ai.server.mjs' : 'node --test tests/server.test.mjs';
let code = 1;
try {
  code = await new Promise(done => {
    const p = spawn(`firebase emulators:exec --only ${only} --project demo-uritrip "${run}"`, {
      cwd: root, shell: true, stdio: ['ignore', 'pipe', 'pipe'],
      // 함수 읽기 제한이 기본 10초라 가끔 넘긴다
      env: { ...process.env, FUNCTIONS_DISCOVERY_TIMEOUT: '60', AI_UPSTREAM_URL: 'http://127.0.0.1:8791', AI_FIRST_EVENT_MS: '1500', RECIPE_SITE_URL: 'http://127.0.0.1:8792', RECIPE_SITES: JSON.stringify(SITES), SERVER_TEST_LOG: log, SERVER_TEST_KEY: KEY },
    });
    for (const s of [p.stdout, p.stderr]) s.on('data', d => { appendFileSync(log, d); process.stdout.write(d); });
    p.on('close', c => done(c ?? 1));
  });
  const all = [log, join(root, 'firebase-debug.log'), join(root, 'firestore-debug.log')].filter(existsSync).map(f => readFileSync(f, 'utf8')).join('\n');
  const leaks = [KEY, 'PRIVATE_'].filter(s => all.includes(s));
  if (leaks.length) { console.error(`로그에 나오면 안 되는 글자가 있어요: ${leaks.map(s => s.slice(0, 8)).join(', ')}`); code = 1; }
  else console.log(`로그 ${all.length}자에 키와 글 내용 없음`);
} finally {
  rmSync(secret, { force: true });
  rmSync(dir, { recursive: true, force: true });
}
process.exit(code);
