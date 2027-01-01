// 대화의 뒤처리: 글마다 방 색인과 푸시, 지워진 모임 · 그룹 · 계정의 글 정리, 신고. 약속은 README.md '대화'.
// 글 · 이름 · 모임 이름 · uid 는 푸시에도 로그에도 싣지 않는다. 오류 원문에는 문서 경로가 들 수 있어 분류만 남긴다.
import { onDocumentCreated, onDocumentDeleted, onDocumentUpdated } from 'firebase-functions/firestore';
import * as logger from 'firebase-functions/logger';
import { getFirestore } from 'firebase-admin/firestore';
import { portrait } from './alert-policy.js';
import { audience, before, boundOf, closed, idOk, midOk, newer, operators, pairId, pairOf, roomKey, roomOf, roomPath } from './chat-policy.js';
import { dispatch, options } from './notifications.js';
import { dropMembership } from './chat-rooms.js';

const PAGE = 300, ROUNDS = 7;
const coded = (what, e) => logger.error(what, { code: String(e?.code ?? '').slice(0, 64) });

/* ── 새 글 ── */

// 방 색인의 at 은 함수가 도는 때가 아니라 글의 서버 시각이라 다시 와도 같은 값이고, 더 새 글이 이미 적혀 있으면 두고 넘어간다.

/** 1:1 방: 두 계정이 아직 있을 때만(멤버 목록이 없어서 여기서 본다) 한 트랜잭션으로. 하나라도 없으면 쓰지 않고 false */
export function indexPair(db, entries, { at, uid: by }, accounts) {
  const refs = entries.map(e => db.doc(`users/${e.uid}/rooms/${e.key}`)), people = accounts.map(u => db.doc('users/' + u));
  return db.runTransaction(async tx => {
    const all = await tx.getAll(...people, ...refs, { fieldMask: ['at'] });
    if (all.slice(0, people.length).some(s => !s.exists)) return false;
    all.slice(people.length).forEach((s, i) => { if (newer(s.data(), at)) tx.set(refs[i], { at, by }, { merge: true }); });
    return true;
  }, { maxAttempts: 10 });
}

/**
 * 모임 방과 그룹 방: 멤버마다 따로, 읽은 때 그대로일 때만 쓴다. 한 트랜잭션으로 묶으면 글이 몰릴 때 모든 멤버의 문서를 서로 잠가 밀리고, 끝내 실패하면 모두가 못 받는다.
 * 어긋난 사람만 다시 하고, 그새 더 새 글이 있으면 그 글의 함수가 쓰므로 그만둔다(몰린 글은 마지막 글만 쓴다)
 */
export async function indexMembers(db, room, uids, key, { at, uid: by }, pause = n => new Promise(r => setTimeout(r, Math.random() * 200 * 2 ** n))) {
  const later = db.collection(room + '/chat').where('at', '>', at).limit(1).select('at');
  let left = uids.map(uid => db.doc(`users/${uid}/rooms/${key}`));
  for (let n = 0; n < ROUNDS; n++) {
    if (n) await pause(n);
    if (!(await later.get()).empty) return;
    // 초대방 색인은 참여할 때만 생긴다. 늦은 트리거가 나간 사람의 색인을 되살리거나 새 초대장에 글 정보를 쓰지 않게 한다.
    const custom = key.startsWith('r_');
    const old = (await db.getAll(...left, { fieldMask: custom ? ['at', 'members'] : ['at'] }))
      .filter(s => (!custom || Array.isArray(s.data()?.members)) && newer(s.data(), at));
    const done = await Promise.allSettled(old.map(s => s.exists ? s.ref.update({ at, by }, { lastUpdateTime: s.updateTime }) : s.ref.create({ at, by })));
    left = old.filter((s, i) => done[i].status === 'rejected').map(s => s.ref);
    if (!left.length) return;
  }
  throw Object.assign(new Error('room index left'), { code: `index-left-${left.length}` });
}

/** 색인과 푸시는 서로 기다리지 않는다: 한쪽이 실패해도 다른 쪽은 간다 */
async function both(jobs) {
  for (const r of await Promise.allSettled(jobs)) if (r.status === 'rejected') coded('chat fan failed', r.reason);
}

