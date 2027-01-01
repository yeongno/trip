// 보안 규칙 테스트(대화): 모임 · 그룹 · 1:1 의 글과 사진, 방 색인, 신고, 운영자 목록, 동의 칸 — 허용과 거부를 둘 다 본다.
// 실행: firebase emulators:exec --only firestore --project demo-uritrip "npm --prefix tests test"
//   rules.test.mjs 와 동시에 돌아서(node --test 는 파일마다 따로 돌림) 서로의 데이터를 지우지 않게 프로젝트 이름을 따로 씀
import { test, before, after, beforeEach, afterEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, collectionGroup, query, where, orderBy, limit, startAfter, writeBatch, runTransaction,
  deleteField, serverTimestamp, Timestamp, getCountFromServer, onSnapshot, setLogLevel, arrayUnion, arrayRemove
} from 'firebase/firestore';

setLogLevel('silent');

const G = 'trip-chat-1', C = 'circle-abcdefghijkl-01', DAY = 86400000;
const PRE = 'data:image/webp;base64,';
let env;
const opened = [];
const db = uid => { const c = uid ? env.authenticatedContext(uid) : env.unauthenticatedContext(), d = c.firestore(); opened.push([c, d]); return d; };
const asAdmin = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));

const pairOf = (a, b) => [a, b].sort().join('~');
const AB = pairOf('alice', 'bob');
// 방 셋: 읽고 쓰는 사람 · 남의 글도 지우는 사람 · 남. key 는 방 색인과 신고에 쓰는 열쇠
const ROOMS = {
  모임: { at: ['groups', G], key: 'g_' + G, writer: 'bob', other: 'alice', runs: ['alice', 'dave'], out: 'zoe' },
  그룹: { at: ['circles', C], key: 'c_' + C, writer: 'bob', other: 'erin', runs: ['alice', 'dave'], out: 'zoe' },
  초대방: { at: ['chatRooms', 'walk'], key: 'r_walk', writer: 'bob', other: 'alice', runs: [], out: 'erin' },
  '1:1': { at: ['dms', AB], key: 'd_' + AB, writer: 'bob', other: 'alice', runs: [], out: 'erin' }
};
const sec = (n = 0) => Math.floor(Date.now() / 1000) + n;
const midOf = (uid, n = 0) => `${sec(n)}_${uid}`;
const keep = (days = 180) => Timestamp.fromMillis(Date.now() + days * DAY);
const msg = (uid, over = {}) => ({ uid, at: serverTimestamp(), expireAt: keep(), text: '안녕', ...over });
const pic = (over = {}) => ({ w: 1200, h: 900, thumb: PRE + 'AAAA', ...over });
const raw = (uid, over = {}) => ({ uid, at: serverTimestamp(), expireAt: keep(), data: PRE + 'AAAA', ...over });
const chat = (d, r, mid) => doc(d, ...r.at, 'chat', mid);
const pics = (d, r, mid) => doc(d, ...r.at, 'chatPics', mid);
const send = (r, uid, mid = midOf(uid), over = {}) => setDoc(chat(db(uid), r, mid), msg(uid, over));
// 사진 글 묶음 [글 + 원본]
const sendPic = (r, uid, mid = midOf(uid), m = {}, p = {}, who = uid) => {
  const d = db(who), b = writeBatch(d);
  b.set(chat(d, r, mid), msg(uid, { text: '', pic: pic(), ...m }));
  b.set(pics(d, r, mid), raw(uid, p));
  return b.commit();
};
// 오래된 글을 규칙 없이 넣어 둠 (분 단위 앞)
const seed = (r, uid, minAgo, over = {}) => {
  const ms = Date.now() - minAgo * 60000, mid = `${Math.floor(ms / 1000)}_${uid}`, t = { at: Timestamp.fromMillis(ms), expireAt: Timestamp.fromMillis(ms + 180 * DAY) };
  return asAdmin(async d => {
    await setDoc(chat(d, r, mid), { uid, text: `글 ${minAgo}`, ...t, ...over });
    if (over.pic) await setDoc(pics(d, r, mid), { uid, data: PRE + 'AAAA', ...t });
  }).then(() => mid);
};
const each = (name, fn) => { for (const [k, r] of Object.entries(ROOMS)) test(`${k}: ${name}`, () => fn(r, k)); };

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-uritrip-chat',
    firestore: { rules: readFileSync(process.env.RULES || new URL('../firestore.rules', import.meta.url), 'utf8') }
  });
});
after(async () => { await env.cleanup(); });
afterEach(async () => { await Promise.all(opened.splice(0).map(([c, d]) => { env.contexts?.delete(c); return d.app.delete(); })); });

// 모임: alice 주인 · dave 관리자 · bob 멤버 · vic 보기 전용. 그룹: alice 그룹장 · dave 부그룹장 · bob · erin. zoe = 남. alice 와 bob 은 서로 친구
beforeEach(async () => {
  await env.clearFirestore();
  await asAdmin(async d => {
    await setDoc(doc(d, 'groups', G), {
      이름: '세부', kind: 'trip', modules: ['plan', 'feed'], owner: 'alice', admins: ['dave'], viewers: ['vic'],
      memberUids: ['alice', 'bob', 'dave', 'vic'], inviteCode: 'invite-code-abcdefghijkl-0123'
    });
    await setDoc(doc(d, 'circles', C), { name: '모임들', memo: '', owner: 'alice', admins: ['dave'], memberUids: ['alice', 'bob', 'dave', 'erin'], banned: [], at: Timestamp.now() });
    await setDoc(doc(d, 'chatRooms', 'walk'), { name: '산책', memberUids: ['alice', 'bob'], pending: [{ uid: 'erin', via: 'c_' + C }] });
    for (const [a, b] of [['alice', 'bob'], ['bob', 'alice']]) await setDoc(doc(d, 'users', a, 'friends', b), { name: b, photo: '', at: Timestamp.now() });
  });
});

