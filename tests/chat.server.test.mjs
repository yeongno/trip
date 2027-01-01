// 대화의 통합 테스트: 규칙을 거친 클라이언트가 글을 쓰면 진짜 트리거(functions/chat.js)가 도는지. Firestore · Functions 에뮬레이터 둘 다 있어야 한다.
//   firebase emulators:exec --only firestore,functions --project demo-uritrip "node --test tests/chat.server.test.mjs"
//   CLI 에 로그인해 둔 PC 에서는 XDG_CONFIG_HOME 을 빈 폴더로 두고 돌린다: 아니면 함수가 그 계정의 자격으로 진짜 FCM 을 부른다(가짜 토큰이라 거절되지만).
//   함수 읽기가 느린 PC 는 FUNCTIONS_DISCOVERY_TIMEOUT=60. 에뮬레이터에서 푸시는 늘 실패하고, 실패해도 나머지 일은 끝나야 한다.
//   푸시가 누구에게 어떤 모양으로 가는지는 끝의 두 테스트가 본다: 같은 함수를 이 프로세스에서 부르고 보내기만 가로챈다.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getCountFromServer, getDoc, getDocs, query, serverTimestamp, setDoc, setLogLevel, Timestamp, where, writeBatch } from 'firebase/firestore';

setLogLevel('silent');
if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('에뮬레이터 안에서만 돌린다'); // 운영 데이터베이스에 붙지 않게
const need = createRequire(new URL('../functions/index.js', import.meta.url));
const { initializeApp } = need('firebase-admin/app'), { getFirestore, Timestamp: ATime } = need('firebase-admin/firestore'), { getMessaging } = need('firebase-admin/messaging');
initializeApp({ projectId: 'demo-uritrip' });
const adb = getFirestore();
const chat = await import('../functions/chat.js'), { notifyFriend } = await import('../functions/notifications.js');
const { changeRoom, chatRoom } = await import('../functions/chat-rooms.js');

const DAY = 86400000, PRE = 'data:image/webp;base64,', RUN = Date.now().toString(36); // 돌릴 때마다 다른 이름: 앞 테스트의 늦은 트리거와 섞이지 않게
const u = n => n + RUN, gidOf = n => `trip-${n}-${RUN}`, cidOf = n => `circle-abcdefghijkl-${n}-${RUN}`;
const pairOf = (a, b) => [a, b].sort().join('~');
const [alice, bob, vic, zoe, dan] = ['alice', 'bob', 'vic', 'zoe', 'dan'].map(u);
let env;
const dbs = new Map();
const db = uid => { if (!dbs.has(uid)) dbs.set(uid, env.authenticatedContext(uid).firestore()); return dbs.get(uid); };

/* 클라이언트가 하는 그대로 */
const used = new Map();
const midOf = uid => { const s = Math.max(Math.floor(Date.now() / 1000), (used.get(uid) || 0) + 1); used.set(uid, s); return `${s}_${uid}`; };
const keep = (days = 180) => Timestamp.fromMillis(Date.now() + days * DAY);
const msg = (uid, over) => ({ uid, at: serverTimestamp(), expireAt: keep(), text: 'PRIVATE_글', ...over });
async function send(room, uid, over = {}) {
  const mid = midOf(uid);
  await setDoc(doc(db(uid), room, 'chat', mid), msg(uid, over));
  return mid;
}
async function sendPic(room, uid, data = PRE + 'AAAA') {
  const mid = midOf(uid), b = writeBatch(db(uid));
  b.set(doc(db(uid), room, 'chat', mid), msg(uid, { text: '', pic: { w: 1200, h: 900, thumb: PRE + 'AAAA' } }));
  b.set(doc(db(uid), room, 'chatPics', mid), { uid, at: serverTimestamp(), expireAt: keep(), data });
  await b.commit();
  return mid;
}
const markRead = (uid, key) => setDoc(doc(db(uid), 'users', uid, 'rooms', key), { read: serverTimestamp() }, { merge: true });
const reportOf = (by, room, mid, uid, over = {}) => [doc(db(by), 'reports', `${room}_${mid}_${by}`),
  { by, at: serverTimestamp(), expireAt: keep(365), room, mid, uid, text: 'PRIVATE_글', pic: false, why: '', ...over }];

