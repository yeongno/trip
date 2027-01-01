// 대화 서버(functions/chat.js)의 단위 테스트. 에뮬레이터 없이: 순수 함수와, 쓰는 만큼만 흉내 낸 작은 Firestore 로 본다.
//   node --test tests/chat.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { audience, before, boundOf, closed, midOk, newer, operators, pairId, pairOf, roomKey, roomOf, roomPath } from '../functions/chat-policy.js';
import * as chat from '../functions/chat.js';
import { dispatch } from '../functions/notifications.js';
const need = createRequire(new URL('../functions/chat.js', import.meta.url));
const { Timestamp, getFirestore } = need('firebase-admin/firestore'), { initializeApp } = need('firebase-admin/app'), { getMessaging } = need('firebase-admin/messaging');
const T = s => new Timestamp(1_800_000_000 + s, 0);

/* 흉내 Firestore: 문서는 경로 → { d, made }. fail(경로) 가 참이면 그 문서 지우기가 실패한다 */
function fake(docs) {
  const all = new Map(Object.entries(docs).map(([p, d]) => [p, { d, made: d.at ?? T(0) }])), log = { reads: 0, sets: 0, dels: 0, maxPage: 0 };
  const db = { all, log, clock: T(1000), fail: () => false, onWrite: () => {} };
  const snap = path => {
    const x = all.get(path);
    log.reads++;
    return { exists: !!x, id: path.split('/').at(-1), ref: db.doc(path), createTime: x?.made, updateTime: x?.ver ?? 0, readTime: db.clock, data: () => x && { ...x.d } };
  };
  const query = (match, conds = [], n = Infinity, from = '') => ({
    where: (f, op, v) => query(match, [...conds, d => op === '==' ? d[f] === v : op === '>' ? d[f] > v : d[f] < v], n, from),
    select: () => query(match, conds, n, from), limit: k => query(match, conds, k, from), startAfter: s => query(match, conds, n, s.ref.path),
    async get() {
      const hit = [...all.keys()].sort().filter(p => p > from && match(p.split('/')) && conds.every(c => c(all.get(p).d))).slice(0, n);
      log.maxPage = Math.max(log.maxPage, hit.length);
      return { empty: !hit.length, size: hit.length, docs: hit.map(snap) };
    },
  });
  const set = (path, d, o) => { log.sets++; const x = all.get(path); all.set(path, { d: { ...(o?.merge ? x?.d : {}), ...d }, made: x?.made ?? db.clock, ver: (x?.ver ?? 0) + 1 }); };
  db.doc = path => ({ path, get: async () => snap(path), set: async (d, o) => set(path, d, o),
    // 읽은 때 그대로일 때만 쓰기. onWrite 는 읽기와 쓰기 사이에 남이 끼어드는 자리
    async update(d, { lastUpdateTime }) { db.onWrite(path); const x = all.get(path); if (!x || (x.ver ?? 0) !== lastUpdateTime) throw Object.assign(Error('x'), { code: 9 }); set(path, d, { merge: true }); },
    async create(d) { db.onWrite(path); if (all.has(path)) throw Object.assign(Error('x'), { code: 6 }); set(path, d); } });
  db.getAll = async (...a) => a.filter(x => x.path).map(x => snap(x.path));
  db.collection = col => query(p => p.length === col.split('/').length + 1 && p.slice(0, -1).join('/') === col);
  db.collectionGroup = id => query(p => p.at(-2) === id);
  db.runTransaction = async fn => {
    const w = [];
    const r = await fn({ getAll: async (...a) => a.filter(x => x.path).map(x => snap(x.path)), set: (...a) => w.push(a) });
    w.forEach(([ref, d, o]) => set(ref.path, d, o));
    return r;
  };
  db.bulkWriter = () => ({ delete: async ref => { if (db.fail(ref.path)) throw Object.assign(Error('x'), { code: 10 }); log.dels++; all.delete(ref.path); }, close: async () => {} });
  return db;
}
const keys = db => [...db.all.keys()].sort();