describe('대화 글 보내기', () => {
  each('멤버(당사자)가 보내고 서로 읽는다, 남과 로그인 안 한 사람은 못 보내고 못 읽음', async r => {
    const mid = midOf(r.writer);
    await assertSucceeds(send(r, r.writer, mid));
    assert.equal((await assertSucceeds(getDoc(chat(db(r.other), r, mid)))).data().text, '안녕');
    await assertSucceeds(send(r, r.other));
    await assertFails(send(r, r.out));
    await assertFails(getDoc(chat(db(r.out), r, mid)));
    await assertFails(getDocs(collection(db(r.out), ...r.at, 'chat')));
    await assertFails(getDoc(chat(db(null), r, mid)));
    await assertFails(setDoc(chat(db(null), r, midOf('bob')), msg('bob')));
  });
  each('남의 이름으로 못 보냄: uid 칸 · 글 id 의 uid', async r => {
    await assertFails(setDoc(chat(db(r.writer), r, midOf(r.other)), msg(r.other)));
    await assertFails(setDoc(chat(db(r.writer), r, midOf(r.writer)), msg(r.other)));
    await assertFails(setDoc(chat(db(r.writer), r, midOf(r.other)), msg(r.writer)));
  });
  each('글 id 의 시각은 지금 앞뒤 120초 안, 모양은 10자리 초_uid', async r => {
    const u = r.writer;
    for (const n of [-110, 110]) await assertSucceeds(send(r, u, midOf(u, n)));
    for (const n of [-125, 125, -86400]) await assertFails(send(r, u, midOf(u, n)));
    for (const mid of [`${Date.now()}_${u}`, `${sec()}-${u}`, `${sec()}_${u}x`, `${sec()}_x${u}`, `${sec()}${u}`, `${sec()}_`, u, 'abcdefghij_' + u, `0${String(sec()).slice(1)}_${u}`]) await assertFails(send(r, u, mid));
  });
  each('같은 id 로 두 번 못 보내고(덮어쓰기 없음) 고치기도 없음', async r => {
    const u = r.writer, mid = midOf(u);
    await assertSucceeds(send(r, u, mid));
    await assertFails(send(r, u, mid));
    await assertFails(send(r, u, mid, { text: '바꿈' }));
    for (const v of [{ text: '바꿈' }, { at: serverTimestamp() }, { expireAt: keep(181) }, { 고침: true }, { text: deleteField() }]) await assertFails(updateDoc(chat(db(u), r, mid), v));
    for (const x of [r.other, ...r.runs]) await assertFails(updateDoc(chat(db(x), r, mid), { text: '바꿈' }));
    await assertSucceeds(send(r, u, midOf(u, 1))); // 다음 초의 글은 바로 됨
  });
  each('글자 1~1000자, 글자가 아니면 거부', async r => {
    const u = r.writer;
    await assertSucceeds(send(r, u, midOf(u, 0), { text: '가'.repeat(1000) }));
    await assertSucceeds(send(r, u, midOf(u, 1), { text: '😀'.repeat(500) })); // 자바스크립트 길이 1000
    let i = 2;
    for (const text of ['', '가'.repeat(1001), 5, null, ['a'], { a: 1 }]) await assertFails(send(r, u, midOf(u, i++), { text }));
    const { text, ...none } = msg(u);
    await assertFails(setDoc(chat(db(u), r, midOf(u, i++)), none));
  });
  each('낯선 칸 · 빠진 칸 · 지어낸 시각 · 보관 기한 창', async r => {
    const u = r.writer; let i = 0;
    const no = over => assertFails(send(r, u, midOf(u, i++), over));
    await no({ name: 'Bob' }); await no({ 폭: C }); await no({ pic: null }); await no({ re: null });
    await no({ at: Timestamp.now() }); await no({ at: Timestamp.fromMillis(Date.now() + DAY) });
    for (const expireAt of [keep(176), keep(184), keep(3650), keep(-1), Date.now() + 180 * DAY, '2027-01-01', null, serverTimestamp()]) await no({ expireAt });
    for (const k of ['at', 'expireAt', 'uid']) { const m = msg(u); delete m[k]; await assertFails(setDoc(chat(db(u), r, midOf(u, i++)), m)); }
    for (const n of [178, 182]) await assertSucceeds(send(r, u, midOf(u, i++), { expireAt: keep(n) }));
  });
  each('답장 칸은 글 id 모양만', async r => {
    const u = r.writer, old = await seed(r, r.other, 60);
    await assertSucceeds(send(r, u, midOf(u), { re: old }));
    let i = 1;
    for (const re of ['', 'x', 5, 'a/b', `${old}/x`, `1234567890_${'x'.repeat(129)}`, { mid: old }]) await assertFails(send(r, u, midOf(u, i++), { re }));
    const me = midOf(u, i); await assertFails(send(r, u, me, { re: me }));
  });
});