/* 서버 쪽에서 들여다보기 */
const val = async path => (await adb.doc(path).get()).data();
const count = async path => (await adb.collection(path).count().get()).data().count;
const index = (uid, key) => val(`users/${uid}/rooms/${key}`);
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(what, fn, ms = 40000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(150)) if (await fn()) return;
  assert.fail(what + ': 기다려도 안 됨');
}
const indexed = async (uid, key, path) => { const [i, m] = await Promise.all([index(uid, key), val(path)]); return !!m && !!i?.at?.isEqual(m.at) && i.by === m.uid; };
/** 트리거가 다 돌았을 때까지: 다른 방에 글을 하나 써서 그 색인이 생기면, 앞서 쓴 글의 함수도 불린 뒤다. 조금 더 기다린다 */
async function settle() {
  const mid = await send(`groups/${gidOf('base')}`, alice);
  await until('기준 방의 색인', () => indexed(alice, 'g_' + gidOf('base'), `groups/${gidOf('base')}/chat/${mid}`));
  await wait(1500);
}

const group = (id, memberUids, over = {}) => adb.doc('groups/' + id).set({
  이름: 'PRIVATE_모임', kind: 'trip', modules: ['plan', 'feed'], owner: memberUids[0], admins: [], memberUids, inviteCode: 'invite-code-abcdefghijkl-0123', ...over,
});
const circle = (id, memberUids) => adb.doc('circles/' + id).set({ name: 'PRIVATE_그룹', memo: '', owner: memberUids[0], admins: [], memberUids, banned: [], at: ATime.now() });
const friends = (a, b) => Promise.all([[a, b], [b, a]].map(([x, y]) => adb.doc(`users/${x}/friends/${y}`).set({ name: 'PRIVATE_이름', photo: '', at: ATime.now() })));
const account = uid => adb.doc('users/' + uid).set({ nickname: 'PRIVATE_이름' });
const DEV = 'a1'.repeat(16), tokenOf = uid => `fake-token-${uid}-`.padEnd(60, 'x');
const device = (uid, over = {}) => adb.doc(`users/${uid}/private/notify`).set({ devices: { [DEV]: {
  token: tokenOf(uid), updated: ATime.now(), since: Date.now() - 60000, allow: ['chat'], groups: {}, preview: true, quiet: false, from: '22:00', to: '08:00', zone: 'Asia/Seoul', pause: 0, ...over,
} } });

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-uritrip', firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') } });
  await Promise.all([alice, bob, vic, zoe, dan].map(account));
  await Promise.all([friends(alice, bob), friends(bob, dan)]);
  await group(gidOf('base'), [alice, dan]);
});
after(async () => { await env?.cleanup(); });