test('방의 이름: 1:1 은 두 uid 를 글자순으로, 열쇠는 상대의 uid', () => {
  assert.equal(pairId('b', 'a'), 'a~b');
  assert.deepEqual(pairOf('A1~b2'), ['A1', 'b2']);
  for (const bad of ['b~a', 'a~a', 'a', '~b', 'a~', 'a~b~c', 'a/x~b', '', null, undefined, 7]) assert.equal(pairOf(bad), null);
  assert.deepEqual([roomKey.group('g'), roomKey.circle('c'), roomKey.dm('u')], ['g_g', 'c_c', 'd_u']);
  assert.equal(roomPath('g_trip-1'), 'groups/trip-1');
  assert.equal(roomPath('c_x_y'), 'circles/x_y');
  assert.equal(roomPath('d_a~b'), 'dms/a~b');
  assert.equal(roomPath(roomKey.room('walk')), 'chatRooms/walk');
  for (const bad of ['d_a', 'd_b~a', 'g_', 'g_a/rows', 'x_a', 'g', '', null, {}]) assert.equal(roomPath(bad), null);
  assert.ok(midOk('1800000000_' + 'u'.repeat(28)));
  assert.ok(!midOk('a/b') && !midOk('') && !midOk(null));
});
test('찾은 문서가 어느 방의 것인지: 신고 아래의 사본은 방이 아님', () => {
  assert.deepEqual(roomOf('groups/g/chat/m'), { kind: 'group', id: 'g' });
  assert.deepEqual(roomOf('circles/c/chatPics/m'), { kind: 'circle', id: 'c' });
  assert.deepEqual(roomOf('dms/a~b/chat/m'), { kind: 'dm', id: 'a~b' });
  assert.deepEqual(roomOf('chatRooms/walk/chatPics/m'), { kind: 'room', id: 'walk' });
  for (const p of ['reports/r/chatPics/m', 'dms/b~a/chat/m', 'groups/g/rows/m', 'users/u/x/y/chat/m']) assert.equal(roomOf(p), null);
});
test('색인은 멤버 모두, 알림은 쓴 사람을 빼고. 혼자인 방 · 지워진 그룹 · 없는 방은 아무것도 안 함', () => {
  assert.deepEqual(audience({ memberUids: ['a', 'b', 'b', 'c/d', 3] }, 'a'), { index: ['a', 'b'], push: ['b'] });
  assert.deepEqual(audience({ memberUids: ['b'] }, 'a'), { index: ['b'], push: ['b'] }); // 쓰고 바로 나감
  assert.equal(audience({ memberUids: ['a'] }, 'a'), null);
  assert.equal(audience({ gone: true, memberUids: ['a', 'b'] }, 'a'), null);
  for (const x of [undefined, null, {}, { memberUids: 'ab' }]) assert.equal(audience(x, 'a'), null);
  assert.equal(audience({ memberUids: ['a', 'b'] }, undefined), null);
});
test('다시 생긴 것과 가르기, 껍데기, 운영자', () => {
  assert.equal(boundOf({ exists: false, readTime: T(5) }).seconds, T(5).seconds);
  assert.equal(boundOf({ exists: true, readTime: T(5), createTime: T(3) }).seconds, T(3).seconds);
  assert.ok(before({ at: T(2) }, T(3)) && !before({ at: T(3) }, T(3)) && before({}, T(3)) && !before({ read: T(4) }, T(3)));
  assert.ok(newer(undefined, T(1)) && newer({ read: T(9) }, T(1)) && newer({ at: T(0) }, T(1)) && !newer({ at: T(1) }, T(1)) && !newer({ at: T(2) }, T(1)));
  assert.ok(closed({ memberUids: [] }, { gone: true }) && !closed({ gone: true }, { gone: true }) && !closed({}, {}) && !closed(undefined, undefined));
  assert.deepEqual(operators(undefined), []); assert.deepEqual(operators({}), []); assert.deepEqual(operators({ uids: 'a' }), []);
  assert.deepEqual(operators({ uids: ['a', '', null, 'b/c'] }), ['a']);
});
const members = (db, d, pause = async () => {}) => chat.indexMembers(db, 'groups/g', ['a', 'b'], 'g_g', d, pause);
test('색인: 다시 와도 쓰지 않고, 순서가 바뀌어 와도 새 글이 남고, 읽은 때는 그대로', async () => {
  const db = fake({ 'users/b/rooms/g_g': { read: T(1) } });
  await members(db, { at: T(20), uid: 'b' });
  await members(db, { at: T(10), uid: 'a' });
  await members(db, { at: T(20), uid: 'b' });
  assert.equal(db.log.sets, 2);
  assert.deepEqual(db.all.get('users/b/rooms/g_g').d, { read: T(1), at: T(20), by: 'b' });
  assert.deepEqual(db.all.get('users/a/rooms/g_g').d, { at: T(20), by: 'b' });
});
test('색인: 방에 더 새 글이 있으면 읽기 한 번으로 끝남', async () => {
  const db = fake({ 'groups/g/chat/2': { uid: 'a', at: T(20) } });
  await members(db, { at: T(10), uid: 'b' });
  assert.deepEqual([db.log.reads, db.log.sets], [1, 0]);
  await members(db, { at: T(20), uid: 'a' }); // 가장 새 글 자신은 씀
  assert.equal(db.log.sets, 2);
});
test('색인: 읽고 쓰는 사이에 읽음 표시나 새 색인이 끼어들면 그 사람만 다시, 끝내 안 되면 나머지는 받고 던짐', async () => {
  const db = fake({ 'users/a/rooms/g_g': { read: T(1), at: T(2), by: 'b' } });
  let n = 0;
  db.onWrite = p => { if (n++ < 2) db.doc(p).set({ read: T(5) }, { merge: true }); };
  await members(db, { at: T(20), uid: 'b' });
  for (const u of ['a', 'b']) assert.deepEqual(db.all.get(`users/${u}/rooms/g_g`).d, { read: T(5), at: T(20), by: 'b' });
  let rounds = 0;
  db.onWrite = p => { if (p.startsWith('users/a')) throw Error('x'); };
  await assert.rejects(members(db, { at: T(30), uid: 'a' }, async () => { rounds++; }), e => e.code === 'index-left-1');
  assert.equal(rounds, 6);
  assert.equal(db.all.get('users/b/rooms/g_g').d.at.seconds, T(30).seconds);
});
test('1:1 색인: 한쪽 계정이 없으면 쓰지 않음', async () => {
  const db = fake({ 'users/a': {} }), two = [{ uid: 'a', key: 'd_b' }, { uid: 'b', key: 'd_a' }];
  assert.equal(await chat.indexPair(db, two, { at: T(1), uid: 'a' }, ['a', 'b']), false);
  assert.deepEqual(keys(db), ['users/a']);
  db.all.set('users/b', { d: {}, made: T(0) });
  assert.equal(await chat.indexPair(db, two, { at: T(1), uid: 'a' }, ['a', 'b']), true);
  assert.ok(db.all.has('users/a/rooms/d_b') && db.all.has('users/b/rooms/d_a'));
});
test('지워진 모임: 큰 방도 끝까지, 다른 방과 다른 문서는 그대로, 다시 돌아도 안전', async () => {
  const docs = { 'groups/h/chat/m': { uid: 'a', at: T(1) }, 'groups/g/rows/r': { at: T(1) } };
  for (let i = 0; i < 750; i++) docs[`groups/g/chat/${1000 + i}`] = { uid: 'a', at: T(i % 60) };
  docs['groups/g/chatPics/1000'] = { uid: 'a', at: T(0), data: 'x' };
  const db = fake(docs);
  assert.equal(await chat.wipeGroup(db, 'g'), 751);
  assert.deepEqual(keys(db), ['groups/g/rows/r', 'groups/h/chat/m']);
  assert.equal(db.log.maxPage, 300);
  assert.equal(await chat.wipeGroup(db, 'g'), 0);
});
test('같은 id 로 다시 생긴 모임의 글은 지우지 않음', async () => {
  const db = fake({ 'groups/g/chat/old': { at: T(1) }, 'groups/g/chat/new': { at: T(60) } });
  db.all.set('groups/g', { d: {}, made: T(50) });
  await chat.wipeGroup(db, 'g');
  assert.deepEqual(keys(db), ['groups/g', 'groups/g/chat/new']);
});
test('지우다 실패하면 던지고(다시 시도), 다시 돌면 끝남', async () => {
  const db = fake({ 'circles/c/chat/1': { at: T(1) }, 'circles/c/chat/2': { at: T(2) }, 'circles/c/chatPics/2': { at: T(2) } });
  db.fail = p => p.endsWith('chat/2');
  await assert.rejects(chat.wipeCircle(db, 'c'));
  db.fail = () => false;
  await chat.wipeCircle(db, 'c');
  assert.deepEqual(keys(db), []);
});
const world = () => fake({
  'users/b/rooms/d_m': { at: T(5), by: 'm' }, 'users/b/rooms/d_c': { at: T(5), by: 'c' }, 'users/b/rooms/g_g': { at: T(5), by: 'm' },
  'users/m/rooms/d_b': { at: T(5), by: 'm' }, 'users/m/rooms/g_g': { read: T(5) }, // z 와의 방은 색인이 없음
  'users/z/rooms/d_m': { at: T(5), by: 'z' },
  'dms/b~m/chat/1': { uid: 'b', at: T(1) }, 'dms/b~m/chat/2': { uid: 'm', at: T(2) }, 'dms/b~m/chatPics/1': { uid: 'b', at: T(1) },
  'dms/m~z/chat/1': { uid: 'm', at: T(1) }, 'dms/m~z/chat/2': { uid: 'z', at: T(2) },
  'dms/b~c/chat/1': { uid: 'b', at: T(1) },
  'groups/g/chat/1': { uid: 'm', at: T(1) }, 'groups/g/chat/2': { uid: 'b', at: T(2) }, 'groups/g/chatPics/1': { uid: 'm', at: T(1) },
  'circles/c/chat/1': { uid: 'm', at: T(1) }, 'circles/c/chat/2': { uid: 'z', at: T(1) },
  'reports/r': { uid: 'm', at: T(3) }, 'reports/r/chatPics/1': { data: 'x', at: T(1) },
});
const left = ['circles/c/chat/2', 'dms/b~c/chat/1', 'groups/g/chat/2', 'reports/r', 'reports/r/chatPics/1', 'users/b/rooms/d_c', 'users/b/rooms/g_g'];
test('지워진 계정: 1:1 방 전부와 양쪽 색인, 모임 · 그룹에 쓴 글과 사진. 남의 글과 신고는 그대로', async () => {
  const db = world();
  await chat.wipeUser(db, 'm');
  assert.deepEqual(keys(db), left);
  assert.equal(await chat.wipeUser(db, 'm'), 0);
});
test('지워진 계정: 중간에 실패해도 다시 돌면 색인으로 1:1 방을 찾아 끝냄', async () => {
  const db = world();
  db.fail = p => p === 'dms/b~m/chatPics/1' || p === 'groups/g/chatPics/1';
  await assert.rejects(chat.wipeUser(db, 'm'));
  assert.ok(db.all.has('users/m/rooms/d_b'));
  db.fail = () => false;
  await chat.wipeUser(db, 'm');
  assert.deepEqual(keys(db), left);
});
test('계정 문서가 그새 다시 생겼으면 그 뒤의 글과 색인은 그대로', async () => {
  const db = fake({ 'dms/b~m/chat/1': { uid: 'm', at: T(1) }, 'dms/b~m/chat/9': { uid: 'm', at: T(90) }, 'groups/g/chat/9': { uid: 'm', at: T(90) },
    'users/m/rooms/d_b': { at: T(90), by: 'm' }, 'users/b/rooms/d_m': { at: T(90), by: 'm' } });
  db.all.set('users/m', { d: {}, made: T(50) });
  await chat.wipeUser(db, 'm');
  assert.deepEqual(keys(db), ['dms/b~m/chat/9', 'groups/g/chat/9', 'users/b/rooms/d_m', 'users/m', 'users/m/rooms/d_b']);
});
test('신고: 사진 원본을 uid 없이 복사, 한쪽만 지워졌으면 남은 것만, 둘 다 지워졌거나 사진이 없거나 남의 것이면 건너뜀', async () => {
  const db = fake({ 'dms/a~b/chatPics/1_a': { uid: 'a', at: T(1), expireAt: T(9), data: 'D' }, 'dms/a~b/chat/1_a': { uid: 'a', at: T(1), text: '', pic: { w: 1, h: 1, thumb: 'S' } } }), r = { room: 'd_a~b', mid: '1_a', uid: 'a', pic: true, expireAt: T(99) };
  assert.equal(await chat.keepPic(db, 'r', r), true);
  assert.equal(await chat.keepPic(db, 'r', r), true);
  assert.deepEqual(db.all.get('reports/r/chatPics/1_a').d, { data: 'D', thumb: 'S', at: T(1), expireAt: T(99) });
  for (const x of [{ pic: false }, { mid: '2_a' }, { mid: '../x' }, { uid: 'b' }, { room: 'd_b~a' }]) assert.equal(await chat.keepPic(db, 'q', { ...r, ...x }), false);
  assert.equal(keys(db).length, 3);
  db.all.delete('dms/a~b/chat/1_a'); // 글이 먼저 지워짐: 원본만
  assert.equal(await chat.keepPic(db, 'r2', r), true);
  assert.deepEqual(db.all.get('reports/r2/chatPics/1_a').d, { data: 'D', at: T(1), expireAt: T(99) });
});
test('신고: 쓴 사람이 원본만 지웠어도 글의 작은 그림은 남고, 다시 돌아도 먼저 남긴 원본은 그대로', async () => {
  const db = fake({ 'groups/g/chatPics/1_a': { uid: 'a', at: T(1), data: 'D' }, 'groups/g/chat/1_a': { uid: 'a', at: T(1), text: '', pic: { w: 1, h: 1, thumb: 'S' } } }), r = { room: 'g_g', mid: '1_a', uid: 'a', pic: true, expireAt: T(99) };
  await chat.keepPic(db, 'r', r);
  db.all.delete('groups/g/chatPics/1_a');
  assert.equal(await chat.keepPic(db, 'r', r), true);
  assert.deepEqual(db.all.get('reports/r/chatPics/1_a').d, { data: 'D', thumb: 'S', at: T(1), expireAt: T(99) });
  assert.equal(await chat.keepPic(db, 'r2', r), true);
  assert.deepEqual(db.all.get('reports/r2/chatPics/1_a').d, { thumb: 'S', at: T(1), expireAt: T(99) });
  db.all.delete('groups/g/chat/1_a'); // 둘 다 없음
  assert.equal(await chat.keepPic(db, 'r3', r), false);
  assert.ok(!db.all.has('reports/r3/chatPics/1_a'));
});
test('푸시: 받는 사람 한 명의 읽기가 실패하면 그 사람만 건너뛰고 다음 묶음까지 보낸 뒤, 분류만 담아 던짐', async () => {
  initializeApp({ projectId: 'demo-uritrip' }); // 진짜 서버에 닿지 않게 읽기와 보내기를 모두 바꿔 끼운다
  const now = Date.now(), people = Array.from({ length: 45 }, (_, i) => 'p' + i), sent = [], db = getFirestore(), bad = Object.assign(Error('users/p3/PRIVATE'), { code: 14 });
  const user = uid => ({
    get: async () => { if (uid === 'p25') throw bad; return { exists: true, data: () => ({}) }; },
    collection: () => ({ doc: () => ({ get: async () => { if (uid === 'p3') throw bad; return { exists: uid === 'p5' }; } }) }), // p5 는 차단함
  });
  db.doc = path => ({ uid: path.split('/')[1] });
  db.getAll = async (...refs) => refs.map(({ uid }) => ({ ref: { parent: { parent: user(uid) } }, data: () => ({ devices: { ['a1'.repeat(16)]: { token: uid.padEnd(40, 'x'), updated: now, since: now - 60000, allow: ['chat'] } } }) }));
  getMessaging().send = async m => { sent.push(m.token.replace(/x+$/, '')); };
  const go = list => dispatch({ id: 'e', time: new Date(now).toISOString() }, list, ['chat'], '', null, '', 'c_c', 'w');
  await assert.rejects(go(people), e => e.code === 'notify-skipped-14' && !/PRIVATE|p3|p25/.test(e.stack));
  assert.deepEqual(sent.sort(), people.filter(p => !['p3', 'p5', 'p25'].includes(p)).sort());
  await go(['p1', 'p5']); // 모두 읽었으면 던지지 않음
});
test('나간 사람과 아직 수락하지 않은 사람의 색인은 늦게 온 글이 건드리지 않음', async () => {
  const db = fake({ 'users/a/rooms/r_x': { members: ['a'] }, 'users/c/rooms/r_x': { invite: 'a' } });
  await chat.indexMembers(db, 'chatRooms/x', ['a', 'b', 'c'], 'r_x', { at: T(10), uid: 'a' });
  assert.equal(db.log.sets, 1);
  assert.deepEqual(db.all.get('users/a/rooms/r_x').d, { members: ['a'], by: 'a', at: T(10) });
  assert.deepEqual(db.all.get('users/c/rooms/r_x').d, { invite: 'a' });
  assert.ok(!db.all.has('users/b/rooms/r_x'));
});
test('트리거 경로, 다시 시도, 상한', () => {
  const want = {
    chatFanRoom: ['created', 'chatRooms/{id}/chat/{mid}', false], chatWipeRoom: ['updated', 'chatRooms/{id}', true],
    chatFanGroup: ['created', 'groups/{gid}/chat/{mid}', false], chatFanCircle: ['created', 'circles/{cid}/chat/{mid}', false], chatFanDm: ['created', 'dms/{pair}/chat/{mid}', false],
    chatWipeGroup: ['deleted', 'groups/{gid}', true], chatWipeCircle: ['updated', 'circles/{cid}', true], chatWipeUser: ['deleted', 'users/{uid}', true], chatReport: ['created', 'reports/{rid}', true],
  };
  for (const [name, [type, path, retry]] of Object.entries(want)) {
    const e = chat[name].__endpoint, t = e.eventTrigger;
    assert.ok(t.eventType.endsWith('.' + type), name);
    assert.equal(t.eventFilterPathPatterns.document ?? t.eventFilters.document, path);
    assert.equal(t.retry, retry, name);
    assert.deepEqual([e.maxInstances, e.concurrency, e.region], [5, 8, ['asia-northeast3']]);
    assert.equal(e.timeoutSeconds === 540, name.startsWith('chatWipe'), name);
  }
});