describe('모임 방', () => {
  const r = ROOMS.모임;
  test('보기 전용은 읽기만(피드 댓글과 같음), 예전에 쓴 자기 글은 지움', async () => {
    const mid = await seed(r, 'vic', 10), d = db('vic');
    await assertSucceeds(getDoc(chat(d, r, mid)));
    await assertSucceeds(getDocs(query(collection(d, ...r.at, 'chat'), orderBy('at', 'desc'), limit(40))));
    await assertFails(send(r, 'vic')); await assertFails(sendPic(r, 'vic', midOf('vic', 1)));
    await assertFails(setDoc(doc(d, 'groups', G, 'rows', 'c1'), { tab: '댓글', uid: 'vic', 글id: 'p', 내용: '1', 수정자: 'vic', 수정시각: serverTimestamp() })); // 같은 쪽인지
    await assertSucceeds(deleteDoc(chat(d, r, mid)));
  });
  test('피드 권한이 관리자만이어도 멤버는 대화를 씀', async () => {
    await asAdmin(d => updateDoc(doc(d, 'groups', G), { perms: { feed: 'admin' } }));
    await assertSucceeds(send(r, 'bob'));
  });
  test('내보낸 사람은 못 읽고 못 보내지만 자기 글은 지움, 새 멤버는 지난 글을 봄', async () => {
    const mine = await seed(r, 'bob', 10, { pic: pic() }), his = await seed(r, 'alice', 11);
    await asAdmin(d => updateDoc(doc(d, 'groups', G), { memberUids: ['alice', 'dave', 'erin'], banned: ['bob'], viewers: [] }));
    const d = db('bob');
    await assertFails(send(r, 'bob')); await assertFails(getDoc(chat(d, r, his))); await assertFails(getDoc(pics(d, r, mine))); await assertFails(getDocs(collection(d, ...r.at, 'chat')));
    await assertFails(deleteDoc(chat(d, r, his)));
    const b = writeBatch(d); b.delete(chat(d, r, mine)); b.delete(pics(d, r, mine)); await assertSucceeds(b.commit());
    await assertSucceeds(getDoc(chat(db('erin'), r, his)));
  });
  test('없는 모임 · 지운 모임의 방은 아무도 못 읽고 못 씀', async () => {
    const mid = await seed(r, 'alice', 10);
    await assertSucceeds(deleteDoc(doc(db('alice'), 'groups', G)));
    for (const u of ['alice', 'bob']) { await assertFails(getDoc(chat(db(u), r, mid))); await assertFails(getDocs(collection(db(u), ...r.at, 'chat'))); await assertFails(send(r, u)); }
  });
  test('글을 보내도 모임 문서는 그대로', async () => {
    const at = () => asAdmin(async d => { at.v = JSON.stringify((await getDoc(doc(d, 'groups', G))).data()); }).then(() => at.v);
    const a = await at(); await sendPic(r, 'bob'); assert.equal(await at(), a);
  });
});

describe('그룹 방', () => {
  const r = ROOMS.그룹;
  test('그룹에서 빠진 사람은 못 읽고 못 씀', async () => {
    const mid = await seed(r, 'alice', 10);
    await asAdmin(d => updateDoc(doc(d, 'circles', C), { memberUids: arrayRemove('erin'), banned: ['erin'] }));
    await assertFails(getDoc(chat(db('erin'), r, mid))); await assertFails(send(r, 'erin'));
  });
  test('지운 그룹(껍데기)은 그룹장이던 사람도 못 읽고 못 씀', async () => {
    const mid = await seed(r, 'alice', 10);
    await asAdmin(d => setDoc(doc(d, 'circles', C), { gone: true, memberUids: [], at: Timestamp.now() }));
    for (const u of ['alice', 'bob']) { await assertFails(getDoc(chat(db(u), r, mid))); await assertFails(getDocs(collection(db(u), ...r.at, 'chat'))); await assertFails(send(r, u)); }
  });
  test('모임에만 든 사람은 그 모임이 든 그룹의 대화를 못 봄', async () => {
    const mid = await seed(r, 'alice', 10);
    await asAdmin(d => updateDoc(doc(d, 'groups', G), { circle: C, circleNo: 1, circleName: '모임들' }));
    await assertFails(getDoc(chat(db('vic'), r, mid))); await assertFails(send(r, 'vic'));
    const inMeet = await seed(ROOMS.모임, 'alice', 9); // 거꾸로: 그룹에만 든 사람은 모임의 대화를 못 봄
    await assertFails(getDoc(chat(db('erin'), ROOMS.모임, inMeet)));
  });
});