describe('초대방', () => {
  const person = (uid, via = 'friend') => ({ uid, via });
  test('방장과 대기자까지 50명. 한 자리를 두고 동시에 초대하면 한 명만 추가', async () => {
    const id = adb.collection('chatRooms').doc().id, c = cidOf('capacity');
    const guests = Array.from({ length: 50 }, (_, i) => u('guest' + i));
    await Promise.all(guests.map(account));
    await circle(c, [alice, ...guests]);
    const request = (action, ids) => changeRoom(adb, alice, { id, name: '산책', action, people: ids.map(uid => person(uid, 'c_' + c)) });
    await assert.rejects(request('create', guests), { code: 'invalid-argument' });
    await request('create', guests.slice(0, 48));
    const last = await Promise.allSettled(guests.slice(48).map(uid => request('invite', [uid])));
    assert.deepEqual(last.map(x => x.reason?.code || x.status).sort(), ['fulfilled', 'resource-exhausted']);
    assert.equal((await index(alice, 'r_' + id)).waiting.length, 49);
    await changeRoom(adb, alice, { action: 'leave', id });
    assert.ok(!await index(guests[0], 'r_' + id));
  });
  test('초대할 수 있는 사람만, 수락 전에는 글을 못 봄. 거절과 나가기, 마지막 멤버 뒤 정리', async () => {
    const id = adb.collection('chatRooms').doc().id, key = 'r_' + id, path = 'chatRooms/' + id;
    const g = gidOf('private'), c = cidOf('private');
    await group(g, [alice, dan, vic], { viewers: [vic] }); await circle(c, [alice, zoe]);
    const change = (uid, action, people) => changeRoom(adb, uid, { action, id, name: '산책 준비', people });
    const create = (...ps) => change(alice, 'create', ps);
    for (const p of [person(alice), person(dan), person(bob, 'g_' + g), person(vic, 'c_' + c), person(bob, 'g_bad/id')])
      await assert.rejects(create(p));
    await assert.rejects(create(person(bob), person(bob)));
    await assert.rejects(change(vic, 'create', [person(dan, 'g_' + g)]));
    await assert.rejects(change(null, 'create', [person(bob)]));
    assert.ok(!await val(path));
    const people = [person(bob), person(dan, 'g_' + g), person(zoe, 'c_' + c)];
    assert.deepEqual(await create(...people), [bob, dan, zoe]);
    assert.deepEqual(await create(...people), []);
    assert.deepEqual(Object.keys(await index(bob, key)).sort(), ['born', 'invite', 'name']);
    const mid = await sendPic(path, alice);
    await assertFails(getDoc(doc(db(bob), path, 'chat', mid)));
    await assert.rejects(change(vic, 'accept'));
    await change(bob, 'accept'); await change(dan, 'decline');
    assert.ok(!await index(dan, key));
    await assert.rejects(change(bob, 'invite', [person(dan)]));
    await assertSucceeds(getDoc(doc(db(bob), path, 'chatPics', mid)));
    const msgId = await send(path, bob);
    await until('참여자만 색인', () => indexed(alice, key, path + '/chat/' + msgId));
    assert.equal((await index(zoe, key)).by, undefined);
    await circle(c, [alice]);
    await assert.rejects(change(zoe, 'accept'));
    await change(alice, 'leave');
    assert.ok(!await index(zoe, key) && !await index(alice, key));
    assert.deepEqual((await index(bob, key)).members, [bob]);
    await assertFails(getDoc(doc(db(alice), path, 'chat', mid)));
    await change(bob, 'leave');
    await until('빈 방 지우기', async () => !await count(path + '/chat') && !await count(path + '/chatPics'));
    await assert.rejects(create(...people));
  });
  test('차단과 탈퇴, 기존 방 추가 초대', async () => {
    const id = adb.collection('chatRooms').doc().id, key = 'r_' + id, path = 'chatRooms/' + id;
    const [x, y, z] = ['one','two','three'].map(u);
    await Promise.all([x, y, z].map(account)); await friends(x, y); await friends(x, z);
    const change = (uid, action, to) => changeRoom(adb, uid, { action, id, name: '다음 산책', people: to && [person(to)] });
    await change(x, 'create', y); await change(y, 'accept');
    const cut = adb.doc(`users/${z}/blocks/${x}`);
    await cut.set({ at: new Date() }); await change(x, 'invite', z);
    assert.ok(!await index(z, key));
    await cut.delete(); await change(x, 'invite', z);
    assert.equal((await index(z, key)).invite, x);
    await cut.set({ at: new Date() }); await assert.rejects(change(z, 'accept'));
    const mid = await sendPic(path, x);
    await adb.doc('users/' + x).delete();
    await until('탈퇴 때 쓴 글과 사진을 지우고 방장 넘기기', async () =>
      !await index(x, key) && !await index(z, key) && !await val(path + '/chatPics/' + mid) && !await val(path + '/chat/' + mid));
    assert.deepEqual((await val(path)).memberUids, [y]);
    await change(y, 'leave');
  });
});

