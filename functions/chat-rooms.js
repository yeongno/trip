// 초대방. 방 문서와 각자의 색인은 한 트랜잭션으로만 바꾼다. 초대장은 참여 권한이 아니다.
import { onCall, HttpsError } from 'firebase-functions/https';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { REGION } from './config.js';
import { idOk, roomKey } from './chat-policy.js';
import { dispatch } from './notifications.js';

const MAX = 50;
const invalid = () => { throw new HttpsError('invalid-argument', 'Invalid room request'); };
const unavailable = () => { throw new HttpsError('failed-precondition', 'Room or invitation unavailable'); };
const roomIdOk = id => typeof id === 'string' && /^[a-zA-Z0-9]{20}$/.test(id);
const index = (db, uid, id) => db.doc(`users/${uid}/rooms/${roomKey.room(id)}`);
const viaPath = via => (via[0] === 'g' ? 'groups/' : 'circles/') + via.slice(2);

function picks(list, host) {
  if (!Array.isArray(list) || !list.length || list.length >= MAX) invalid();
  const seen = new Set([host]);
  return list.map(x => {
    if (!idOk(x?.uid) || seen.has(x.uid) || typeof x.via !== 'string' ||
      !(x.via === 'friend' || /^[gc]_[\w-]{1,128}$/.test(x.via))) invalid();
    seen.add(x.uid);
    return { uid: x.uid, via: x.via };
  });
}

// 초대할 때와 수락할 때 모두 같은 관계인지 확인한다. 모임의 보기 전용 권한으로는 초대를 보내지 않는다.
async function eligible(db, tx, host, people) {
  const paths = new Set(['users/' + host]);
  for (const { uid, via } of people) {
    paths.add('users/' + uid);
    paths.add(`users/${host}/blocks/${uid}`);
    paths.add(`users/${uid}/blocks/${host}`);
    if (via === 'friend') {
      paths.add(`users/${host}/friends/${uid}`);
      paths.add(`users/${uid}/friends/${host}`);
    } else paths.add(viaPath(via));
  }
  const docs = await tx.getAll(...[...paths].map(p => db.doc(p)), { fieldMask: ['memberUids', 'viewers', 'gone'] });
  const byPath = new Map(docs.map(d => [d.ref.path, d]));
  const exists = path => byPath.get(path).exists;
  if (!exists('users/' + host)) unavailable();
  return people.filter(({ uid, via }) => {
    if (!exists('users/' + uid)) unavailable();
    if (via === 'friend') {
      if (!exists(`users/${host}/friends/${uid}`) || !exists(`users/${uid}/friends/${host}`)) unavailable();
    } else {
      const g = byPath.get(viaPath(via)).data();
      if (!g || g.gone || !Array.isArray(g.memberUids) || !g.memberUids.includes(host) || !g.memberUids.includes(uid) ||
        (via[0] === 'g' && g.viewers?.includes(host))) unavailable();
    }
    return !exists(`users/${uid}/blocks/${host}`) && !exists(`users/${host}/blocks/${uid}`);
  });
}

// 첫 멤버가 방장. 대기자의 명단은 방장만, 대기자는 방 이름과 방장만 본다.
// 들어오거나 나간 사람의 색인만 교체하고 나머지는 글 시각과 읽은 때를 보존한다.
function save(db, tx, ref, old, next) {
  const { name, memberUids: members, pending } = next, host = members[0];
  const prev = old?.memberUids || [], was = (old?.pending || []).map(x => x.uid), waiting = pending.map(x => x.uid);
  const at = FieldValue.serverTimestamp(), dest = uid => index(db, uid, ref.id);
  for (const u of [...prev, ...was]) if (!members.includes(u) && !waiting.includes(u)) tx.delete(dest(u));
  // 지운 방 번호로 예전 글을 다시 열지 못하게 껍데기만 남긴다.
  tx.set(ref, host ? next : { gone: true });
  for (const u of members) {
    const meta = { name, members, ...(u === host ? { waiting } : {}) };
    if (!prev.includes(u)) tx.set(dest(u), { ...meta, born: at });
    else if (u === host || members.length !== prev.length) tx.update(dest(u), meta);
  }
  const added = waiting.filter(u => !was.includes(u));
  for (const u of added) tx.set(dest(u), { name, invite: host, born: at });
  return added;
}