describe('초대방 참여와 색인은 서버만 바꾼다', () => {
  test('초대만 받은 사람, 나간 사람은 볼 수 없음. 내 색인도 read 외에는 못 고침', async () => {
    const r = ROOMS.초대방, mid = await seed(r, 'bob', 4, { pic: pic() }), d = db('alice'), e = db('erin');
    const index = (db, u) => doc(db, 'users', u, 'rooms', r.key);
    await assertFails(setDoc(index(d, 'alice'), { read: serverTimestamp() }));
    await asAdmin(async a => {
      await setDoc(index(a, 'alice'), { members: ['alice', 'bob'], name: '산책' });
      await setDoc(index(a, 'erin'), { invite: 'alice', name: '산책' });
    });
    await assertSucceeds(updateDoc(index(d, 'alice'), { read: serverTimestamp() }));
    await assertFails(updateDoc(index(e, 'erin'), { members: ['erin'], invite: deleteField() }));
    await assertFails(updateDoc(index(e, 'erin'), { read: serverTimestamp() }));
    await assertFails(deleteDoc(index(d, 'alice')));
    await assertFails(getDoc(doc(e, ...r.at)));
    await assertFails(getDocs(collection(d, 'chatRooms')));
    await assertFails(setDoc(doc(d, 'chatRooms', 'other'), { memberUids: ['alice'] }));
    await assertFails(updateDoc(doc(d, ...r.at), { memberUids: arrayUnion('erin') }));
    await assertFails(deleteDoc(doc(d, ...r.at)));
    await asAdmin(a => updateDoc(doc(a, ...r.at), { memberUids: ['bob'] }));
    for (const x of [d, e]) {
      await assertFails(getDoc(chat(x, r, mid)));
      await assertFails(getDoc(pics(x, r, mid)));
    }
    await assertFails(send(r, 'alice'));
  });
});

describe('1:1 방', () => {
  const r = ROOMS['1:1'];
  const dm = pair => ({ at: ['dms', pair] });
  test('친구를 끊으면 어느 쪽이 끊었든 둘 다 못 보내고, 지난 글은 읽고 자기 글은 지움', async () => {
    const mid = await seed(r, 'bob', 10);
    for (const [a, b] of [['alice', 'bob'], ['bob', 'alice']]) {
      await asAdmin(d => deleteDoc(doc(d, 'users', a, 'friends', b)));
      for (const u of ['alice', 'bob']) { await assertFails(send(r, u)); await assertFails(sendPic(r, u, midOf(u, 1))); await assertSucceeds(getDoc(chat(db(u), r, mid))); }
      await asAdmin(d => setDoc(doc(d, 'users', a, 'friends', b), { name: b, at: Timestamp.now() }));
      await assertSucceeds(send(r, a, midOf(a, a === 'alice' ? 2 : 3))); // 다시 친구가 되면 됨
    }
    await asAdmin(d => deleteDoc(doc(d, 'users', 'alice', 'friends', 'bob')));
    await assertSucceeds(deleteDoc(chat(db('bob'), r, mid)));
  });
  test('친구가 아닌 사람에게는 못 보냄, 한쪽만 넣은 친구도', async () => {
    await assertFails(send(dm(pairOf('alice', 'zoe')), 'zoe'));
    await asAdmin(d => setDoc(doc(d, 'users', 'zoe', 'friends', 'alice'), { name: 'a', at: Timestamp.now() }));
    for (const u of ['zoe', 'alice']) await assertFails(send(dm(pairOf('alice', 'zoe')), u));
  });
  test('방 이름은 글자순 두 uid 뿐: 뒤집기 · 혼자 · 셋 · 남의 방', async () => {
    await asAdmin(async d => { for (const x of ['alice', 'bob']) await setDoc(doc(d, 'users', x, 'friends', x), { name: x }); });
    for (const p of ['bob~alice', 'bob~bob', 'bob', 'alice~bob~carol', '~bob', 'bob~', '~alice~bob', 'alice~~bob', 'alice-bob']) {
      await assertFails(send(dm(p), 'bob')); await assertFails(getDocs(collection(db('bob'), 'dms', p, 'chat'))); await assertFails(getDoc(doc(db('bob'), 'dms', p, 'chat', midOf('bob'))));
    }
    await assertFails(getDocs(collection(db('erin'), 'dms', AB, 'chat')));
  });
  test('대문자 · 숫자 · 소문자가 섞인 uid 의 순서가 자바스크립트 sort 와 같음', async () => {
    for (const [a, b] of [['Zed1', 'alice'], ['9x', 'Ab'], ['aB', 'ab'], ['user', 'user1']]) {
      const p = pairOf(a, b);
      await asAdmin(async d => { await setDoc(doc(d, 'users', a, 'friends', b), { name: b }); await setDoc(doc(d, 'users', b, 'friends', a), { name: a }); });
      await assertSucceeds(send(dm(p), a)); await assertSucceeds(send(dm(p), b)); await assertFails(send(dm(p.split('~').reverse().join('~')), a));
    }
  });
  test('방 문서와 방 목록은 없음', async () => {
    const d = db('alice');
    await assertFails(getDoc(doc(d, 'dms', AB))); await assertFails(setDoc(doc(d, 'dms', AB), { a: 1 })); await assertFails(getDocs(collection(d, 'dms')));
  });
});