describe('방 색인', () => {
  test('푸시를 보내다 실패해도 트리거는 끝나고 다음 글까지 색인이 이어짐', async () => {
    // 기기 설정이 있는 사람: 에뮬레이터에는 자격이 없어서 보내기가 늘 실패한다. 한 번에 2초쯤 걸려서 다른 테스트에는 기기를 두지 않는다
    const g = gidOf('push-fail'), room = 'groups/' + g, key = 'g_' + g;
    await group(g, [alice, bob]); await device(alice);
    for (let i = 0; i < 2; i++) {
      const mid = await send(room, bob);
      for (const x of [alice, bob]) await until('색인', () => indexed(x, key, `${room}/chat/${mid}`));
    }
    await settle();
    assert.ok((await val(`users/${alice}/private/notify`)).devices[DEV]); // 자격 실패로 기기를 지우지 않음
    await adb.doc(`users/${alice}/private/notify`).delete();
  });

  test('모임: 멤버 모두(쓴 사람과 보기 전용까지)에게 생기고 멤버가 아니면 안 생김', async () => {
    const g = gidOf('fan'), room = 'groups/' + g, key = 'g_' + g;
    await group(g, [alice, bob, vic], { viewers: [vic] });
    await assertFails(send(room, zoe)); await assertFails(send(room, vic));
    const one = await send(room, bob);
    for (const x of [alice, bob, vic]) await until('색인 ' + x, () => indexed(x, key, `${room}/chat/${one}`));
    assert.deepEqual(Object.keys(await index(alice, key)).sort(), ['at', 'by']);
    // 읽음 표시는 서버가 건드리지 않고, 읽은 뒤의 글은 at > read
    await markRead(alice, key);
    const read = (await index(alice, key)).read;
    assert.ok(read > (await index(alice, key)).at);
    const two = await send(room, bob, { re: one });
    for (const x of [alice, bob, vic]) await until('다음 글의 색인', () => indexed(x, key, `${room}/chat/${two}`));
    const i = await index(alice, key);
    assert.ok(i.read.isEqual(read) && i.at > i.read && i.by === bob);
    // 화면이 읽는 길 그대로: 내 색인 목록과 안 읽은 수
    const mine = (await getDocs(collection(db(alice), 'users', alice, 'rooms'))).docs.find(d => d.id === key).data();
    assert.equal((await getCountFromServer(query(collection(db(alice), room, 'chat'), where('at', '>', mine.read)))).data().count, 1);
    await assertFails(getDoc(doc(db(bob), 'users', alice, 'rooms', key)));
    await settle();
    assert.equal(await index(zoe, key), undefined);
  });

  test('모임: 두 사람이 한꺼번에 몰아 보내도 모두의 색인이 가장 새 글', async () => {
    const g = gidOf('burst'), room = 'groups/' + g, key = 'g_' + g;
    await group(g, [alice, bob, vic]);
    const mids = await Promise.all(Array.from({ length: 16 }, (_, i) => send(room, i % 2 ? alice : bob)));
    const newest = (await adb.collection(room + '/chat').orderBy('at', 'desc').limit(1).get()).docs[0];
    assert.equal(await count(room + '/chat'), mids.length);
    for (const x of [alice, bob, vic]) await until('가장 새 글', async () => (await index(x, key))?.at?.isEqual(newest.data().at));
    await settle();
    for (const x of [alice, bob, vic]) assert.ok((await index(x, key)).at.isEqual(newest.data().at));
  });

  test('더 옛 글의 이벤트가 늦게 와도, 같은 이벤트가 또 와도 색인은 그대로', async () => {
    const g = gidOf('late'), room = 'groups/' + g, pair = pairOf(alice, dan), dm = 'dms/' + pair;
    await group(g, [alice, bob]); await friends(alice, dan);
    for (const [path, fn, params, who, key] of [[room, chat.chatFanGroup, { gid: g }, bob, 'g_' + g], [dm, chat.chatFanDm, { pair }, dan, 'd_' + dan]]) {
      const one = await send(path, alice), two = await send(path, who);
      await until('색인', () => indexed(alice, key, `${path}/chat/${two}`));
      const seen = async () => { const s = await adb.doc(`users/${alice}/rooms/${key}`).get(); return [s.data(), s.updateTime.toMillis()]; }, was = await seen();
      const again = async mid => fn.run({ id: 'again-' + mid, time: new Date().toISOString(), params: { ...params, mid }, data: await adb.doc(`${path}/chat/${mid}`).get() });
      await again(one); await again(two); await again(one);
      await settle();
      assert.deepEqual(await seen(), was);
      // 새 글이 지워진 뒤에 옛 이벤트가 와도 (그때는 방에 더 새 글이 없다)
      await deleteDoc(doc(db(who), path, 'chat', two));
      await again(one);
      assert.deepEqual(await seen(), was);
    }
  });

  test('50명 방에 40개가 한꺼번에: 모두가 가장 새 글을 받고, 그사이 누른 읽음 표시도 남음', async () => {
    const g = gidOf('crowd'), room = 'groups/' + g, key = 'g_' + g, people = Array.from({ length: 50 }, (_, i) => u('p' + i + 'x'));
    let last;
    // 모임 문서를 만들지 않아서 진짜 트리거는 아무것도 하지 않는다: 같은 함수를 여기서 한꺼번에 부른다
    const run = async i => {
      await wait(i * 25);
      const d = { uid: people[i], at: ATime.now(), text: 'PRIVATE_글', expireAt: ATime.fromMillis(Date.now() + 180 * DAY) };
      if (!last || last < d.at) last = d.at;
      await adb.doc(`${room}/chat/${1800000000 + i}_${people[i]}`).set(d);
      if (i % 8 === 0) await markRead(people[49], key);
      await chat.indexMembers(adb, room, people, key, d);
    };
    const t = Date.now();
    await Promise.all(Array.from({ length: 40 }, (_, i) => run(i)));
    console.log(`# 50명 · 40개: ${Date.now() - t}ms`);
    for (const x of people) assert.ok((await index(x, key)).at.isEqual(last), x);
    assert.ok((await index(people[49], key)).read);
  });

  test('그룹: 멤버 모두에게', async () => {
    const c = cidOf('fan'), room = 'circles/' + c, key = 'c_' + c;
    await circle(c, [alice, bob]);
    await assertFails(send(room, zoe));
    const mid = await sendPic(room, bob);
    for (const x of [alice, bob]) await until('색인', () => indexed(x, key, `${room}/chat/${mid}`));
    assert.equal(await index(zoe, key), undefined);
  });

  test('1:1: 두 사람의 색인은 서로 상대의 uid, 열쇠는 규칙이 받는 모양. 친구가 아니면 못 보냄', async () => {
    const room = 'dms/' + pairOf(alice, bob);
    const mid = await send(room, alice);
    await until('내 색인', () => indexed(alice, 'd_' + bob, `${room}/chat/${mid}`));
    await until('상대 색인', () => indexed(bob, 'd_' + alice, `${room}/chat/${mid}`));
    await markRead(bob, 'd_' + alice);
    assert.ok((await index(bob, 'd_' + alice)).read);
    await assertFails(send('dms/' + pairOf(alice, zoe), alice));
  });

  test('한 사람뿐인 방은 색인도 없음, 계정이 없는 상대와의 1:1 도', async () => {
    const g = gidOf('solo'), c = cidOf('solo'), ghost = u('ghost'), pair = pairOf(alice, ghost);
    await group(g, [alice]); await circle(c, [alice]); await friends(alice, ghost);
    await send('groups/' + g, alice); await send('circles/' + c, alice); await send('dms/' + pair, alice);
    await settle();
    for (const key of ['g_' + g, 'c_' + c, 'd_' + ghost]) assert.equal(await index(alice, key), undefined, key);
    assert.equal(await index(ghost, 'd_' + alice), undefined);
  });
});