/** 모임 방과 그룹 방. 멤버는 글이 써진 때가 아니라 지금의 문서로 본다 */
async function fan(event, { ref, key, group = '', art }) {
  const db = getFirestore(), d = event.data?.data();
  if (!d?.at || !idOk(d.uid)) return;
  let room;
  try { [room] = await db.getAll(db.doc(ref), { fieldMask: ['memberUids', 'gone', 'kind', 'feedPhoto', 'coverPhoto'] }); }
  catch (e) { coded('chat room not read', e); return; }
  const who = audience(room.data(), d.uid);
  if (!who || (key.startsWith('r_') && !who.index.includes(d.uid))) return;
  await both([
    indexMembers(db, ref, who.index, key, d),
    dispatch(event, who.push, ['chat'], group, null, art ? portrait(room.data()) : '', key, d.uid),
  ]);
}

export const chatFanGroup = onDocumentCreated(options('groups/{gid}/chat/{mid}'), event => {
  const { gid } = event.params;
  return idOk(gid) ? fan(event, { ref: 'groups/' + gid, key: roomKey.group(gid), group: gid, art: true }) : undefined;
});
export const chatFanCircle = onDocumentCreated(options('circles/{cid}/chat/{mid}'), event => {
  const { cid } = event.params;
  return idOk(cid) ? fan(event, { ref: 'circles/' + cid, key: roomKey.circle(cid) }) : undefined;
});
export const chatFanRoom = onDocumentCreated(options('chatRooms/{id}/chat/{mid}'), event => {
  const { id } = event.params;
  return idOk(id) ? fan(event, { ref: 'chatRooms/' + id, key: roomKey.room(id) }) : undefined;
});
export const chatFanDm = onDocumentCreated(options('dms/{pair}/chat/{mid}'), async event => {
  const two = pairOf(event.params.pair), d = event.data?.data();
  if (!d?.at || !two?.includes(d.uid)) return;
  const other = two.find(u => u !== d.uid);
  await both([
    indexPair(getFirestore(), [{ uid: d.uid, key: roomKey.dm(other) }, { uid: other, key: roomKey.dm(d.uid) }], d, two),
    dispatch(event, [other], ['chat'], '', null, '', roomKey.dm(d.uid), d.uid),
  ]);
});

/* ── 지우기 ── 모두 다시 돌아도 안전하다: 남은 것을 다시 찾아 지운다 */

async function remove(db, refs) {
  if (!refs.length) return;
  const w = db.bulkWriter(); // 잠깐의 오류는 스스로 다시 하고, 끝내 못 지운 것은 여기서 던져 함수가 다시 돈다
  await Promise.all([...refs.map(r => w.delete(r)), w.close()]);
}

/** 질의를 쪽으로 나눠 끝까지. 사진 원본(70만 자)을 메모리에 받지 않게 시각만 읽는다 */
async function pages(query, each) {
  for (let q = query.select('at').limit(PAGE), last = null; ;) {
    const s = await (last ? q.startAfter(last) : q).get();
    if (s.empty) return;
    await each(s.docs);
    if (s.size < PAGE) return;
    last = s.docs.at(-1);
  }
}

/** 방 하나의 글과 사진. bound 가 있으면 그 앞의 것만 */
async function wipeRoom(db, path, bound) {
  let n = 0;
  for (const name of ['chat', 'chatPics']) {
    const col = db.collection(`${path}/${name}`);
    await pages(bound ? col.where('at', '<', bound) : col, async docs => { await remove(db, docs.map(d => d.ref)); n += docs.length; });
  }
  return n;
}

/** 지워진 모임. 모임 id 는 다시 쓸 수 있어서, 같은 id 로 새로 생긴 모임의 글은 건드리지 않는다 */
export async function wipeGroup(db, gid) {
  return wipeRoom(db, 'groups/' + gid, boundOf(await db.doc('groups/' + gid).get()));
}
/** 껍데기가 된 그룹. 되살릴 수 없으니 남김없이 */
export const wipeCircle = (db, cid) => wipeRoom(db, 'circles/' + cid, null);