describe('대화 사진', () => {
  each('글과 원본을 한 묶음으로만 (글자가 같이 있어도 됨)', async r => {
    const u = r.writer, mid = midOf(u);
    await assertSucceeds(sendPic(r, u, mid));
    await assertSucceeds(sendPic(r, u, midOf(u, 1), { text: '사진이에요', re: mid }, { data: 'data:image/jpeg;base64,AAA=' }));
    await assertSucceeds(getDoc(pics(db(r.other), r, mid)));
    await assertFails(getDoc(pics(db(r.out), r, mid))); await assertFails(getDocs(collection(db(r.out), ...r.at, 'chatPics')));
    await assertFails(sendPic(r, r.out));
    await assertFails(send(r, u, midOf(u, 2), { pic: pic() }));               // 원본 없이 pic
    await assertFails(setDoc(pics(db(u), r, midOf(u, 3)), raw(u)));           // 글 없이 원본
  });
  each('pic 없는 글에 원본을 붙이거나, 이미 보낸 글의 원본을 바꾸지 못함', async r => {
    const u = r.writer, d = db(u), mid = midOf(u);
    const b = writeBatch(d); b.set(chat(d, r, mid), msg(u)); b.set(pics(d, r, mid), raw(u)); await assertFails(b.commit());
    await assertSucceeds(send(r, u, mid)); await assertFails(setDoc(pics(d, r, mid), raw(u)));   // 글자 글에 나중에
    const p = midOf(u, 1); await assertSucceeds(sendPic(r, u, p));
    await assertFails(setDoc(pics(d, r, p), raw(u, { data: PRE + 'BBBB' }))); await assertFails(updateDoc(pics(d, r, p), { data: PRE + 'BBBB' }));
    await assertSucceeds(deleteDoc(pics(d, r, p))); await assertFails(setDoc(pics(d, r, p), raw(u, { data: PRE + 'BBBB' }))); // 지우고 다시 올리기로도
    await assertFails(sendPic(r, r.other, midOf(r.other), {}, { uid: u }));  // 원본의 uid 가 다름
  });
  each('작은 그림: 세 칸 · 정수 · 16,000자 · webp 와 jpeg 만', async r => {
    const u = r.writer; let i = 0;
    await assertSucceeds(sendPic(r, u, midOf(u, i++), { pic: pic({ thumb: PRE + 'a'.repeat(16000 - PRE.length) }) }));
    for (const p of [pic({ thumb: PRE + 'a'.repeat(16001 - PRE.length) }), pic({ thumb: 'data:image/svg+xml;base64,AAAA' }), pic({ thumb: PRE + 'a"b' }), pic({ thumb: 'https://example.org/a.png' }), pic({ thumb: '' }), pic({ w: 0 }), pic({ h: 1.5 }), pic({ w: '9' }), pic({ x: 1 }), { w: 1, h: 1 }, {}, 'x', ['a', 'b', 'c']]) await assertFails(sendPic(r, u, midOf(u, i++), { pic: p }));
  });
  each('원본: 네 칸 · 700,000자 · 보관 기한 · webp 와 jpeg 만', async (r, k) => {
    const u = r.writer; let i = 0;
    const t = Date.now(); await assertSucceeds(sendPic(r, u, midOf(u, i++), {}, { data: PRE + 'a'.repeat(700000 - PRE.length) })); const ms = Date.now() - t;
    console.log(`# ${k}: 700,000자 사진 글 묶음 ${ms}ms`);
    const { expireAt, ...none } = raw(u);
    for (const p of [{ data: PRE + 'a'.repeat(700001 - PRE.length) }, { data: 'data:image/svg+xml;base64,AAAA' }, { data: PRE + '<b>' }, { data: 5 }, { at: Timestamp.now() }, { expireAt: keep(400) }, { name: 'x' }]) await assertFails(sendPic(r, u, midOf(u, i++), {}, p));
    const d = db(u), mid = midOf(u, i++), b = writeBatch(d); b.set(chat(d, r, mid), msg(u, { pic: pic() })); b.set(pics(d, r, mid), none); await assertFails(b.commit());
  });
});

describe('대화 지우기', () => {
  each('쓴 사람과 방을 관리하는 사람만, 1:1 은 쓴 사람만', async r => {
    const a = await seed(r, r.other, 10), b = await seed(r, r.writer, 11);
    await assertFails(deleteDoc(chat(db(r.writer), r, a))); await assertFails(deleteDoc(chat(db(r.out), r, b))); await assertFails(deleteDoc(chat(db(null), r, b)));
    if (!r.runs.length) await assertFails(deleteDoc(chat(db(r.other), r, b)));
    await assertSucceeds(deleteDoc(chat(db(r.writer), r, b)));
    await assertSucceeds(deleteDoc(chat(db(r.writer), r, b)));      // 이미 없는 글을 다시 지워도 됨
    await assertFails(deleteDoc(chat(db(r.out), r, b)));            // 남은 없는 글도 못 지움(있는지 떠보지 못하게)
    let i = 20;
    for (const x of r.runs) { const m = await seed(r, r.writer, i++); await assertSucceeds(deleteDoc(chat(db(x), r, m))); }
  });
  each('사진 글은 원본과 한 묶음으로(또는 원본 먼저), 남의 원본은 못 지움', async r => {
    const u = r.writer, m = await seed(r, u, 10, { pic: pic() }), d = db(u);
    await assertFails(deleteDoc(chat(d, r, m)));                     // 원본을 남기고 글만
    await assertFails(deleteDoc(pics(db(r.out), r, m)));
    if (r.other === 'erin' || !r.runs.length) await assertFails(deleteDoc(pics(db(r.other), r, m)));
    const b = writeBatch(d); b.delete(chat(d, r, m)); b.delete(pics(d, r, m)); await assertSucceeds(b.commit());
    const again = writeBatch(d); again.delete(chat(d, r, m)); again.delete(pics(d, r, m)); await assertSucceeds(again.commit());
    const n = await seed(r, u, 12, { pic: pic() }); await assertSucceeds(deleteDoc(pics(d, r, n))); await assertSucceeds(deleteDoc(chat(d, r, n)));
    for (const x of r.runs) { const p = await seed(r, u, 13, { pic: pic() }), e = db(x), c = writeBatch(e); c.delete(chat(e, r, p)); c.delete(pics(e, r, p)); await assertSucceeds(c.commit()); }
  });
  each('사진 글 다섯을 한 묶음으로 지움(조회 한도 안)', async r => {
    const who = r.runs[0] || r.writer, d = db(who), b = writeBatch(d);
    for (let i = 0; i < 5; i++) { const m = await seed(r, r.writer, 30 + i, { pic: pic() }); b.delete(chat(d, r, m)); b.delete(pics(d, r, m)); }
    await assertSucceeds(b.commit());
  });
  each('남은 틈(알고 둠): 막 보낸 글을 지우면 120초 안에는 같은 id 로 다시 만들 수 있음, 지난 글은 안 됨', async r => {
    const u = r.writer, mid = midOf(u), old = await seed(r, u, 10);
    await send(r, u, mid); await deleteDoc(chat(db(u), r, mid)); await assertSucceeds(send(r, u, mid, { text: '다시' }));
    await deleteDoc(chat(db(u), r, old)); await assertFails(send(r, u, old));
  });
});