describe('지우기', () => {
  test('모임을 지우면 글과 사진이 모두 사라지고, 다른 모임은 그대로, 같은 id 로 다시 생긴 모임의 글도 그대로', async () => {
    const g = gidOf('gone'), room = 'groups/' + g, other = gidOf('stay');
    const w = adb.bulkWriter(); // 한 쪽(300)보다 많이. 사진 쪽에는 만들어질 때의 트리거가 없어서 색인 함수가 밀리지 않는다
    for (let i = 0; i < 320; i++) w.set(adb.doc(`${room}/chatPics/${1700000000 + i}_${bob}`), { uid: bob, at: new ATime(1700000000 + i, 0), data: PRE + 'AAAA', expireAt: new ATime(1900000000, 0) });
    await w.close();
    await group(g, [alice, bob]); await group(other, [alice, bob]);
    await sendPic(room, bob, PRE + 'A'.repeat(650000)); await sendPic(room, alice);
    const kept = await sendPic('groups/' + other, bob);
    assert.deepEqual([await count(room + '/chat'), await count(room + '/chatPics')], [2, 322]);
    await assertSucceeds(deleteDoc(doc(db(alice), 'groups', g)));
    await group(g, [alice, bob]);
    const fresh = await sendPic(room, bob);
    await until('옛 글', async () => await count(room + '/chat') === 1 && await count(room + '/chatPics') === 1);
    await settle();
    assert.ok(await val(`${room}/chat/${fresh}`) && await val(`${room}/chatPics/${fresh}`));
    assert.ok(await val(`groups/${other}/chat/${kept}`) && await val(`groups/${other}/chatPics/${kept}`));
  });

  test('그룹이 껍데기가 되면 글과 사진이 사라짐, 이름만 바꾸면 그대로', async () => {
    const c = cidOf('gone'), room = 'circles/' + c;
    await circle(c, [alice, bob]);
    await send(room, bob); await sendPic(room, alice);
    await setDoc(doc(db(alice), 'circles', c), { name: '새 이름' }, { merge: true });
    await settle();
    assert.deepEqual([await count(room + '/chat'), await count(room + '/chatPics')], [2, 1]);
    const { at } = (await getDoc(doc(db(alice), 'circles', c))).data();
    await assertSucceeds(setDoc(doc(db(alice), 'circles', c), { gone: true, memberUids: [], at }));
    await until('글과 사진', async () => !await count(room + '/chat') && !await count(room + '/chatPics'));
  });

  test('계정 문서를 지우면 1:1 방 전부와 양쪽 색인, 모임 · 그룹에 쓴 글과 사진, 내 색인이 사라지고 남의 것과 신고는 남음', async () => {
    const me = u('leaver'), g = gidOf('left'), c = cidOf('left'), dm = 'dms/' + pairOf(me, alice), only = 'dms/' + pairOf(me, dan);
    await account(me); await friends(me, alice); await friends(me, dan);
    await group(g, [alice, me]); await circle(c, [alice, me]);
    const [, , pic] = [await send(dm, me), await sendPic(dm, alice), await sendPic('groups/' + g, me)];
    await send(only, dan); // 상대만 쓴 방은 내 색인으로 찾는다
    await send('circles/' + c, me);
    const theirs = [`groups/${g}/chat/${await send('groups/' + g, alice)}`, `circles/${c}/chat/${await send('circles/' + c, alice)}`];
    const [ref, data] = reportOf(alice, 'g_' + g, pic, me, { text: '', pic: true });
    await assertSucceeds(setDoc(ref, data));
    await until('사본', () => val(`${ref.path}/chatPics/${pic}`));
    for (const [x, key] of [[me, 'd_' + alice], [alice, 'd_' + me], [me, 'd_' + dan], [dan, 'd_' + me], [me, 'g_' + g], [me, 'c_' + c]]) await until('색인 ' + key, () => index(x, key));
    await settle();
    await assertFails(deleteDoc(doc(db(me), 'users', me, 'rooms', 'd_' + dan))); // 앱은 1:1 색인을 못 지움: 상대만 쓴 방을 찾는 길
    await assertSucceeds(deleteDoc(doc(db(me), 'users', me)));
    await until('내 색인', async () => !await count(`users/${me}/rooms`));
    for (const p of [dm, only]) assert.deepEqual([await count(p + '/chat'), await count(p + '/chatPics')], [0, 0]);
    assert.equal(await index(alice, 'd_' + me), undefined); assert.equal(await index(dan, 'd_' + me), undefined);
    for (const name of ['chat', 'chatPics']) assert.equal((await adb.collectionGroup(name).where('uid', '==', me).count().get()).data().count, 0);
    for (const p of theirs) assert.ok(await val(p), p);
    assert.ok(await index(alice, 'g_' + g));
    assert.ok(await val(ref.path) && await val(`${ref.path}/chatPics/${pic}`));
  });
});

