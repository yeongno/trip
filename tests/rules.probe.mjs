// 규칙의 식 개수(요청당 1000) 여유 재기 — 개발용, npm test 에는 없음.
// 모임 문서 update 규칙 앞에 쓸데없는 식(burn, 한 칸 ≈ 식 27개)을 붙여 가며 허용 쓰기가 거절되기 시작하는 지점을 찾음 (거절되는 쓰기는 에뮬레이터가 늘 ‘1000개’로 보고해서 그대로는 못 잼).
// 실행: firebase emulators:start --only firestore --project demo-uritrip 을 띄워 두고 tests 폴더에서
//   FULL=1 N=30 OPS=adminFull,name node rules.probe.mjs   (CAL=1 은 burn 만의 한도 ≈ 37칸, RULES=다른 규칙 파일)
//   들어오기 셋(joinCode · joinPass · approve)은 29명인 꽉 찬 모임에 한 명 더. 여유는 burn 칸 수와 식 개수 어림(한 칸 27개 + 나머지를 5개 단위로)
//   그룹에 든 모임(…C · unlink… · renameC): 같은 꽉 찬 모임에 그룹 칸 셋 + 꽉 찬 그룹(50명). joinCodeGone 은 지운 그룹(껍데기)을 가리키는 모임
//   이미 있는 모임을 그룹에 넣기: putAsk(모임 밖 운영진의 수락) · putMine · rePut(준비 없이 바로) · ready · unready… · readyAsk(준비와 신청 한 묶음), ask… 는 burn 이 신청(asks) 규칙 앞에
//   범위와 모집: scope… · unlinkOpen… · recruitTake · mode… 는 모임 문서 앞에, meet… 는 그룹의 카드(meets) 규칙 앞에, req… 는 모임의 참여 요청(requests) 규칙 앞에
//   ROW=1 FULL=1 N=30 node rules.probe.mjs : 행(rows) 쓰기의 여유 — 팀 송금 표시(가장 무거운 길) · 꽉 찬 반복 일정 · 각자 체크 (burn 은 rows 의 create/update 규칙 앞에)
//   CIRCLE=1 node rules.probe.mjs : 그룹(circles) 쓰기의 여유 — 꽉 찬 그룹(50명 · 부그룹장 10명 · 막은 사람 49명)의 들어오기 · 내보내기 · 나가기 등과 알림함의 초대 둘
//   WIDE=1 FULL=1 N=30 node rules.probe.mjs : 그룹 전체 글(폭)의 여유 — 꽉 찬 모임 · 꽉 찬 그룹 · 본문 4,000자 · 사진 5장. 올리기 · 표지 · 고치기 · 내리기 셋 · 읽기 셋 · 사진 올리기 둘 · 죽은 표지 (burn 은 그 길의 allow 앞에, 읽기와 지우기는 조건 전체를 괄호로 묶어서)
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDocFromServer, setDoc, updateDoc, deleteField, FieldPath, serverTimestamp, Timestamp, setLogLevel, writeBatch, arrayUnion, arrayRemove, increment, Bytes } from 'firebase/firestore';
setLogLevel('silent');
const base0 = readFileSync(process.env.RULES || new URL('../firestore.rules', import.meta.url), 'utf8');
const MARK0 = ['allow update: if signedIn() && updateOk(', 'allow update: if signedIn() && gatesOk(', 'allow update: if signedIn() && teamsWriteOk('].find(m => base0.includes(m));
// CAL=1: 모임 update 규칙을 burn 만 남기고 바꿔서 burn 자체의 한도를 잼
const base = process.env.CAL ? base0.replace(/allow update: if signedIn\(\) && (updateOk|gatesOk|teamsWriteOk)\([^;]*;/s, 'allow update: if CALX signedIn();') : base0;
const MARK = process.env.CAL ? 'allow update: if CALX ' : MARK0;
if (!base.includes(MARK)) throw new Error('mark');
const CODE = 'invite-code-abcdefghijkl-0123';
const ACT = Object.fromEntries(['notice', 'poll', 'rsvp', 'plan', 'book', 'feed', 'money', 'prep', 'share', 'dues'].map(k => [k, Timestamp.fromMillis(Date.now() - 864e5)]));
const many = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`t${i}`, { name: `팀${i}`, members: Array.from({ length: 5 }, (_, j) => `사람${i}-${j}`), o: i }]));
const N = +(process.env.N || 3);
// 에뮬레이터 포트: emulators:exec 가 알려 주는 값(없으면 8080)
const PORT = +((process.env.FIRESTORE_EMULATOR_HOST || '').split(':')[1] || 8080);
const uids = ['alice', 'bob', 'dave', ...Array.from({ length: N - 3 }, (_, i) => `m${i}`)];
const FULL = process.env.FULL === '1';
const BIG_PIC = `data:image/webp;base64,${'A'.repeat(5977)}`; // 올린 프로필 사진의 가장 큰 모양 (규칙 validPhoto 6,000자)
const grp = () => ({
  이름: '세부', kind: 'trip', modules: ['plan', 'book', 'feed', 'money', 'prep'], 멤버: 'Alice, Bob, Dave', owner: 'alice', admins: ['dave'],
  memberUids: uids, inviteCode: CODE, people: Object.fromEntries(uids.map(u => [u, { name: u.toUpperCase(), photo: FULL ? BIG_PIC : '' }])), pn: Object.fromEntries(uids.map(u => [u, u.toUpperCase()])),
  ...(FULL ? { bar: ['money'], joinMode: { friends: 'password' }, passHash: 'a'.repeat(64), passV: 2, next: { date: '2027-01-01', time: '10:00', title: 'x' }, 지역: '해외', 외화: 'USD', 환율: 1300, 환율자동: true, 환율시각: 1796860952000,
    activity: ACT, teams: many(6), 정산방식: '팀', viewers: uids.slice(3, 13), perms: { plan: 'admin', book: 'all', money: 'all', prep: 'admin', feed: 'all', share: 'all', poll: 'all', info: 'all', invite: 'admin' },
    joinRole: 'viewer', banned: Array.from({ length: 50 }, (_, i) => `x${i}`), inviteExp: 1796860952000, photoCount: 120, photoLast: 'p1' } : {}),
});
const fullPatch = who => ({ teams: many(6), 정산방식: '사람', teamsBy: who, teamsAt: serverTimestamp(), 지역: '', 외화: 'EUR', 환율: 1500.5, 환율자동: false, 환율시각: '', 'activity.money': serverTimestamp() });
// 그룹(circles)에 든 모임: 모임 문서의 그룹 칸 셋과 꽉 찬 그룹 문서. ad0 = 부그룹장이지만 모임 밖
const CIR = 'circle-abcdefghijkl-0123', CNAME = '가'.repeat(40), INC = { circle: CIR, circleNo: 1, circleName: CNAME };
const seedCircle = (d, extra = {}) => { const m = ['alice', 'bob', 'dave', 'zed', ...Array.from({ length: 46 }, (_, i) => (i < 10 ? `ad${i}` : `c${i}`))];
  return setDoc(doc(d, 'circles', CIR), { name: CNAME, memo: '나'.repeat(500), owner: 'alice', admins: m.slice(4, 14), memberUids: m, banned: Array.from({ length: 49 }, (_, i) => `banned-user-${i}`), at: Timestamp.now(), ...extra }); };