describe('대화 목록', () => {
  each('최근 40 · 더 옛 글 40 · 안 읽은 수 세기 · 실시간', async r => {
    await asAdmin(async d => {
      const b = writeBatch(d);
      for (let i = 0; i < 90; i++) { const ms = Date.now() - (i + 1) * 60000; b.set(chat(d, r, `${Math.floor(ms / 1000)}_${r.other}`), { uid: r.other, text: String(i), at: Timestamp.fromMillis(ms), expireAt: keep() }); }
      await b.commit();
    });
    const d = db(r.writer), col = collection(d, ...r.at, 'chat'), top = query(col, orderBy('at', 'desc'), limit(40));
    const one = await assertSucceeds(getDocs(top)); assert.deepEqual([one.size, one.docs[0].data().text, one.docs[39].data().text], [40, '0', '39']);
    const two = await assertSucceeds(getDocs(query(col, orderBy('at', 'desc'), startAfter(one.docs[39]), limit(40)))); assert.deepEqual([two.size, two.docs[0].data().text], [40, '40']);
    const since = q => query(collection(q, ...r.at, 'chat'), where('at', '>', Timestamp.fromMillis(Date.now() - 10.5 * 60000)));
    assert.equal((await assertSucceeds(getCountFromServer(since(d)))).data().count, 10);
    assert.equal((await assertSucceeds(getCountFromServer(query(since(d), limit(5))))).data().count, 5);
    await assertFails(getCountFromServer(since(db(r.out))));
    const seen = []; let off;
    await new Promise((ok, no) => { off = onSnapshot(top, s => { seen.push(s.docs[0].data().text); if (s.docs[0].data().text === '새 글') ok(); else if (seen.length === 1) send(r, r.other, midOf(r.other), { text: '새 글' }).catch(no); }, no); });
    off();
  });
  test('방을 가로지르는 목록은 누구도 못 봄', async () => {
    for (const u of ['alice', 'bob']) for (const c of ['chat', 'chatPics', 'rooms', 'reports']) {
      await assertFails(getDocs(collectionGroup(db(u), c))); await assertFails(getDocs(query(collectionGroup(db(u), c), where('uid', '==', u))));
    }
  });
});

describe('방 색인 users/{uid}/rooms', () => {
  const room = (d, uid, key = 'g_' + G) => doc(d, 'users', uid, 'rooms', key);
  test('서버가 쓴 것을 나만 읽고, read 하나만 서버 시각으로 고치고, 모임 · 그룹 방만 지움', async () => {
    await asAdmin(async d => { for (const k of ['g_' + G, 'c_' + C, 'd_alice']) await setDoc(room(d, 'bob', k), { at: Timestamp.now(), by: 'alice' }); });
    const d = db('bob');
    assert.equal((await assertSucceeds(getDocs(collection(d, 'users', 'bob', 'rooms')))).size, 3);
    await assertSucceeds(updateDoc(room(d, 'bob'), { read: serverTimestamp() }));
    await assertSucceeds(setDoc(room(d, 'bob'), { read: serverTimestamp() }, { merge: true }));
    const now = (await getDoc(room(d, 'bob'))).data(); assert.equal(now.by, 'alice'); assert.ok(now.read >= now.at);
    for (const v of [{ read: Timestamp.now() }, { read: Timestamp.fromMillis(Date.now() + DAY) }, { read: deleteField() }, { at: serverTimestamp() }, { by: 'bob' }, { read: serverTimestamp(), by: 'bob' }, { read: serverTimestamp(), x: 1 }, { read: serverTimestamp(), at: deleteField() }]) await assertFails(updateDoc(room(d, 'bob'), v));
    await assertFails(setDoc(room(d, 'bob'), { read: serverTimestamp() })); // 통째로 덮어쓰면 at · by 가 사라짐
    await assertSucceeds(deleteDoc(room(d, 'bob'))); await assertSucceeds(deleteDoc(room(d, 'bob', 'c_' + C)));
    await assertFails(deleteDoc(room(d, 'bob', 'd_alice'))); // 상대만 쓴 1:1 방을 탈퇴 때 서버가 찾는 길
  });
  test('아직 없는 방은 read 하나로만 만듦', async () => {
    const d = db('bob');
    await assertSucceeds(setDoc(room(d, 'bob'), { read: serverTimestamp() }, { merge: true }));
    await assertSucceeds(setDoc(room(d, 'bob', 'd_alice'), { read: serverTimestamp() }));
    for (const [k, v] of [['c_' + C, { at: serverTimestamp(), by: 'alice' }], ['c_' + C, { read: serverTimestamp(), at: serverTimestamp() }], ['c_' + C, { read: Timestamp.now() }], ['c_' + C, {}], ['x_1', { read: serverTimestamp() }], ['g', { read: serverTimestamp() }]]) await assertFails(setDoc(room(d, 'bob', k), v));
  });
  test('남의 방 색인은 읽기 · 쓰기 · 지우기 모두 안 됨', async () => {
    await asAdmin(d => setDoc(room(d, 'bob'), { at: Timestamp.now(), by: 'alice' }));
    for (const u of ['alice', null]) {
      const d = db(u);
      await assertFails(getDoc(room(d, 'bob'))); await assertFails(getDocs(collection(d, 'users', 'bob', 'rooms')));
      await assertFails(updateDoc(room(d, 'bob'), { read: serverTimestamp() })); await assertFails(deleteDoc(room(d, 'bob'))); await assertFails(setDoc(room(d, 'bob', 'c_' + C), { read: serverTimestamp() }));
    }
  });
});