describe('신고', () => {
  test('세 방의 사진 글: 원본이 신고 아래로 uid 없이 복사되고, 글이 지워져도 남고, 앱은 아무도 못 읽음', async () => {
    const g = gidOf('rep'), c = cidOf('rep'), pair = pairOf(alice, bob), big = PRE + 'B'.repeat(650000);
    await group(g, [alice, bob]); await circle(c, [alice, bob]); await adb.doc('ops/chat').set({ uids: [alice] });
    for (const [room, key] of [['groups/' + g, 'g_' + g], ['circles/' + c, 'c_' + c], ['dms/' + pair, 'd_' + pair]]) {
      const mid = await sendPic(room, bob, big), [ref, data] = reportOf(alice, key, mid, bob, { text: '', pic: true, why: 'PRIVATE_까닭' });
      await assertSucceeds(setDoc(ref, data));
      const copy = `${ref.path}/chatPics/${mid}`;
      await until('사본 ' + key, () => val(copy));
      const [x, r] = await Promise.all([val(copy), val(ref.path)]);
      assert.deepEqual(Object.keys(x).sort(), ['at', 'data', 'expireAt', 'thumb']);
      assert.ok(x.data === big && x.thumb === PRE + 'AAAA' && x.expireAt.isEqual(r.expireAt));
      const b = writeBatch(db(bob));
      b.delete(doc(db(bob), room, 'chat', mid)); b.delete(doc(db(bob), room, 'chatPics', mid));
      await b.commit();
      for (const who of [alice, bob]) await assertFails(getDoc(doc(db(who), copy)));
      assert.ok(await val(copy));
    }
  });
  test('원본만 지워진 사진 글의 신고: 글의 작은 그림이 남고, 글까지 지워져도 그대로', async () => {
    const g = gidOf('rep3'), room = 'groups/' + g, key = 'g_' + g;
    await group(g, [alice, bob]);
    const mid = await sendPic(room, bob), [ref, data] = reportOf(alice, key, mid, bob, { text: '', pic: true }), copy = `${ref.path}/chatPics/${mid}`;
    await assertSucceeds(deleteDoc(doc(db(bob), room, 'chatPics', mid)));
    await assertSucceeds(setDoc(ref, data));
    await until('사본', () => val(copy));
    const [x, r] = await Promise.all([val(copy), val(ref.path)]);
    assert.deepEqual(Object.keys(x).sort(), ['at', 'expireAt', 'thumb']);
    assert.ok(x.thumb === PRE + 'AAAA' && x.expireAt.isEqual(r.expireAt));
    await assertSucceeds(deleteDoc(doc(db(bob), room, 'chat', mid)));
    assert.ok(await val(copy));
  });
  test('글자 글의 신고에는 사본이 없음', async () => {
    const g = gidOf('rep2'), key = 'g_' + g;
    await group(g, [alice, bob]);
    const mid = await send('groups/' + g, bob), [ref, data] = reportOf(alice, key, mid, bob);
    await assertSucceeds(setDoc(ref, data));
    await settle();
    assert.ok(await val(ref.path));
    assert.equal(await count(ref.path + '/chatPics'), 0);
  });
});