const seedShell = d => setDoc(doc(d, 'circles', CIR), { gone: true, memberUids: [], at: Timestamp.now() });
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
  photoData: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('people', 'bob'), { name: 'BOB', photo: BIG_PIC }, new FieldPath('pn', 'bob'), 'BOB') ],
  photoAv: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('people', 'bob'), { name: 'BOB', photo: 'av:3' }) ],
  adminFull: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), fullPatch('dave')) ],
  // 같은 한꺼번에 고치기를 보통 멤버 · 주인이 (멤버 길이 관리자보다 여유가 적음 → 모임 문서에 조건을 더할 때의 기준선), 앱이 실제로 보내는 팀 저장
  memberFull: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), fullPatch('bob')) ],
  ownerFull: [ 'alice', d => updateDoc(doc(d, 'groups', 'g'), fullPatch('alice')) ],
  memberTeams: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), { teams: many(6), 정산방식: '사람', teamsBy: 'bob', teamsAt: serverTimestamp(), 'activity.money': serverTimestamp() }) ],
  region: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), { 지역: '국내' }) ],
  regionForm: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), { 이름: '강릉', 시작일: '2027-01-01', 종료일: '2027-01-02', 메모: 'm', 지역: '', 외화: 'JPY', 환율: 9.05, 환율자동: false, 환율시각: '' }) ],
  adminPerm: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), { 'perms.money': 'admin', joinRole: 'member', inviteExp: 0 }) ],
  ownerPerm: [ 'alice', d => updateDoc(doc(d, 'groups', 'g'), { 'perms.money': 'admin', joinRole: 'member', inviteExp: 0 }) ],
  ownerName: [ 'alice', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('people', 'alice'), { name: '앨리스', photo: '' }, new FieldPath('pn', 'alice'), '앨리스') ],
  adminName: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('people', 'dave'), { name: '데이브', photo: '' }, new FieldPath('pn', 'dave'), '데이브') ],
  memberAct: [ 'bob', d => updateDoc(doc(d, 'groups', 'g'), { 'activity.plan': serverTimestamp() }) ],
  kick: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('memberUids'), uids.filter(u => u !== 'bob'), new FieldPath('pn', 'bob'), deleteField(), new FieldPath('banned'), ['bob']) ],
  leaveAdmin: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), new FieldPath('memberUids'), arrayRemove('dave'), new FieldPath('admins'), arrayRemove('dave'), new FieldPath('pn', 'dave'), deleteField(), new FieldPath('people', 'dave'), deleteField()) ],
  transfer: [ 'alice', d => updateDoc(doc(d, 'groups', 'g'), { owner: 'bob', admins: ['dave', 'alice'] }) ],
  resign: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), { admins: arrayRemove('dave') }) ],
  // 사진 올리기: 사진 문서 + 장수 1 (보기 전용이 아닌 멤버)
  photoUp: [ 'bob', d => { const b = writeBatch(d); b.set(doc(d, 'groups', 'g', 'photos', 'p2'), { post: 'x', uid: 'bob', mime: 'image/jpeg', w: 1, h: 1, data: Bytes.fromUint8Array(new Uint8Array(9)) }); b.update(doc(d, 'groups', 'g'), { photoCount: increment(1), photoLast: 'p2' }); return b.commit(); } ],
  // 들어오기 셋: 29명인 꽉 찬 모임에 30번째 사람 (셋째 칸 = 모임 문서에 덮을 값, 넷째 칸 = 먼저 넣어 둘 문서)
  joinCode: [ 'zed', d => { const b = writeBatch(d); b.set(doc(d, 'groups', 'g', 'joins', 'zed'), { code: CODE, at: 'x' }, { merge: true }); b.update(doc(d, 'groups', 'g'), joinArgs('zed')); return b.commit(); }, () => ROOM() ],
  joinPass: [ 'zed', d => updateDoc(doc(d, 'groups', 'g'), joinArgs('zed')), () => ({ ...ROOM(), joinMode: { friends: 'password' }, passHash: 'a'.repeat(64), passV: 2 }),
    async d => { await setDoc(doc(d, 'groups', 'g', 'joins', 'zed'), { pass: 'a'.repeat(64), pass1: 'b'.repeat(64), passAt: Timestamp.now() }); await setDoc(doc(d, 'users', 'alice', 'friends', 'zed'), { name: 'Z', at: 1 }); } ],
  approve: [ 'dave', d => { const b = writeBatch(d); b.update(doc(d, 'groups', 'g'), joinArgs('zed')); b.delete(doc(d, 'groups', 'g', 'requests', 'zed')); return b.commit(); }, () => ({ ...ROOM(), joinMode: { friends: 'approval' } }),
    d => setDoc(doc(d, 'groups', 'g', 'requests', 'zed'), { name: 'Z', at: 1 }) ],
  // 만들기 (burn 은 모임의 allow create 앞에): 탭바 · 다음 일정 · 권한 칸까지 채운 새 모임 (팀 6개까지 채우면 예전 규칙에서도 한도를 넘음, 앱은 만들 때 팀 · 새 소식을 안 씀)
  create: [ 'alice', d => setDoc(doc(d, 'groups', 'g2'), { ...grp(), admins: [], memberUids: ['alice'], people: { alice: grp().people.alice }, pn: { alice: 'ALICE' }, viewers: [], photoCount: 0, photoLast: deleteField(), activity: deleteField(), teams: {}, 정산방식: '' }, { merge: true }) ],
};
// 그룹에 든 모임의 같은 길들 (들어오기 셋 · 멤버의 한꺼번에 고치기 · 만들기)과 새 갈래(빼기 · 이름 맞추기)
const both = (f, g) => async d => { await f(d); await g(d); };
Object.assign(OPS, {
  joinCodeC: [ 'zed', OPS.joinCode[1], () => ({ ...ROOM(), ...INC }), seedCircle ],
  joinPassC: [ 'zed', OPS.joinPass[1], () => ({ ...OPS.joinPass[2](), ...INC }), both(OPS.joinPass[3], seedCircle) ],
  approveC: [ 'dave', OPS.approve[1], () => ({ ...OPS.approve[2](), ...INC }), both(OPS.approve[3], seedCircle) ],
  joinCodeGone: [ 'zed', OPS.joinCode[1], () => ({ ...ROOM(), ...INC }), seedShell ],
  memberFullC: [ 'bob', OPS.memberFull[1], () => INC, seedCircle ],
  unlinkAdmin: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), { circle: '', circleName: '' }), () => INC, seedCircle ],
  unlinkRun: [ 'ad0', d => updateDoc(doc(d, 'groups', 'g'), { circle: '', circleName: '' }), () => INC, seedCircle ],
  renameC: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), { circleName: '새 이름' }), () => INC, d => seedCircle(d, { name: '새 이름' }) ],
  createC: [ 'alice', d => setDoc(doc(d, 'groups', 'g2'), { ...grp(), ...INC, admins: [], memberUids: ['alice'], people: { alice: grp().people.alice }, pn: { alice: 'ALICE' }, viewers: [], photoCount: 0, photoLast: deleteField(), activity: deleteField(), teams: {}, 정산방식: '' }, { merge: true }), null, seedCircle ],
});
// 이미 있는 모임을 그룹에 넣기: 한 번 뺀 꽉 찬 모임(다음 번호 2) + 그 30명과 모임 밖 부그룹장 열(ad0~ad9)까지 꽉 찬 그룹(50명). 묶음은 화면이 보내는 모양 그대로
const S0 = () => ({ circle: '', circleNo: 1, circleName: '', circleAsk: '', 시작일: '2027-01-01' }), S1 = () => ({ ...S0(), circleName: CNAME, circleAsk: CIR }), STOP = { circleAsk: '', circleName: '' };
const seedAll = d => { const m = [...uids, ...Array.from({ length: 50 - uids.length }, (_, i) => (i < 10 ? `ad${i}` : `c${i}`))]; return seedCircle(d, { memberUids: m, admins: m.slice(uids.length, uids.length + 10) }); };
const askRef = d => doc(d, 'circles', CIR, 'asks', 'g'), putAsk = d => setDoc(askRef(d), { name: '세부', kind: 'trip', date: '2027-01-01', count: uids.length, no: 2, by: 'dave', byName: 'DAVE', at: serverTimestamp() });
const withDel = x => d => { const b = writeBatch(d); b.update(doc(d, 'groups', 'g'), x); b.delete(askRef(d)); return b.commit(); };
const readyAsk = d => { const b = writeBatch(d); b.update(doc(d, 'groups', 'g'), { circleAsk: CIR, circleName: CNAME }); b.set(askRef(d), { name: '세부', kind: 'trip', date: '2027-01-01', count: uids.length, no: 2, by: 'dave', byName: 'DAVE', at: serverTimestamp() }); return b.commit(); };
const PUT = { circle: CIR, circleNo: 2, circleName: CNAME, circleAsk: '' };
Object.assign(OPS, {
  putAsk: [ 'ad0', withDel(PUT), S1, both(seedAll, putAsk) ],
  putMine: [ 'alice', withDel(PUT), S1, both(seedAll, putAsk) ],
  rePut: [ 'alice', withDel(PUT), S0, seedAll ],
  ready: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), { circleAsk: CIR, circleName: CNAME }), S0, seedAll ],
  unreadyAdmin: [ 'dave', withDel(STOP), S1, both(seedAll, putAsk) ],
  unreadyRun: [ 'ad0', withDel(STOP), S1, both(seedAll, putAsk) ],
  readyAsk: [ 'dave', readyAsk, S0, seedAll ],
  // ask… = burn 을 넣기 신청(asks)의 규칙 앞에
  askCreate: [ 'dave', putAsk, S1, seedAll ],
  askReady: [ 'dave', readyAsk, S0, seedAll ],
});
// 범위와 모집: 꽉 찬 모임 + 그 30명 · 모임 밖 부그룹장 열 · 모임 밖 그룹 멤버 zed 까지 꽉 찬 그룹(50명). 묶음은 화면이 보내는 모양 그대로
const UNTIL = Date.now() + 864e5, D5 = { 시작일: '2027-01-02', 종료일: '2027-01-05', ...INC }, OPEN5 = (extra = {}) => ({ ...D5, joinMode: { friends: 'off' }, circleOpen: 'ask', circleMax: 30, circleUntil: UNTIL, ...extra });
const seedZed = d => { const m = [...uids, ...Array.from({ length: 50 - uids.length }, (_, i) => (i < 10 ? `ad${i}` : i === 10 ? 'zed' : `c${i}`))]; return seedCircle(d, { memberUids: m, admins: m.slice(uids.length, uids.length + 10) }); };
const meetRef = d => doc(d, 'circles', CIR, 'meets', 'g'), fcRef = d => doc(d, 'users', 'alice', 'cards', 'g');
const meetCard = (more = {}) => ({ name: '세부', kind: 'trip', date: '2027-01-02', end: '2027-01-05', nextDate: '2027-01-01', last: '2027-01-05', count: uids.length, open: 'ask', max: 30, until: UNTIL, at: serverTimestamp(), ...more });
const seedMeet = d => setDoc(meetRef(d), meetCard({ born: Timestamp.now(), at: Timestamp.now() })), seedFriend = d => setDoc(doc(d, 'users', 'alice', 'friends', 'zed'), { name: 'Z', at: 1 }), seedReq = d => setDoc(doc(d, 'groups', 'g', 'requests', 'zed'), { name: 'Z', at: 1 });
const two = (x, card) => d => { const b = writeBatch(d); b.update(doc(d, 'groups', 'g'), x); card(b, d); return b.commit(); }, delMeet = (b, d) => b.delete(meetRef(d));
const FOFF = { joinMode: { friends: 'off' }, passHash: deleteField(), passV: deleteField() }, FPASS = { joinMode: { friends: 'password' }, passHash: 'b'.repeat(64), passV: 2 }, SHUT = { circleOpen: '', circleMax: 0, circleUntil: 0 };
const scopeOn = two({ circleOpen: 'ask', circleMax: 30, circleUntil: UNTIL, ...FOFF }, (b, d) => { b.set(meetRef(d), meetCard({ born: serverTimestamp() })); b.delete(fcRef(d)); });
const askIn = d => setDoc(doc(d, 'groups', 'g', 'requests', 'zed'), { name: 'Z', photo: BIG_PIC, at: serverTimestamp() });
Object.assign(OPS, {
  scopeOn: [ 'dave', scopeOn, () => ({ ...D5, joinMode: { friends: 'password' } }), both(seedZed, d => setDoc(fcRef(d), { name: 'x' })) ],
  scopeEdit: [ 'dave', two({ circleMax: 29, circleUntil: UNTIL + 1 }, (b, d) => b.update(meetRef(d), meetCard({ max: 29, until: UNTIL + 1 }))), OPEN5, both(seedZed, seedMeet) ],
  scopeOff: [ 'dave', two(SHUT, delMeet), OPEN5, both(seedZed, seedMeet) ],
  scopeOffFriend: [ 'dave', two({ ...SHUT, ...FPASS }, delMeet), OPEN5, both(seedZed, seedMeet) ],
  unlinkOpen: [ 'dave', two({ circle: '', circleName: '', ...SHUT }, delMeet), OPEN5, both(seedZed, seedMeet) ],
  unlinkOpenRun: [ 'ad0', two({ circle: '', circleName: '', ...SHUT }, delMeet), OPEN5, both(seedZed, seedMeet) ],
  recruitTake: [ 'dave', OPS.approve[1], () => OPEN5(ROOM()), both(seedReq, seedZed) ],
  // 예전 앱 모양의 친구 공개: 그룹 없는 모임(modeOff · modeOn) · 그룹에 든 닫힌 모임(modeOnC) · 열린 모임의 끄기(modeOffOpen)
  modeOff: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), FOFF), () => ({ joinMode: { friends: 'password' } }) ],
  modeOn: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), FPASS), () => ({ joinMode: { friends: 'off' } }) ],
  modeOnC: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), FPASS), () => ({ ...D5, joinMode: { friends: 'off' }, ...SHUT }), seedZed ],
  modeOffOpen: [ 'dave', d => updateDoc(doc(d, 'groups', 'g'), FOFF), OPEN5, both(seedZed, seedMeet) ],
  meetNew: [ 'dave', scopeOn, () => ({ ...D5, joinMode: { friends: 'password' } }), seedZed ],
  meetFix: [ 'bob', d => updateDoc(meetRef(d), meetCard({ name: '세부 2' })), () => OPEN5({ 이름: '세부 2' }), both(seedZed, seedMeet) ],
  reqRecruit: [ 'zed', askIn, () => OPEN5(ROOM()), seedZed ],
  reqFriend: [ 'zed', askIn, () => ({ ...ROOM(), joinMode: { friends: 'approval' } }), seedFriend ],
  reqFriendC: [ 'zed', askIn, () => ({ ...ROOM(), ...D5, joinMode: { friends: 'approval' } }), both(seedZed, seedFriend) ],
});
const ROOM = () => ({ memberUids: uids.slice(0, Math.min(N, 29)), inviteExp: FULL ? Date.now() + 864e5 : 0 });
const joinArgs = u => (FULL ? { memberUids: arrayUnion(u), viewers: arrayUnion(u) } : { memberUids: arrayUnion(u) });
let env = null;
// burn = 27식쯤 하는 칸을 여유가 다할 때까지, 그 뒤 한 칸 안은 식 5개쯤 하는 비교(FINE)로 한 번 더 좁힘
const EACH = 27, FINE = 5.4;
async function room(run) {
  if (!(await run(0, 0))) return null;
  let lo = 0, hi = 60;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (await run(mid, 0)) lo = mid; else hi = mid; }
  let j = 0; while (j < 5 && await run(lo, j + 1)) j++;
  return { lo, left: Math.round(lo * EACH + j * FINE) };
}
const say = (name, r) => console.log(r ? `${name}: 여유 burn ≈ ${r.lo} (식 ${r.left}개쯤)` : `${name}: 실패 (burn 0)`);
if (process.env.ROW) {
  // 행 쓰기: 여행의 팀 송금 표시(이름 키 · 팀 6개) · 꽉 찬 반복 일정 · 각자 체크
  const RT = { t1: { name: 'ALICE·BOB', members: ['ALICE', 'BOB'], o: 0 }, t2: { name: 'DAVE·M0', members: ['DAVE', 'M0'], o: 1 },
    ...Object.fromEntries([2, 3, 4, 5].map(i => [`t${i + 1}`, { name: `팀${i}`, members: [`사람${i}-0`, `사람${i}-1`], o: i }])) };
  const st = (who, d) => ({ ...d, 수정자: who, 수정시각: serverTimestamp() });
  const xf = { tab: '송금', 보낸쪽: 'DAVE·M0', 받는쪽: 'ALICE·BOB', 보낸팀: 't2', 받는팀: 't1', 금액: 30000, 통화: '원', 표시: '보냄' };
  const R = { 주기: '월', 요일: 6, n: -1, 끝: '2027-12-31' };
  const fullPlan = { tab: '일정', 제목: '정기 모임', 날짜: '2027-02-06', 시간: '19:00', 장소: 'x', 메모: 'm'.repeat(4000), 순서: 1, 분류: '식사', 보류: '',
    시리즈: 'k9', 반복: R, 건너뜀: Array.from({ length: 60 }, (_, i) => `2027-03-${String(i % 28 + 1).padStart(2, '0')}`), 위치: { lat: 37.5, lng: 127, placeId: 'p'.repeat(300), at: 1 } };
  const ROPS = {
    xferCreate: ['create', 'bob', d => setDoc(doc(d, 'groups', 'g', 'rows', 'x1'), st('bob', xf))],
    xferUpdate: ['update', 'dave', d => updateDoc(doc(d, 'groups', 'g', 'rows', 'x0'), st('dave', { 표시: '받음', 금액: 31000 }))],
    planCreate: ['create', 'bob', d => setDoc(doc(d, 'groups', 'g', 'rows', 'k9'), st('bob', fullPlan))],
    planOcc: ['create', 'bob', d => setDoc(doc(d, 'groups', 'g', 'rows', 'plan-k9-2027-03-06'), st('bob', { ...fullPlan, 날짜: '2027-03-06', 반복: '', 건너뜀: '' }))],
    planUpdate: ['update', 'dave', d => updateDoc(doc(d, 'groups', 'g', 'rows', 'k0'), st('dave', { 메모: 'y', 건너뜀: fullPlan.건너뜀 }))],
    postCreate: ['create', 'bob', d => setDoc(doc(d, 'groups', 'g', 'rows', 'f1'), st('bob', { tab: '피드', uid: 'bob', 작성자: 'BOB', 본문: 'x'.repeat(4000), 토픽: 't', 좋아요: [], 사진정보: 'y'.repeat(2000) }))],
    postEdit: ['update', 'bob', d => updateDoc(doc(d, 'groups', 'g', 'rows', 'f0'), st('bob', { 본문: 'y', 토픽: 'u' }))],
    eachCheck: ['update', 'bob', d => updateDoc(doc(d, 'groups', 'g', 'rows', 'e0'), new FieldPath('체크', 'bob'), true)],
  };
  const rowTry = async (opName, k, j) => {
    const [mark, who, fn] = ROPS[opName];
    const parts = [...Array(Math.floor(k / 25)).fill('t25()'), ...Array(Math.floor((k % 25) / 5)).fill('t5()'), ...Array(k % 5).fill('t1()'), ...Array(j).fill('1 == 1')];
    const burn = parts.length ? `${parts.join(' && ')} && ` : '';
    const fn5 = `function t1() { return 1 == 1 && 1 == 1 && 1 == 1 && 1 == 1 && 1 == 1; }
        function t5() { return t1() && t1() && t1() && t1() && t1(); }
        function t25() { return t5() && t5() && t5() && t5() && t5(); }`;
    const head = `allow ${mark}: if isMember(groupId)`;
    if (!base0.includes(head)) throw new Error(`mark ${head}`);
    const rules = base0.replace(head, `${fn5}\n        allow ${mark}: if ${burn}isMember(groupId)`);
    if (env) await env.cleanup();
    env = await initializeTestEnvironment({ projectId: 'demo-uritrip', firestore: { rules, host: '127.0.0.1', port: PORT } });
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async c => {
      const d = c.firestore();
      await setDoc(doc(d, 'groups', 'g'), { ...grp(), teams: RT, 정산방식: '팀', admins: [], perms: { plan: 'all', book: 'all', money: 'all', prep: 'all', feed: 'all', share: 'all', poll: 'all', info: 'all', invite: 'all' }, viewers: uids.slice(10, 20) });
      await setDoc(doc(d, 'groups', 'g', 'rows', 'x0'), xf);
      await setDoc(doc(d, 'groups', 'g', 'rows', 'f0'), { tab: '피드', uid: 'bob', 작성자: 'BOB', 본문: 'x', 토픽: 't', 좋아요: uids });
      await setDoc(doc(d, 'groups', 'g', 'rows', 'k0'), { ...fullPlan, 시리즈: 'k0', 건너뜀: [] });
      await setDoc(doc(d, 'groups', 'g', 'rows', 'e0'), { tab: '준비', 할일: '여권', 각자: '예', 체크: Object.fromEntries(uids.slice(0, 25).filter(u => u !== 'bob').map(u => [u, true])) });
    });
    try { await fn(env.authenticatedContext(who).firestore()); return true; } catch (e) { if (process.env.V) console.log(String(e.message).slice(0, 200)); return false; }
  };
  for (const opName of (process.env.OPS || Object.keys(ROPS).join(',')).split(',')) {
    say(opName, await room((k, j) => rowTry(opName, k, j)));
  }
  if (env) await env.cleanup();
  process.exit(0);
}
if (process.env.CIRCLE) {
  const CID = 'circle-abcdefghijkl-0123', c50 = ['alice', ...Array.from({ length: 49 }, (_, i) => (i < 10 ? `ad${i}` : `m${i}`))], c49 = c50.slice(0, 49), ads = c50.slice(1, 11);
  const old = Timestamp.fromMillis(Date.now() - 9e6), now = Timestamp.fromMillis(Date.now() - 6e4);
  const cir = d => doc(d, 'circles', CID), sub = (d, ...p) => doc(d, 'circles', CID, ...p), ib = (d, u, id) => doc(d, 'users', u, 'inbox', id);
  const full = (m = c50) => ({ name: '가'.repeat(40), memo: '나'.repeat(500), owner: 'alice', admins: ads, memberUids: m, banned: Array.from({ length: 49 }, (_, i) => `banned-user-${i}`), at: old });
  const batch = (d, fn) => { const b = writeBatch(d); fn(b); return b.commit(); };
  const link = d => setDoc(sub(d, 'secret', 'invite'), { code: CODE, exp: Date.now() + 864e5, at: now });
  const cut = { at: serverTimestamp() };
  // [규칙의 자리, 누가, 쓰기, 그룹의 멤버, 먼저 넣어 둘 문서]
  const COPS = {
    info: ['c', 'ad0', d => updateDoc(cir(d), { name: 'x', memo: 'y' })],
    ban: ['c', 'ad0', d => updateDoc(cir(d), { banned: arrayUnion('zed') })],
    admins: ['c', 'alice', d => batch(d, b => { b.update(cir(d), { admins: ads.slice(1).concat('m20') }); b.delete(sub(d, 'secret', 'invite')); }), c50, link],
    transfer: ['c', 'alice', d => updateDoc(cir(d), { owner: 'ad0', admins: ads.slice(1).concat('alice') })],
    accept: ['c', 'ad0', d => batch(d, b => { b.update(cir(d), { memberUids: arrayUnion('zed') }); b.delete(sub(d, 'requests', 'zed')); }), c49, d => setDoc(sub(d, 'requests', 'zed'), { name: 'Z', at: now })],
    kickBan: ['c', 'ad0', d => batch(d, b => { b.update(cir(d), { memberUids: arrayRemove('m30'), banned: arrayUnion('m30') }); b.set(sub(d, 'cuts', 'm30'), cut); })],
    kickAdmin: ['c', 'alice', d => batch(d, b => { b.update(cir(d), { memberUids: arrayRemove('ad5'), admins: arrayRemove('ad5'), banned: arrayUnion('ad5') }); b.set(sub(d, 'cuts', 'ad5'), cut); b.delete(sub(d, 'secret', 'invite')); }), c50, link],
    leave: ['c', 'm30', d => batch(d, b => { b.update(cir(d), { memberUids: arrayRemove('m30') }); b.set(sub(d, 'cuts', 'm30'), cut); })],
    leaveAdmin: ['c', 'ad5', d => batch(d, b => { b.update(cir(d), { memberUids: arrayRemove('ad5'), admins: arrayRemove('ad5') }); b.set(sub(d, 'cuts', 'ad5'), cut); b.delete(sub(d, 'secret', 'invite')); }), c50, link],
    joinInvite: ['c', 'zed', d => batch(d, b => { b.update(cir(d), { memberUids: arrayUnion('zed') }); b.delete(ib(d, 'zed', `c-${CID}`)); b.delete(sub(d, 'requests', 'zed')); }), c49,
      async d => { await setDoc(sub(d, 'cuts', 'zed'), { at: old }); await setDoc(sub(d, 'requests', 'zed'), { name: 'Z', at: now }); await setDoc(ib(d, 'zed', `c-${CID}`), { type: 'circleInvite', circle: CID, circleName: 'x', fromUid: 'ad5', fromName: 'A', at: now }); }],
    joinLink: ['c', 'zed', d => batch(d, b => { b.set(sub(d, 'joins', 'zed'), { code: CODE, at: serverTimestamp() }); b.update(cir(d), { memberUids: arrayUnion('zed') }); b.delete(sub(d, 'requests', 'zed')); }), c49,
      async d => { await link(d); await setDoc(sub(d, 'cuts', 'zed'), { at: old }); await setDoc(sub(d, 'requests', 'zed'), { name: 'Z', at: now }); }],
    takeOver: ['c', 'ad5', d => updateDoc(cir(d), { owner: 'ad5', admins: arrayRemove('ad5') })],
    close: ['c', 'alice', d => setDoc(cir(d), { gone: true, memberUids: [], at: old })],
    meetInvite: ['i', 'm13', d => setDoc(ib(d, 'm30', 'g'), { groupName: '세부', kind: 'trip', fromUid: 'm13', fromName: 'M', code: CODE, at: serverTimestamp(), via: CID, circle: '', circleName: '' }), c50],
    // 예전 앱이 친구에게 보내는 모임 초대 (그룹 규칙이 없는 예전 규칙 파일로도 잴 수 있음)
    friendInvite: ['i', 'm13', d => setDoc(ib(d, 'm30', 'g'), { groupName: '세부', kind: 'trip', fromUid: 'm13', fromName: 'M', code: CODE, at: serverTimestamp() }), c50, d => setDoc(doc(d, 'users', 'm30', 'friends', 'm13'), { name: 'M', at: old })],
    circleInvite: ['i', 'ad5', d => setDoc(ib(d, 'zed', `c-${CID}`), { type: 'circleInvite', circle: CID, circleName: '가'.repeat(40), fromUid: 'ad5', fromName: 'A', viaGroup: 'g', at: serverTimestamp() })],
  };
  const AT = { c: 'allow update: if signedIn() && updateOk(', i: 'allow create, update: if signedIn() && me() != uid && ' };
  const circleTry = async (opName, k, j) => {
    const [where, who, fn, members, seed] = COPS[opName], at = base0.lastIndexOf(AT[where]);
    if (at < 0) throw new Error('mark circles');
    const burn = [...Array(k).fill('t1()'), ...Array(j).fill('1 == 1')].map(x => `${x} && `).join('');
    const rules = `${base0.slice(0, at)}function t1() { return 1 == 1 && 1 == 1 && 1 == 1 && 1 == 1 && 1 == 1; }\n${AT[where].replace('if signedIn()', `if ${burn}signedIn()`)}${base0.slice(at + AT[where].length)}`;
    if (env) await env.cleanup();
    env = await initializeTestEnvironment({ projectId: 'demo-uritrip', firestore: { rules, host: '127.0.0.1', port: PORT } });
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async c => { const d = c.firestore(); await setDoc(cir(d), full(members)); if (seed) await seed(d);
      await setDoc(doc(d, 'groups', 'g'), { ...grp(), memberUids: ['alice', 'm13', 'ad5', 'zed'], admins: [], viewers: [], perms: {}, inviteExp: 0 }); });
    try { await fn(env.authenticatedContext(who).firestore()); return true; } catch (e) { if (process.env.V) console.log(String(e.message).slice(0, 200)); return false; }
  };
  for (const opName of (process.env.OPS || Object.keys(COPS).join(',')).split(',')) say(opName, await room((k, j) => circleTry(opName, k, j)));
  await env.cleanup();
  process.exit(0);
}
if (process.env.WIDE) {
  // 그룹 전체 글: 모임 = 꽉 찬 grp() + 그룹 칸, 그룹 = 그 30명 · 모임 밖 부그룹장 열 · 나머지까지 50명. bob = 글쓴이, dave = 모임 관리자, ad9 = 모임 밖 부그룹장(목록의 끝), c19 = 모임 밖 그룹 멤버(50명 목록의 끝)
  const TH = `data:image/webp;base64,${'A/+9'.repeat(280)}`, PH = Array.from({ length: 5 }, (_, i) => `photo-abcdefgh${i}`), W = { 폭: CIR, 폭번: 1 };
  const post = (extra = {}) => ({ tab: '피드', uid: 'bob', 작성자: 'BOB', 본문: '글'.repeat(4000), 토픽: '산', 좋아요: [], 작성시각: '2027-01-02T09:00:00+09:00', 사진정보: JSON.stringify(PH.map(id => ({ id, w: 1200, h: 900, t: TH, b: 299999 }))), ...extra });
  const st = (who, d) => ({ ...d, 수정자: who, 수정시각: serverTimestamp() }), rw = (d, id = 'w1', g = 'g') => doc(d, 'groups', g, 'rows', id), sg = (d, id = 'w1', g = 'g') => doc(d, 'circles', CIR, 'posts', `${g}_${id}`);
  const mark = (id, g, at) => ({ gid: g, post: id, uid: 'bob', at }), batch = (d, fn) => { const b = writeBatch(d); fn(b); return b.commit(); }, five = ['g0', 'g1', 'g2', 'g3', 'g4'];
  const send = d => batch(d, b => { b.set(rw(d, 'n1'), st('bob', post(W))); b.set(sg(d, 'n1'), mark('n1', 'g', serverTimestamp())); b.update(doc(d, 'groups', 'g'), { 'activity.feed': serverTimestamp() }); b.set(doc(d, 'users', 'bob'), { seen: { g: { feed: serverTimestamp() } } }, { merge: true }); });
  const low = d => updateDoc(rw(d), { 폭: '' }), clear = (d, gs) => batch(d, b => gs.forEach(g => b.delete(sg(d, 'w1', g)))), pic = d => doc(d, 'groups', 'g', 'photos', PH[4]);
  const upPic = d => batch(d, b => { b.set(doc(d, 'groups', 'g', 'photos', 'p2'), { post: 'w1', uid: 'bob', mime: 'image/jpeg', w: 1, h: 1, bytes: 300000, data: Bytes.fromUint8Array(new Uint8Array(300000)) }); b.update(doc(d, 'groups', 'g'), { photoCount: increment(1), photoLast: 'p2' }); });
  const ROWS = 'match /rows/{rowId} {', PICS = 'match /photos/{photoId} {', POSTS = 'match /posts/{pid} {';
  // [규칙의 자리, 그 뒤 첫 allow 의 머리, 누가, 쓰기나 읽기]. 뺀 모임 다섯(g0~g4)의 표지는 죽은 표지, frank 는 그 모임들의 관리자이고 그룹 밖
  const WOPS = {
    postOnly: [ROWS, 'allow create: if ', 'bob', d => setDoc(rw(d, 'n1'), st('bob', post()))],
    widePost: [ROWS, 'allow create: if ', 'bob', send],
    signNew: [POSTS, 'allow create: if ', 'bob', send],
    wideEdit: [ROWS, 'allow update: if isMember(groupId)', 'bob', d => updateDoc(rw(d), st('bob', { 본문: '글'.repeat(4001), 토픽: '강' }))],
    wideTopic: [ROWS, 'allow update: if isMember(groupId)', 'm26', d => updateDoc(rw(d), st('m26', { 토픽: '강' }))],
    lowerAuthor: [ROWS, 'allow update: if signedIn() && request', 'bob', low],
    lowerAdmin: [ROWS, 'allow update: if signedIn() && request', 'dave', low],
    lowerRun: [ROWS, 'allow update: if signedIn() && request', 'ad9', d => batch(d, b => { b.update(rw(d), { 폭: '' }); b.delete(sg(d)); })],
    rowGetMember: [ROWS, 'allow get: if ', 'm26', d => getDocFromServer(rw(d))],
    rowGetWide: [ROWS, 'allow get: if ', 'c19', d => getDocFromServer(rw(d))],
    photoGetWide: [PICS, 'allow get: if ', 'c19', d => getDocFromServer(pic(d))],
    photoNew: [PICS, 'allow create: if ', 'bob', upPic], // 열린 글에 그룹의 멤버인 글쓴이가
    photoNewOut: [PICS, 'allow create: if ', 'bob', upPic], // 그룹을 나간 글쓴이가 번호만 다른 닫힌 글에 (끝까지 셈하는 길)
    signDead: [POSTS, 'allow delete: if ', 'c19', d => clear(d, ['g0'])],
    signDead5: [POSTS, 'allow delete: if ', 'c19', d => clear(d, five)],
    signDeadOut: [POSTS, 'allow delete: if ', 'frank', d => clear(d, five)],
  };
  const wideTry = async (opName, k, j) => {
    const [part, head, who, fn] = WOPS[opName], from = base0.indexOf(part), at = base0.indexOf(head, from), end = base0.indexOf(';', at), body = at + 'allow '.length + base0.slice(at + 'allow '.length).indexOf(': if ') + ': if '.length;
    if (from < 0 || at < 0) return false; // 이 규칙 파일에는 없는 자리 (예전 규칙)
    const burn = [...Array(Math.floor(k / 25)).fill('t25()'), ...Array(Math.floor((k % 25) / 5)).fill('t5()'), ...Array(k % 5).fill('t1()'), ...Array(j).fill('1 == 1')].map(x => `${x} && `).join('');
    const fn5 = 'function t1() { return 1 == 1 && 1 == 1 && 1 == 1 && 1 == 1 && 1 == 1; }\nfunction t5() { return t1() && t1() && t1() && t1() && t1(); }\nfunction t25() { return t5() && t5() && t5() && t5() && t5(); }\n';
    const all = /get|delete/.test(head), rules = `${base0.slice(0, at)}${fn5}${base0.slice(at, body)}${burn}${all ? '(' : ''}${base0.slice(body, end)}${all ? ')' : ''}${base0.slice(end)}`;
    if (env) await env.cleanup();
    env = await initializeTestEnvironment({ projectId: 'demo-uritrip', firestore: { rules, host: '127.0.0.1', port: PORT } });
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async c => {
      const d = c.firestore(), live = { circle: CIR, circleNo: 1, circleName: CNAME }; await seedAll(d); await setDoc(doc(d, 'groups', 'g'), { ...grp(), ...live, viewers: uids.slice(3, 13) });
      await setDoc(rw(d), post({ ...W, 좋아요: uids })); await setDoc(sg(d), mark('w1', 'g', Timestamp.now())); await setDoc(pic(d), { post: 'w1', uid: 'bob', mime: 'image/jpeg', w: 1, h: 1, data: Bytes.fromUint8Array(new Uint8Array(9)) });
      if (opName === 'photoNewOut') { await updateDoc(doc(d, 'circles', CIR), { memberUids: arrayRemove('bob') }); await updateDoc(rw(d), { 폭번: 9 }); }
      if (opName.startsWith('signDead')) for (const g of five) { await setDoc(doc(d, 'groups', g), { ...grp(), circle: '', circleNo: 1, circleName: '', admins: ['dave', 'frank'] }); await setDoc(rw(d, 'w1', g), post(W)); await setDoc(sg(d, 'w1', g), mark('w1', g, Timestamp.now())); }
    });
    try { await fn(env.authenticatedContext(who).firestore()); return true; } catch (e) { if (process.env.V) console.log(String(e.message).slice(0, 200)); return false; }
  };
  for (const opName of (process.env.OPS || Object.keys(WOPS).join(',')).split(',')) say(opName, await room((k, j) => wideTry(opName, k, j)));
  await env.cleanup();
  process.exit(0);
}
async function tryK(opName, k, j) {
  const parts = [...Array(Math.floor(k / 25)).fill('t25()'), ...Array(Math.floor((k % 25) / 5)).fill('t5()'), ...Array(k % 5).fill('t1()'), ...Array(j).fill('1 == 1')];
  const burn = parts.length ? `${parts.join(' && ')} && ` : '';
  const fn5 = `function t1() { return 1 == 1 && 1 == 1 && 1 == 1 && 1 == 1 && 1 == 1; }
      function t5() { return t1() && t1() && t1() && t1() && t1(); }
      function t25() { return t5() && t5() && t5() && t5() && t5(); }`;
  const head = MARK.replace('CALX ', '');
  const [part, mark] = opName.startsWith('create') ? ['match /groups/{groupId}', 'allow create: if signedIn()'] : opName.startsWith('ask') ? ['match /asks/{gid}', 'allow create, update: if signedIn()']
    : opName.startsWith('meet') ? ['match /meets/{gid}', 'allow create, update: if signedIn()'] : opName.startsWith('req') ? ['승인 요청: 주인의 친구가 승인제일 때', 'allow create: if signedIn()'] : ['', MARK];
  const cut = base.indexOf(part);
  if (cut < 0) return false; // 이 규칙 파일에는 없는 자리 (예전 규칙)
  const rules = base.slice(0, cut) + base.slice(cut).replace(mark, `${fn5}
      ${cut ? mark.replace('signedIn()', `${burn}signedIn()`) : head.replace('if signedIn() && ', 'if ' + burn + 'signedIn() && ').replace(/if $/, 'if ' + burn)}`);
  if (env) await env.cleanup();
  env = await initializeTestEnvironment({ projectId: 'demo-uritrip', firestore: { rules, host: '127.0.0.1', port: PORT } });
  await env.clearFirestore();
  const [who, fn, patch, seed] = OPS[opName];
  await env.withSecurityRulesDisabled(async c => { const d = c.firestore(); await setDoc(doc(d, 'groups', 'g'), { ...grp(), ...(patch ? patch() : {}) }); if (seed) await seed(d); });
  try { await fn(env.authenticatedContext(who).firestore()); return true; } catch (e) { if (process.env.V) console.log(String(e.message).slice(0, 200)); return false; }
}
for (const opName of (process.env.OPS || Object.keys(OPS).join(',')).split(',')) {
  say(opName, await room((k, j) => tryK(opName, k, j)));
}
if (env) await env.cleanup();
process.exit(0);
