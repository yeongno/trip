// 규칙의 식 개수(요청당 1000) 여유 재기 — 개발용, npm test 에는 없음.
// 모임 문서 update 규칙 앞에 쓸데없는 식(burn, 한 칸 ≈ 식 27개)을 붙여 가며 허용 쓰기가 거절되기 시작하는 지점을 찾음 (거절되는 쓰기는 에뮬레이터가 늘 ‘1000개’로 보고해서 그대로는 못 잼).
// 실행: firebase emulators:start --only firestore --project demo-uritrip 을 띄워 두고 tests 폴더에서
//   FULL=1 N=30 OPS=adminFull,name node rules.probe.mjs   (CAL=1 은 burn 만의 한도 ≈ 37칸, RULES=다른 규칙 파일)
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, deleteField, FieldPath, serverTimestamp, Timestamp, setLogLevel } from 'firebase/firestore';
setLogLevel('silent');
const base0 = readFileSync(process.env.RULES || new URL('../firestore.rules', import.meta.url), 'utf8');
const MARK0 = ['allow update: if signedIn() && updateOk(', 'allow update: if signedIn() && gatesOk(', 'allow update: if signedIn() && teamsWriteOk('].find(m => base0.includes(m));
// CAL=1: 모임 update 규칙을 burn 만 남기고 바꿔서 burn 자체의 한도를 잼
const base = process.env.CAL ? base0.replace(/allow update: if signedIn\(\) && (gatesOk|teamsWriteOk)\([^;]*;/s, 'allow update: if CALX signedIn();') : base0;
const MARK = process.env.CAL ? 'allow update: if CALX ' : MARK0;
if (!base.includes(MARK)) throw new Error('mark');
const CODE = 'invite-code-abcdefghijkl-0123';
const ACT = Object.fromEntries(['notice', 'poll', 'rsvp', 'plan', 'book', 'feed', 'money', 'prep', 'share', 'dues'].map(k => [k, Timestamp.fromMillis(Date.now() - 864e5)]));
const many = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`t${i}`, { name: `팀${i}`, members: Array.from({ length: 5 }, (_, j) => `사람${i}-${j}`), o: i }]));
const N = +(process.env.N || 3);
const uids = ['alice', 'bob', 'dave', ...Array.from({ length: N - 3 }, (_, i) => `m${i}`)];
const FULL = process.env.FULL === '1';
const grp = () => ({
  이름: '세부', kind: 'trip', modules: ['plan', 'book', 'feed', 'money', 'prep'], 멤버: 'Alice, Bob, Dave', owner: 'alice', admins: ['dave'],
  memberUids: uids, inviteCode: CODE, people: Object.fromEntries(uids.map(u => [u, { name: u.toUpperCase(), photo: '' }])), pn: Object.fromEntries(uids.map(u => [u, u.toUpperCase()])),
  ...(FULL ? { bar: ['money'], joinMode: { friends: 'password' }, passHash: 'a'.repeat(64), passV: 2, next: { date: '2027-01-01', time: '10:00', title: 'x' }, 외화: 'USD', 환율: 1300, 환율자동: true, 환율시각: 1796860952000,
    activity: ACT, teams: many(6), 정산방식: '팀', viewers: uids.slice(3, 13), perms: { plan: 'admin', book: 'all', money: 'all', prep: 'admin', feed: 'all', share: 'all', poll: 'all', info: 'all', invite: 'admin' },
    joinRole: 'viewer', banned: Array.from({ length: 50 }, (_, i) => `x${i}`), inviteExp: 1796860952000, photoCount: 120, photoLast: 'p1' } : {}),
});
const OPS = {
  peopleOnly: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('people', 'bob'), { name: '밥', photo: '' }) ],
  leaveNoPn: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('memberUids'), uids.filter(u => u !== 'bob')) ],
  memberOwner: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), { owner: 'bob' }) ],
  memberKind: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), { kind: 'meetup' }) ],
  info: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), { 이름: '세부 2' }) ],
  name: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('people', 'bob'), { name: '밥', photo: '' }, new FieldPath('pn', 'bob'), '밥') ],
  kickPn: [ 'alice', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('memberUids'), uids.filter(u => u !== 'bob'), new FieldPath('pn', 'bob'), deleteField(), new FieldPath('banned'), ['bob']) ],
  leave: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('memberUids'), uids.filter(u => u !== 'bob'), new FieldPath('pn', 'bob'), deleteField(), new FieldPath('people', 'bob'), deleteField()) ],
  photo: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('people', 'bob'), { name: 'BOB', photo: 'https://x.y/z' }) ],
  adminFull: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), { teams: many(6), 정산방식: '사람', teamsBy: 'dave', teamsAt: serverTimestamp(), 외화: 'EUR', 환율: 1500.5, 환율자동: false, 환율시각: '', 'activity.money': serverTimestamp() }) ],
  adminPerm: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), { 'perms.money': 'admin', joinRole: 'member', inviteExp: 0 }) ],
  ownerPerm: [ 'alice', d => updateDoc(doc(d, 'groups', 'g'), { 'perms.money': 'admin', joinRole: 'member', inviteExp: 0 }) ],
  ownerName: [ 'alice', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('people', 'alice'), { name: '앨리스', photo: '' }, new FieldPath('pn', 'alice'), '앨리스') ],
  adminName: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('people', 'dave'), { name: '데이브', photo: '' }, new FieldPath('pn', 'dave'), '데이브') ],
  memberAct: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), { 'activity.plan': serverTimestamp() }) ],
  kick: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('memberUids'), uids.filter(u => u !== 'bob'), new FieldPath('pn', 'bob'), deleteField(), new FieldPath('banned'), ['bob']) ],
};
let env = null;
async function tryK(k, opName) {
  const parts = [...Array(Math.floor(k / 25)).fill('t25()'), ...Array(Math.floor((k % 25) / 5)).fill('t5()'), ...Array(k % 5).fill('t1()')];
  const burn = k ? `${parts.join(' && ')} && ` : '';
  const fn5 = `function t1() { return 1 == 1 && 1 == 1 && 1 == 1 && 1 == 1 && 1 == 1; }
      function t5() { return t1() && t1() && t1() && t1() && t1(); }
      function t25() { return t5() && t5() && t5() && t5() && t5(); }`;
  const head = MARK.replace('CALX ', '');
  const rules = base.replace(MARK, `${fn5}
      ${head.replace('if signedIn() && ', 'if ' + burn + 'signedIn() && ').replace(/if $/, 'if ' + burn)}`);
  if (env) await env.cleanup();
  env = await initializeTestEnvironment({ projectId: 'demo-uritrip', firestore: { rules, host: '127.0.0.1', port: 8080 } });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async c => setDoc(doc(c.firestore(), 'groups', 'g'), grp()));
  const [who, fn] = OPS[opName];
  try { await fn(env.authenticatedContext(who).firestore()); return true; } catch (e) { if (process.env.V) console.log(String(e.message).slice(0, 200)); return false; }
}
for (const opName of (process.env.OPS || Object.keys(OPS).join(',')).split(',')) {
  if (!(await tryK(0, opName))) { console.log(`${opName}: 실패 (burn 0)`); continue; }
  let lo = 0, hi = 200;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (await tryK(mid, opName)) lo = mid; else hi = mid; }
  console.log(`${opName}: 여유 burn ≈ ${lo}`);
}
if (env) await env.cleanup();
process.exit(0);