describe('푸시의 모양 (보내기만 가로챔)', () => {
  const out = [];
  before(() => { getMessaging().send = async m => { out.push(m); return 'ok'; }; });
  /** 이미 써진 글의 함수를 이 프로세스에서 한 번 더 부른다: 색인은 같은 값이라 그대로고 푸시만 본다 */
  async function push(fn, params, path) {
    out.length = 0;
    await fn.run({ id: 'event-' + path, time: new Date().toISOString(), params, data: await adb.doc(path).get() });
    return out.map(m => ({ to: m.token, ...m.data }));
  }
  const keyOf = room => createHash('sha256').update(`${room}|${DEV}`).digest('hex').slice(0, 24);
  test('초대는 대상자에게 한 번만, 메시지는 수락한 사람에게만 전달하고 방 이름과 내용은 숨김', async () => {
    const id = adb.collection('chatRooms').doc().id, key = 'r_' + id, room = 'chatRooms/' + id;
    const [host, guest, pending] = ['inviter', 'joined', 'pending'].map(u);
    await Promise.all([host, guest, pending].map(account));
    for (const uid of [guest, pending]) {
      await friends(host, uid); await device(uid, { allow: ['invite', 'chat'] });
    }
    const make = () => chatRoom.run({ auth: { uid: host }, data: { action: 'create', id, name: 'PRIVATE_방',
      people: [guest, pending].map(uid => ({ uid, via: 'friend' })) } });
    out.length = 0;
    await make(); await make();
    assert.deepEqual(out.map(m => m.token).sort(), [guest, pending].map(tokenOf).sort());
    for (const m of out) assert.deepEqual(m.data, { type: 'trip', device: DEV, key: keyOf(key), title: '새 초대가 있어요', kind: 'invite' });
    await changeRoom(adb, guest, { action: 'accept', id });
    const mid = await send(room, host);
    const got = await push(chat.chatFanRoom, { id, mid }, `${room}/chat/${mid}`);
    assert.deepEqual(got, [{ to: tokenOf(guest), type: 'trip', device: DEV, key: keyOf(key), title: '새 메시지가 있어요', kind: 'chat' }]);
  });

  test('쓴 사람을 뺀 멤버에게, 같은 방은 같은 key, 글 · 이름 · 방 id 는 없음. 끈 방과 모임별 수준을 따름', async () => {
    const g = gidOf('push'), room = 'groups/' + g, key = 'g_' + g;
    await group(g, [alice, bob, dan]);
    for (const x of [alice, bob, dan]) await device(x);
    const fire = async mid => push(chat.chatFanGroup, { gid: g, mid }, `${room}/chat/${mid}`);
    const one = await fire(await send(room, bob)), two = await fire(await send(room, bob));
    assert.deepEqual(one.map(x => x.to).sort(), [alice, dan].map(tokenOf).sort());
    assert.deepEqual(one[0], { to: one[0].to, type: 'trip', device: DEV, key: keyOf(key), title: '새 메시지가 있어요', kind: 'chat', art: 'trip' });
    assert.equal(two[0].key, one[0].key);
    assert.ok(!/PRIVATE_/.test(JSON.stringify(one)) && !JSON.stringify(one.map(({ to, ...d }) => d)).includes(g));
    const who = async () => (await fire(await send(room, bob))).map(x => x.to);
    await device(alice, { mute: { [key]: true } }); assert.deepEqual(await who(), [tokenOf(dan)]);
    await device(alice, { mute: { ['c_' + g]: true, [key]: false } }); assert.equal((await who()).length, 2);
    await device(alice, { groups: { [g]: [] } }); assert.deepEqual(await who(), [tokenOf(dan)]);
    await device(alice, { groups: { [g]: ['chat'] }, allow: [] }); assert.equal((await who()).length, 2);
    await device(alice, { allow: ['feed', 'invite'] }); assert.deepEqual(await who(), [tokenOf(dan)]); // 대화를 모르는 예전 앱
    await device(alice, { preview: false });
    const hidden = (await fire(await send(room, bob))).find(x => x.to === tokenOf(alice));
    assert.deepEqual(Object.keys(hidden).sort(), ['device', 'key', 'title', 'to', 'type']); assert.equal(hidden.title, '새 알림이 있어요');
  });

  test('1:1 은 받는 사람 쪽 열쇠(d_보낸 사람), 신고는 운영자에게', async () => {
    const pair = pairOf(alice, bob), mid = await send('dms/' + pair, alice), fire = () => push(chat.chatFanDm, { pair, mid }, `dms/${pair}/chat/${mid}`);
    await device(bob);
    assert.deepEqual(await fire(), [{ to: tokenOf(bob), type: 'trip', device: DEV, key: keyOf('d_' + alice), title: '새 메시지가 있어요', kind: 'chat' }]);
    await device(bob, { mute: { ['d_' + alice]: true } });
    assert.deepEqual(await fire(), []);
    await adb.doc('ops/chat').set({ uids: [dan] }); await device(dan, { allow: [] });
    const [ref, data] = reportOf(bob, 'd_' + pair, mid, alice);
    await setDoc(ref, data);
    const got = await push(chat.chatReport, { rid: ref.id }, ref.path);
    assert.deepEqual(got.map(x => [x.to, x.kind, x.title]), [[tokenOf(dan), 'report', '확인할 신고가 있어요']]);
    // 신고마다 다른 알림: 둘이 겹쳐 하나만 남지 않음
    const mid2 = await send('dms/' + pair, alice), [ref2, data2] = reportOf(bob, 'd_' + pair, mid2, alice);
    await setDoc(ref2, data2);
    const more = await push(chat.chatReport, { rid: ref2.id }, ref2.path);
    assert.ok(more[0].key && more[0].key !== got[0].key);
  });
  test('차단한 사람의 글과 친구 요청은 푸시하지 않음 (다른 사람에게는 그대로)', async () => {
    const g = gidOf('cut'), c = cidOf('cut'), pair = pairOf(alice, bob);
    await group(g, [alice, bob, dan]); await circle(c, [alice, bob, dan]);
    for (const x of [alice, bob, dan]) await device(x, { allow: ['chat', 'friend'] });
    await adb.doc(`users/${alice}/blocks/${bob}`).set({ at: new Date() });
    const inG = await send('groups/' + g, bob), inC = await send('circles/' + c, bob), dm = await send('dms/' + pair, bob);
    const ask = `users/${alice}/requests/${bob}`; await adb.doc(ask).set({ name: 'x', photo: '', at: new Date() });
    const all = async () => [
      await push(chat.chatFanGroup, { gid: g, mid: inG }, `groups/${g}/chat/${inG}`), await push(chat.chatFanCircle, { cid: c, mid: inC }, `circles/${c}/chat/${inC}`),
      await push(chat.chatFanDm, { pair, mid: dm }, `dms/${pair}/chat/${dm}`), await push(notifyFriend, { uid: alice, from: bob }, ask),
    ].map(l => l.map(x => x.to).sort());
    assert.deepEqual(await all(), [[tokenOf(dan)], [tokenOf(dan)], [], []]);
    await adb.doc(`users/${alice}/blocks/${bob}`).delete();
    const both = [alice, dan].map(tokenOf).sort();
    assert.deepEqual(await all(), [both, both, [tokenOf(alice)], [tokenOf(alice)]]);
  });
});