export async function changeRoom(db, uid, data) {
  if (!idOk(uid)) throw new HttpsError('unauthenticated', 'Sign in first');
  const { action, id } = data || {};
  if (!roomIdOk(id) || !['create', 'invite', 'accept', 'decline', 'leave'].includes(action)) invalid();
  const ref = db.doc('chatRooms/' + id);
  return db.runTransaction(async tx => {
    const old = (await tx.get(ref)).data();
    if (old?.gone) unavailable();
    if (action === 'create') {
      // 같은 요청을 다시 보내도 방이나 초대를 두 번 만들지 않는다.
      if (old) { if (old.memberUids[0] !== uid) unavailable(); return []; }
      const name = typeof data.name === 'string' ? data.name.trim() : '';
      if (!name || name.length > 40 || /[\x00-\x1f\x7f]/.test(name)) invalid();
      const pending = await eligible(db, tx, uid, picks(data.people, uid));
      return save(db, tx, ref, null, { name, memberUids: [uid], pending });
    }
    if (!old) unavailable();
    const { memberUids, pending } = old, host = memberUids[0];
    if (action === 'invite') {
      if (uid !== host) unavailable();
      const occupied = new Set([...memberUids, ...pending.map(p => p.uid)]);
      const add = picks(data.people, uid).filter(p => !occupied.has(p.uid));
      if (occupied.size + add.length > MAX) throw new HttpsError('resource-exhausted', 'Room full');
      if (!add.length) return [];
      return save(db, tx, ref, old, { ...old, pending: pending.concat(await eligible(db, tx, uid, add)) });
    }
    if (action === 'leave') {
      if (!memberUids.includes(uid)) unavailable();
      return depart(db, tx, ref, old, uid);
    }
    const invitation = pending.find(p => p.uid === uid);
    if (!invitation) { if (action === 'accept' && memberUids.includes(uid)) return []; unavailable(); }
    const next = { ...old, pending: pending.filter(p => p.uid !== uid) };
    if (action === 'accept') {
      if (!(await eligible(db, tx, host, [invitation])).length) unavailable();
      next.memberUids = memberUids.concat(uid);
    }
    return save(db, tx, ref, old, next);
  });
}

// 방장이 나가면 가장 먼저 참여한 사람에게 넘기고, 이전 방장이 보낸 미수락 초대는 회수한다.
function depart(db, tx, ref, old, uid) {
  const memberUids = old.memberUids.filter(u => u !== uid);
  const pending = old.memberUids[0] === uid ? [] : old.pending.filter(p => p.uid !== uid);
  return save(db, tx, ref, old, { ...old, memberUids, pending });
}

export async function dropMembership(db, uid, id, bound) {
  if (!roomIdOk(id)) return;
  const ref = db.doc('chatRooms/' + id);
  await db.runTransaction(async tx => {
    const [room, mine] = await tx.getAll(ref, index(db, uid, id));
    if (!room.exists || room.data().gone || !mine.exists || mine.createTime >= bound) return;
    depart(db, tx, ref, room.data(), uid);
  });
}

export const chatRoom = onCall({ region: REGION, maxInstances: 5, invoker: 'public' }, async req => {
  const uid = req.auth?.uid;
  const added = await changeRoom(getFirestore(), uid, req.data);
  if (added.length) {
    const event = { time: new Date().toISOString(), id: req.data.id, authId: uid };
    try { await dispatch(event, added, ['invite'], '', null, '', roomKey.room(req.data.id), uid); }
    catch { console.warn('chat invitation notification skipped'); }
  }
  return { id: req.data.id };
});
