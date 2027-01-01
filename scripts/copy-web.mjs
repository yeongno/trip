// 웹 자산을 www/ 로 복사 (번들러 없음). 여기에 적은 것만 들어가서 무시된 파일이나 테스트가 앱에 섞이지 않는다.
// sw.js 는 뺀다: 앱 안에서는 서비스 워커를 등록하지 않는다.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');
const WEB = ['index.html', 'ai.js', 'alerts.js', 'alert-art.js', 'alerts.css', 'chat.js', 'chat.css', 'daily.js', 'daily.css', 'sharing.js', 'manifest.webmanifest', 'icons', 'img',
  'fonts/PretendardVariable-1.3.9.woff2', 'fonts/Pretendard-LICENSE.txt', 'vendor'];

const missing = WEB.filter(f => !existsSync(join(root, f)));
if (missing.length) { console.error(`없는 파일: ${missing.join(', ')}`); process.exit(1); }
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const f of WEB) cpSync(join(root, f), join(out, f), { recursive: true });
console.log(`www/ 에 복사: ${WEB.join(', ')}`);