/** 지워진 계정: 1:1 방 전부(두 사람의 글과 색인), 모임 · 그룹 방에 쓴 글과 사진, 내 색인 */
export async function wipeUser(db, uid) {
  const bound = boundOf(await db.doc('users/' + uid).get()), done = new Set();
  let n = 0;
  const dm = async pair => {
    if (done.has(pair)) return;
    done.add(pair);
    const other = pairOf(pair).find(u => u !== uid);
    n += await wipeRoom(db, 'dms/' + pair, bound);
    const theirs = await db.doc(`users/${other}/rooms/${roomKey.dm(uid)}`).get();
    if (theirs.exists && before(theirs.data(), bound)) await remove(db, [theirs.ref]);
  };
  const mine = (await db.collection(`users/${uid}/rooms`).select('at', 'read').get()).docs;
  for (const d of mine) if (d.id.startsWith('r_')) await dropMembership(db, uid, d.id.slice(2), bound);
  for (const d of mine) if (d.id.startsWith('d_')) { const pair = pairId(uid, d.id.slice(2)); if (pairOf(pair)) await dm(pair); }
  for (const name of ['chat', 'chatPics']) await pages(db.collectionGroup(name).where('uid', '==', uid), async docs => {
    // 색인이 없던 1:1 방도 내가 쓴 글에서 찾는다
    const hits = docs.map(d => ({ d, room: roomOf(d.ref.path) })).filter(x => x.room && before(x.d.data(), bound));
    for (const { room } of hits) if (room.kind === 'dm' && pairOf(room.id).includes(uid)) await dm(room.id);
    const rest = hits.filter(x => x.room.kind !== 'dm').map(x => x.d.ref);
    await remove(db, rest); n += rest.length;
  });
  // 내 색인은 맨 뒤에: 중간에 멈춰 다시 돌 때 1:1 방을 여기서 찾는다
  await remove(db, mine.filter(d => !d.id.startsWith('r_') && before(d.data(), bound)).map(d => d.ref));
  return n;
}

const cleanup = document => ({ ...options(document), retry: true, timeoutSeconds: 540 });
async function sweep(what, job) {
  try { const n = await job(); if (n) logger.info(what, { docs: n }); }
  catch (e) { coded(what + ' failed', e); throw new Error(what + ' failed'); }
}
export const chatWipeGroup = onDocumentDeleted(cleanup('groups/{gid}'), event => sweep('group chat wiped', () => wipeGroup(getFirestore(), event.params.gid)));
export const chatWipeCircle = onDocumentUpdated(cleanup('circles/{cid}'), event =>
  closed(event.data?.before.data(), event.data?.after.data()) ? sweep('circle chat wiped', () => wipeCircle(getFirestore(), event.params.cid)) : undefined);
export const chatWipeRoom = onDocumentUpdated(cleanup('chatRooms/{id}'), event =>
  closed(event.data?.before.data(), event.data?.after.data()) ? sweep('private chat wiped', () => wipeRoom(getFirestore(), 'chatRooms/' + event.params.id, null)) : undefined);
// 계정 문서는 어느 판의 앱이 탈퇴해도 지워진다
export const chatWipeUser = onDocumentDeleted(cleanup('users/{uid}'), event => sweep('user chat wiped', () => wipeUser(getFirestore(), event.params.uid)));

/* ── 신고 ── */

/** 사진 원본과 글의 작은 그림을 신고 아래로(글 문서도 같이 읽음: 작은 그림은 원본과 다른 그림일 수 있고 방에 보이는 것은 이쪽). 사본에는 uid 를 적지 않아서, 쓴 사람이 탈퇴해도 신고와 같은 때까지 남는다. 쓴 사람이 한쪽만 지울 수 있어 있는 것만 남기고, 둘 다 없으면 false */
export async function keepPic(db, rid, d) {
  const room = roomPath(d.room);
  if (d.pic !== true || !room || !midOk(d.mid)) return false;
  const [pic, msg] = (await db.getAll(db.doc(`${room}/chatPics/${d.mid}`), db.doc(`${room}/chat/${d.mid}`))).map(s => s.data());
  const data = pic?.uid === d.uid ? pic.data : '', thumb = msg?.uid === d.uid ? msg.pic?.thumb : '';
  if (!data && !thumb) return false;
  // merge: 함수가 다시 돌 때 그새 지워진 쪽이 있어도 먼저 남긴 사본은 그대로 둔다
  await db.doc(`reports/${rid}/chatPics/${d.mid}`).set({ ...(data ? { data } : {}), ...(thumb ? { thumb } : {}), at: (data ? pic : msg).at, expireAt: d.expireAt }, { merge: true });
  return true;
}
export const chatReport = onDocumentCreated({ ...options('reports/{rid}'), retry: true }, event => sweep('chat report', async () => {
  const db = getFirestore(), d = event.data?.data();
  if (!d) return;
  await keepPic(db, event.params.rid, d);
  await dispatch(event, operators((await db.doc('ops/chat').get()).data()), ['report']); // 신고마다 다른 알림: 겹치지 않게 방 열쇠를 넘기지 않음
}));