describe('신고', () => {
  const rep = (r, uid, m, over = {}) => ({ by: uid, at: serverTimestamp(), expireAt: keep(365), room: r.key, mid: m.mid, uid: m.uid, text: m.text, pic: !!m.pic, why: '', ...over });
  const put = (r, uid, m, over, id = `${r.key}_${m.mid}_${uid}`) => setDoc(doc(db(uid), 'reports', id), rep(r, uid, m, over));
  each('읽을 수 있는 남의 글을 사본 그대로 신고, 사진 글도', async r => {
    const m = { mid: await seed(r, r.writer, 10, { text: '나쁜 말' }), uid: r.writer, text: '나쁜 말' };
    const p = { mid: await seed(r, r.writer, 11, { text: '', pic: pic() }), uid: r.writer, text: '', pic: true };
    await assertSucceeds(put(r, r.other, m, { why: '가'.repeat(200) })); await assertSucceeds(put(r, r.other, p));
    await assertFails(put(r, r.other, m));                         // 같은 글을 두 번
    await assertFails(put(r, r.out, m)); await assertFails(put(r, r.writer, m)); // 못 읽는 사람 · 자기 글
    const id = `${r.key}_${m.mid}_${r.other}`;
    for (const u of [r.other, r.writer]) { const d = db(u); await assertFails(getDoc(doc(d, 'reports', id))); await assertFails(getDocs(collection(d, 'reports'))); await assertFails(updateDoc(doc(d, 'reports', id), { why: 'x' })); await assertFails(deleteDoc(doc(d, 'reports', id))); }
  });
  each('지어낸 신고는 거부', async r => {
    const m = { mid: await seed(r, r.writer, 10, { text: '좋은 말' }), uid: r.writer, text: '좋은 말' }, u = r.other;
    for (const over of [{ text: '나쁜 말' }, { pic: true }, { pic: 'x' }, { uid: 'carol' }, { uid: u }, { by: r.writer }, { at: Timestamp.now() }, { expireAt: keep(180) }, { expireAt: keep(400) }, { why: '가'.repeat(201) }, { why: 5 }, { why: deleteField() }, { x: 1 }, { room: 'g_none' }, { room: 5 }, { room: '' }, { mid: '1234567890_bob' }]) {
      if (over.why && typeof over.why === 'object') { const v = rep(r, u, m); delete v.why; await assertFails(setDoc(doc(db(u), 'reports', `${r.key}_${m.mid}_${u}`), v)); } else await assertFails(put(r, u, m, over));
    }
    const no = { ...m, mid: '1234567890_' + r.writer }; await assertFails(put(r, u, no));           // 없는 글
    await assertFails(put(r, u, m, {}, 'any')); await assertFails(put(r, u, m, {}, `${r.key}_${m.mid}_${r.writer}`)); // 다른 id
  });
  test('빗금이 든 방 · 글 id 로 내가 지어낸 문서를 가리키지 못함', async () => {
    const mid = '1234567890_bob', u = 'alice';
    await asAdmin(async d => { await setDoc(doc(d, 'groups', G, 'rows', 'x', 'chat', mid), { uid: 'bob', text: '지어냄' }); await setDoc(doc(d, 'groups', G, 'chat', mid, 'a', 'b'), { uid: 'bob', text: '지어냄' }); });
    const v = { by: u, at: serverTimestamp(), expireAt: keep(365), uid: 'bob', text: '지어냄', pic: false, why: '' };
    await assertFails(setDoc(doc(db(u), 'reports', 'r1'), { ...v, room: `g_${G}/rows/x`, mid }));
    await assertFails(setDoc(doc(db(u), 'reports', 'r1'), { ...v, room: 'g_' + G, mid: `${mid}/a/b` }));
  });
  test('1:1 신고의 방 열쇠는 방 이름(두 uid), 친구를 끊은 뒤에도 신고함', async () => {
    const r = ROOMS['1:1'], m = { mid: await seed(r, 'bob', 10, { text: '글' }), uid: 'bob', text: '글' };
    await asAdmin(d => deleteDoc(doc(d, 'users', 'bob', 'friends', 'alice')));
    await assertFails(put({ key: 'd_bob' }, 'alice', m)); await assertFails(put({ key: 'd_bob~alice' }, 'alice', m));
    await assertSucceeds(put(r, 'alice', m));
  });
  test('신고 아래 문서(서버가 복사한 사진)와 운영자 목록은 아무도 못 봄', async () => {
    await asAdmin(async d => { await setDoc(doc(d, 'ops', 'chat'), { uids: ['alice'] }); await setDoc(doc(d, 'reports', 'r1', 'pic', 'a'), { data: 'x' }); });
    const d = db('alice');
    await assertFails(getDoc(doc(d, 'ops', 'chat'))); await assertFails(getDocs(collection(d, 'ops'))); await assertFails(setDoc(doc(d, 'ops', 'chat'), { uids: arrayUnion('alice') })); await assertFails(deleteDoc(doc(d, 'ops', 'chat')));
    await assertFails(getDoc(doc(d, 'reports', 'r1', 'pic', 'a'))); await assertFails(setDoc(doc(d, 'reports', 'r1', 'pic', 'b'), { data: 'x' }));
  });
});

describe('대화 규칙 동의 chatOk', () => {
  test('정수 1 이상만, 다른 칸 쓰기와 칸 없는 예전 문서는 그대로', async () => {
    const d = db('alice'), ref = doc(d, 'users', 'alice');
    await assertSucceeds(setDoc(ref, { name: 'Alice' }, { merge: true }));
    await assertSucceeds(setDoc(ref, { chatOk: 1 }, { merge: true })); await assertSucceeds(setDoc(ref, { chatOk: 2 }, { merge: true }));
    await assertSucceeds(setDoc(ref, { name: '앨리스', seen: { [G]: { feed: serverTimestamp() } } }, { merge: true }));
    for (const chatOk of [0, -1, 1.5, '1', true, null, [1], {}, serverTimestamp()]) await assertFails(setDoc(ref, { chatOk }, { merge: true }));
    await assertFails(setDoc(doc(db('bob'), 'users', 'alice'), { chatOk: 1 }, { merge: true }));
  });
});

describe('꽉 찬 방 (식 1000개 · 조회 한도)', () => {
  test('30명 모임 · 50명 그룹 · 답장 · 큰 사진도 보내고, 트랜잭션으로도 됨', async () => {
    const people = Array.from({ length: 50 }, (_, i) => 'member' + i);
    await asAdmin(async d => {
      await updateDoc(doc(d, 'groups', G), { memberUids: people.slice(0, 30), owner: 'member0', admins: people.slice(1, 9), viewers: people.slice(9, 29), banned: people.slice(30) });
      await updateDoc(doc(d, 'circles', C), { memberUids: people, owner: 'member0', admins: people.slice(1, 11) });
    });
    const full = { text: '가'.repeat(1000), re: '1234567890_' + 'x'.repeat(28), pic: pic({ thumb: PRE + 'a'.repeat(15000) }) };
    await assertSucceeds(sendPic(ROOMS.모임, 'member29', undefined, full)); await assertSucceeds(sendPic(ROOMS.그룹, 'member49', undefined, full)); await assertSucceeds(sendPic(ROOMS['1:1'], 'bob', undefined, full));
    const d = db('member0'), r = ROOMS.모임, mid = midOf('member0');
    await assertSucceeds(runTransaction(d, async tx => { if ((await tx.get(chat(d, r, mid))).exists()) return; tx.set(chat(d, r, mid), msg('member0', full)); tx.set(pics(d, r, mid), raw('member0')); }));
  });
});

describe('재 보기: 빠진 사람이 붙여 둔 리스너 (에뮬레이터)', () => {
  // 무엇이 되는지를 재서 적기만 함(운영과 다를 수 있어 통과 · 실패로 보지 않음). 화면은 어느 쪽이든 빠진 것을 알면 바로 리스너를 뗌
  for (const [k, who, drop] of [
    ['모임', 'bob', d => updateDoc(doc(d, 'groups', G), { memberUids: ['alice', 'dave', 'vic'] })],
    ['그룹', 'bob', d => updateDoc(doc(d, 'circles', C), { memberUids: ['alice', 'dave', 'erin'] })]
  ]) test(k, async () => {
    const r = ROOMS[k], got = []; let err = '', first;
    await seed(r, 'alice', 10, { text: '옛 글' });
    const ready = new Promise(ok => { first = ok; });
    const off = onSnapshot(query(collection(db(who), ...r.at, 'chat'), orderBy('at', 'desc'), limit(40)), s => { got.push(s.docs[0]?.data().text); first(); }, e => { err = e.code; first(); });
    await ready;
    await asAdmin(drop); await new Promise(ok => setTimeout(ok, 1500));
    const before = err;
    await assertSucceeds(send(r, 'alice', midOf('alice'), { text: '빠진 뒤의 글' })); await new Promise(ok => setTimeout(ok, 3000)); off();
    console.log(`# 재 보기 ${k}: 빠진 직후 오류=${before || '없음'} · 새 글 뒤 오류=${err || '없음'} · 받은 맨 위 글=${JSON.stringify(got)}`);
  });
});
