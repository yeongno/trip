// 보안 규칙 테스트 — 허용과 거부를 둘 다 본다.
// 실행: firebase emulators:exec --only firestore --project demo-uritrip "npm --prefix tests test"
import { test, before, after, beforeEach, afterEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash, pbkdf2Sync } from 'node:crypto';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, writeBatch,
  arrayUnion, arrayRemove, deleteField, serverTimestamp, Bytes, FieldPath, Timestamp, getCountFromServer, setLogLevel, increment, collectionGroup,
  orderBy, limit, startAfter
} from 'firebase/firestore';

setLogLevel('silent'); // 거부 테스트마다 찍히는 SDK 경고를 끈다

const CODE = 'invite-code-abcdefghijkl-0123';
const CODE2 = 'another-code-zyxwvutsrqpo-987';
const G = 'group-1';
const MODS = ['plan', 'book', 'feed', 'money', 'prep'];
const bytes = n => Bytes.fromUint8Array(new Uint8Array(n));

let env;
// 도구가 끝까지 붙들고 있는 연결을 테스트마다 닫음 (안 닫으면 테스트가 늘 때 메모리가 모자라 멈춤)
const opened = [];
const db = uid => { const c = uid ? env.authenticatedContext(uid) : env.unauthenticatedContext(), d = c.firestore(); opened.push([c, d]); return d; };
const group = (d, id = G) => doc(d, 'groups', id);
const row = (d, id) => doc(d, 'groups', G, 'rows', id);
const photo = (d, id) => doc(d, 'groups', G, 'photos', id);
const join = (d, uid) => doc(d, 'groups', G, 'joins', uid);
const asAdmin = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
// 내용 쓰기(만들기 · 고치기)에 붙는 고친 사람 · 서버 시각 (규칙이 확인)
const st = (who, d) => ({ ...d, 수정자: who, 수정시각: serverTimestamp() });
// 사진 올리기: 사진 문서 + 같은 batch 에서 모임 문서의 photoCount +1 · photoLast = 그 사진 (규칙이 확인, 한 batch 에 한 장)
const upPhoto = (d, id, data, gid = G) => {
  const b = writeBatch(d);
  b.set(doc(d, 'groups', gid, 'photos', id), data);
  b.update(doc(d, 'groups', gid), { photoCount: increment(1), photoLast: id });
  return b.commit();
};
// 사진 지우기 + 장수 내리기 (화면이 하는 것)
const dropPhoto = (d, id, gid = G) => {
  const b = writeBatch(d);
  b.delete(doc(d, 'groups', gid, 'photos', id));
  b.update(doc(d, 'groups', gid), { photoCount: increment(-1), photoLast: id });
  return b.commit();
};

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-uritrip',
    firestore: { rules: readFileSync(process.env.RULES || new URL('../firestore.rules', import.meta.url), 'utf8') }
  });
});
after(async () => { await env.cleanup(); });
afterEach(async () => { await Promise.all(opened.splice(0).map(([c, d]) => { env.contexts?.delete(c); return d.app.delete(); })); });

// alice = 주인, dave = 공동 관리자, bob = 멤버, carol = 남
beforeEach(async () => {
  await env.clearFirestore();
  await asAdmin(async d => {
    await setDoc(group(d), {
      이름: '세부', kind: 'trip', modules: MODS, 멤버: 'Alice, Bob, Dave', owner: 'alice', admins: ['dave'],
      memberUids: ['alice', 'bob', 'dave'], inviteCode: CODE,
      people: { alice: { name: 'Alice', photo: '' }, bob: { name: 'Bob', photo: '' }, dave: { name: 'Dave', photo: '' } },
      pn: { alice: 'Alice', bob: 'Bob', dave: 'Dave' }, // 이름 찾기표 (각자 앱이 채움)
      photoCount: 4
    });
    await setDoc(join(d, 'bob'), { code: CODE, at: 'x' });
    await setDoc(join(d, 'dave'), { code: CODE, at: 'x' });
    await setDoc(row(d, 'plan1'), { tab: '일정', 제목: '호핑', '인당 선결제(원)': 0 });
    await setDoc(row(d, 'postA'), { tab: '피드', uid: 'alice', 작성자: 'Alice', 본문: 'a', 토픽: '', 좋아요: [] });
    await setDoc(row(d, 'postB'), { tab: '피드', uid: 'bob', 작성자: 'Bob', 본문: 'b', 토픽: '', 좋아요: ['bob'] });
    await setDoc(row(d, 'cmtA-on-A'), { tab: '댓글', uid: 'alice', 글id: 'postA', 내용: '1' });
    await setDoc(row(d, 'cmtB-on-A'), { tab: '댓글', uid: 'bob', 글id: 'postA', 내용: '2' });
    await setDoc(row(d, 'cmtA-on-B'), { tab: '댓글', uid: 'alice', 글id: 'postB', 내용: '3' });
    await setDoc(photo(d, 'phA'), { post: 'postA', uid: 'alice', mime: 'image/jpeg', w: 1, h: 1, data: bytes(10) });
    await setDoc(photo(d, 'phB'), { post: 'postB', uid: 'bob', mime: 'image/jpeg', w: 1, h: 1, data: bytes(10) });
    await setDoc(photo(d, 'phA-on-B'), { post: 'postB', uid: 'alice', mime: 'image/jpeg', w: 1, h: 1, data: bytes(10) });
    await setDoc(photo(d, 'orphan'), { post: 'gone', uid: 'alice', mime: 'image/jpeg', w: 1, h: 1, data: bytes(10) });
    await setDoc(doc(d, 'users', 'alice'), { name: 'Alice', photo: '', archived: [] });
    await setDoc(doc(d, 'users', 'alice', 'private', 'ai'), { key: 'secret' });
  });
});

describe('모임 사진', () => {
  test('커버와 피드 사진은 모임 정보 수정 권한을 따른다', async () => {
    const owner = group(db('alice')), member = group(db('bob'));
    await assertSucceeds(updateDoc(member, { coverPhoto: 'camp', feedPhoto: 'rail' }));
    await assertFails(updateDoc(group(db('carol')), { coverPhoto: 'event' }));
    await assertSucceeds(updateDoc(owner, { viewers: ['bob'] }));
    await assertFails(updateDoc(member, { feedPhoto: 'coast' }));
    await assertSucceeds(updateDoc(owner, { viewers: [], perms: { info: 'admin' } }));
    await assertFails(updateDoc(member, { coverPhoto: 'trip' }));
    await assertFails(updateDoc(member, { feedPhoto: '' }));
    await assertSucceeds(updateDoc(group(db('dave')), { coverPhoto: '', feedPhoto: '' }));
  });
  test('기본 그림과 제한 안의 업로드만 허용한다', async () => {
    const d = db('alice'), ref = group(d), pic = 'data:image/webp;base64,';
    await assertSucceeds(updateDoc(ref, { coverPhoto: pic + 'a'.repeat(95976), feedPhoto: pic + 'b'.repeat(15976) }));
    await assertSucceeds(updateDoc(ref, { coverPhoto: 'data:image/jpeg;base64,abcd', feedPhoto: 'meetup' }));
    await assertFails(updateDoc(ref, { coverPhoto: pic + 'a'.repeat(96000) }));
    await assertFails(updateDoc(ref, { feedPhoto: pic + 'a'.repeat(16000) }));
    for (const v of ['other', 'https://example.org/a', 'data:image/svg+xml;base64,abcd', pic + 'ab"cd', 4]) {
      await assertFails(updateDoc(ref, { coverPhoto: v }));
    }
    const data = { owner: 'alice', memberUids: ['alice'], kind: 'trip', modules: MODS, inviteCode: CODE };
    await assertFails(setDoc(group(d, 'new-art'), { ...data, feedPhoto: 'invalid' }));
    await assertSucceeds(setDoc(group(d, 'new-art'), { ...data, coverPhoto: 'trip', feedPhoto: 'event' }));
  });
});

describe('users', () => {
  test('본인은 자기 문서를 읽고 쓴다 (보관함 포함)', async () => {
    await assertSucceeds(getDoc(doc(db('alice'), 'users', 'alice')));
    await assertSucceeds(setDoc(doc(db('alice'), 'users', 'alice'), { name: '앨리스' }, { merge: true }));
    await assertSucceeds(setDoc(doc(db('alice'), 'users', 'alice'), { archived: arrayUnion(G) }, { merge: true }));
    await assertSucceeds(setDoc(doc(db('bob'), 'users', 'bob'), { name: 'Bob', photo: '' }));
  });
  test('즐겨찾기 fav: 본인은 목록으로 100개까지 넣고 빼며, 다른 칸 쓰기도 그대로 된다', async () => {
    const ref = doc(db('alice'), 'users', 'alice');
    await assertSucceeds(setDoc(ref, { fav: arrayUnion(G) }, { merge: true }));
    await assertSucceeds(setDoc(ref, { fav: arrayRemove(G) }, { merge: true }));
    await assertSucceeds(setDoc(ref, { fav: Array.from({ length: 100 }, (_, i) => `g${i}`) }, { merge: true }));
    await assertSucceeds(setDoc(ref, { name: '앨리스' }, { merge: true })); // 꽉 찬 즐겨찾기여도 다른 칸은 고침
    await assertFails(setDoc(ref, { fav: arrayUnion('g100') }, { merge: true }));    // 101개
    await assertFails(setDoc(ref, { fav: Array.from({ length: 101 }, (_, i) => `g${i}`) }, { merge: true }));
    await assertFails(setDoc(ref, { fav: 'g1' }, { merge: true }));                  // 목록이 아님
    await assertFails(setDoc(ref, { fav: { g1: true } }, { merge: true }));
    await assertFails(setDoc(doc(db('bob'), 'users', 'alice'), { fav: arrayUnion('x') }, { merge: true })); // 남의 즐겨찾기
    await assertSucceeds(setDoc(doc(db('bob'), 'users', 'bob'), { name: 'Bob', fav: ['g1'] }));            // 새 문서도 같은 검사
    await assertFails(setDoc(doc(db('carol'), 'users', 'carol'), { name: 'Carol', fav: 5 }));
    await assertSucceeds(setDoc(ref, { fav: [] }, { merge: true }));
  });
  test('남의 문서는 읽지도 쓰지도 못한다', async () => {
    await assertFails(getDoc(doc(db('bob'), 'users', 'alice')));
    await assertFails(setDoc(doc(db('bob'), 'users', 'alice'), { name: 'x' }));
    await assertFails(setDoc(doc(db('bob'), 'users', 'alice'), { archived: [] }, { merge: true }));
    await assertFails(getDoc(doc(db(null), 'users', 'alice')));
    await assertFails(getDocs(collection(db('bob'), 'users')));
  });
  test('private/ai: 본인은 읽기·쓰기·삭제', async () => {
    const ref = doc(db('alice'), 'users', 'alice', 'private', 'ai');
    await assertSucceeds(getDoc(ref));
    await assertSucceeds(setDoc(ref, { key: 'new' }));
    await assertSucceeds(updateDoc(ref, { model: 'm' }));
    await assertSucceeds(deleteDoc(ref));
    await assertSucceeds(setDoc(doc(db('bob'), 'users', 'bob', 'private', 'ai'), { key: 'b' }));
  });
  test('private/ai: 다른 로그인 사용자·비로그인은 읽기·쓰기·삭제 모두 거부', async () => {
    for (const who of ['bob', 'carol', null]) {
      const ref = doc(db(who), 'users', 'alice', 'private', 'ai');
      await assertFails(getDoc(ref));
      await assertFails(setDoc(ref, { key: 'stolen' }));
      await assertFails(updateDoc(ref, { key: 'stolen' }));
      await assertFails(deleteDoc(ref));
      await assertFails(getDocs(collection(db(who), 'users', 'alice', 'private')));
    }
  });
  test('회원 탈퇴: 본인은 private 목록을 읽고 지우고, 자기 문서를 지운다', async () => {
    const d = db('alice');
    const priv = await assertSucceeds(getDocs(collection(d, 'users', 'alice', 'private')));
    for (const x of priv.docs) await assertSucceeds(deleteDoc(x.ref));
    await assertSucceeds(deleteDoc(doc(d, 'users', 'alice')));
    await assertFails(deleteDoc(doc(db('bob'), 'users', 'alice')));
  });
});

describe('groups: 읽기', () => {
  test('멤버는 get · 내 모임 목록 list', async () => {
    await assertSucceeds(getDoc(group(db('alice'))));
    await assertSucceeds(getDoc(group(db('bob'))));
    await assertSucceeds(getDoc(group(db('dave'))));
    const snap = await assertSucceeds(getDocs(query(collection(db('bob'), 'groups'), where('memberUids', 'array-contains', 'bob'))));
    if (snap.size !== 1) throw new Error('목록에 모임 1개가 보여야 함');
  });
  test('남은 get · list 못 한다', async () => {
    await assertFails(getDoc(group(db('carol'))));
    await assertFails(getDoc(group(db(null))));
    await assertFails(getDocs(collection(db('carol'), 'groups')));
    await assertFails(getDocs(query(collection(db('carol'), 'groups'), where('memberUids', 'array-contains', 'alice'))));
    await assertFails(getDocs(query(collection(db(null), 'groups'), where('memberUids', 'array-contains', 'alice'))));
    const snap = await assertSucceeds(getDocs(query(collection(db('carol'), 'groups'), where('memberUids', 'array-contains', 'carol'))));
    if (snap.size !== 0) throw new Error('남에게 모임이 보이면 안 됨');
  });
});

describe('groups: 만들기', () => {
  const base = { 이름: '새 모임', kind: 'meetup', modules: ['plan', 'feed', 'money', 'prep'], owner: 'carol', admins: [], memberUids: ['carol'], inviteCode: CODE2, people: {} };
  test('자기가 주인이고 혼자인 모임을 만든다 (여행 · 간단 모임 · 일상)', async () => {
    await assertSucceeds(setDoc(group(db('carol'), 'g-new'), base));
    await assertSucceeds(setDoc(group(db('carol'), 'g-trip'), { ...base, kind: 'trip', modules: MODS }));
    await assertSucceeds(setDoc(group(db('carol'), 'g-daily'), { ...base, kind: 'daily', modules: ['feed', 'share'], coverPhoto: 'daily' }));
    const { admins, modules, ...bare } = base; // admins · modules 가 없어도 됨 (기본값)
    await assertSucceeds(setDoc(group(db('carol'), 'g-bare'), bare));
  });
  test('남을 주인으로 · 남을 멤버로 · 짧은 초대 코드 · 비로그인은 거부', async () => {
    await assertFails(setDoc(group(db('carol'), 'n1'), { ...base, owner: 'alice' }));
    await assertFails(setDoc(group(db('carol'), 'n2'), { ...base, memberUids: ['carol', 'alice'] }));
    await assertFails(setDoc(group(db('carol'), 'n3'), { ...base, memberUids: ['alice'] }));
    await assertFails(setDoc(group(db('carol'), 'n4'), { ...base, inviteCode: 'short' }));
    await assertFails(setDoc(group(db('carol'), 'n5'), { ...base, inviteCode: null }));
    await assertFails(setDoc(group(db(null), 'n6'), base));
  });
  test('종류가 없거나 모름 · 관리자를 채워서 · 기능 0개는 거부', async () => {
    const { kind, ...noKind } = base;
    await assertFails(setDoc(group(db('carol'), 'k1'), noKind));
    await assertFails(setDoc(group(db('carol'), 'k2'), { ...base, kind: 'party' }));
    await assertFails(setDoc(group(db('carol'), 'k3'), { ...base, admins: ['carol'] }));
    await assertFails(setDoc(group(db('carol'), 'k4'), { ...base, admins: ['alice'] }));
    await assertFails(setDoc(group(db('carol'), 'k5'), { ...base, modules: [] }));
    await assertFails(setDoc(group(db('carol'), 'k6'), { ...base, modules: 'plan' }));
  });
  test('예전 trips 컬렉션은 더 쓰지 않음 (정해지지 않은 경로 → 거부)', async () => {
    await assertFails(setDoc(doc(db('carol'), 'trips', 'old'), { ...base }));
    await assertFails(getDocs(query(collection(db('carol'), 'trips'), where('memberUids', 'array-contains', 'carol'))));
  });
});

describe('groups: 초대 링크로 들어오기', () => {
  const joinBatch = (who, code, change) => {
    const d = db(who);
    const b = writeBatch(d);
    if (code !== undefined) b.set(join(d, who), { code, at: 'now' });
    b.update(group(d), change || { memberUids: arrayUnion(who) });
    return b.commit();
  };
  test('맞는 코드면 들어온다', async () => {
    await assertSucceeds(joinBatch('carol', CODE));
    const snap = await assertSucceeds(getDoc(group(db('carol'))));
    if (snap.data().memberUids.join() !== 'alice,bob,dave,carol') throw new Error('memberUids가 이상함');
    await assertSucceeds(getDocs(collection(db('carol'), 'groups', G, 'rows')));
  });
  test('틀린 코드 · 코드 없음은 거부', async () => {
    await assertFails(joinBatch('carol', 'wrong-code-wrong-code-wrong'));
    await assertFails(joinBatch('carol', undefined));
    await assertFails(joinBatch('carol', ''));
  });
  test('주인·관리자가 코드를 새로 만들면 옛 코드는 거부', async () => {
    await assertSucceeds(updateDoc(group(db('dave')), { inviteCode: CODE2 }));
    await assertFails(joinBatch('carol', CODE));
    await assertSucceeds(joinBatch('carol', CODE2));
  });
  test('들어오면서 다른 필드를 바꾸면 거부 (관리자 되기 포함)', async () => {
    await assertFails(joinBatch('carol', CODE, { memberUids: arrayUnion('carol'), 이름: '해킹' }));
    await assertFails(joinBatch('carol', CODE, { memberUids: arrayUnion('carol'), owner: 'carol' }));
    await assertFails(joinBatch('carol', CODE, { memberUids: arrayUnion('carol'), admins: arrayUnion('carol') }));
    await assertFails(joinBatch('carol', CODE, { memberUids: arrayUnion('carol'), 'people.carol': { name: 'C', photo: '' } }));
    await assertFails(joinBatch('carol', CODE, { memberUids: arrayUnion('carol'), inviteCode: CODE2 }));
  });
  test('남의 uid를 넣으면 거부', async () => {
    await assertFails(joinBatch('carol', CODE, { memberUids: arrayUnion('erin') }));
    await assertFails(joinBatch('carol', CODE, { memberUids: arrayUnion('carol', 'erin') }));
    await assertFails(joinBatch('carol', CODE, { memberUids: ['carol'] }));
    await assertFails(joinBatch('carol', CODE, { memberUids: ['alice', 'carol'] }));
  });
  test('joins 문서: 자기 것만 쓰고, 본인·주인·관리자만 읽고, 본인·주인·관리자가 지운다', async () => {
    await assertSucceeds(setDoc(join(db('carol'), 'carol'), { code: 'whatever', at: 'now' }));
    await assertSucceeds(getDoc(join(db('carol'), 'carol')));
    await assertFails(setDoc(join(db('carol'), 'erin'), { code: CODE, at: 'now' }));
    await assertFails(setDoc(join(db('carol'), 'carol'), { code: CODE, at: 'now', extra: 1 }));
    await assertFails(getDoc(join(db('carol'), 'bob')));
    await assertFails(getDoc(join(db('bob'), 'dave'))); // 일반 멤버는 남의 기록(비밀번호 시도 해시 포함)을 못 봄
    await assertSucceeds(getDoc(join(db('dave'), 'bob')));
    await assertSucceeds(getDoc(join(db('alice'), 'bob')));
    await assertFails(deleteDoc(join(db('carol'), 'bob')));
    await assertFails(deleteDoc(join(db('bob'), 'dave')));
    await assertSucceeds(deleteDoc(join(db('dave'), 'bob')));
    await assertSucceeds(deleteDoc(join(db('dave'), 'dave')));
  });
});

describe('groups: 멤버', () => {
  test('멤버는 모임 정보와 자기 people 칸을 고친다', async () => {
    await assertSucceeds(updateDoc(group(db('bob')), { 이름: '세부 2', 멤버: 'Alice, Bob, 밥', 토픽: '바다' }));
    await assertSucceeds(updateDoc(group(db('bob')), new FieldPath('people', 'bob'), { name: '밥', photo: '' }));
  });
  test('멤버는 주인 · 관리자 · 초대 코드 · 멤버 · 기능 · 종류 · 남의 people 칸을 못 바꾼다', async () => {
    await assertFails(updateDoc(group(db('bob')), { owner: 'bob' }));
    await assertFails(updateDoc(group(db('bob')), { admins: arrayUnion('bob') }));
    await assertFails(updateDoc(group(db('bob')), { inviteCode: CODE2 }));
    await assertFails(updateDoc(group(db('bob')), { memberUids: arrayUnion('carol') }));
    await assertFails(updateDoc(group(db('bob')), { memberUids: arrayRemove('alice') }));
    await assertFails(updateDoc(group(db('bob')), { modules: ['plan'] }));
    await assertFails(updateDoc(group(db('bob')), { kind: 'meetup' }));
    await assertFails(updateDoc(group(db('bob')), new FieldPath('people', 'alice'), { name: '가짜', photo: '' }));
    await assertFails(updateDoc(group(db('bob')), { people: {} }));
  });
  test('남은 아무것도 못 고친다', async () => {
    await assertFails(updateDoc(group(db('carol')), { 이름: 'x' }));
    await assertFails(updateDoc(group(db(null)), { 이름: 'x' }));
    await assertFails(deleteDoc(group(db('carol'))));
  });
  test('멤버는 나갈 수 있다 (자기 uid만 뺀다)', async () => {
    await assertSucceeds(updateDoc(group(db('bob')), { memberUids: arrayRemove('bob') }));
    await assertFails(getDoc(group(db('bob'))));
  });
  test('나가면서 자기 people 칸을 지우거나 이름만 남겨도 된다 · 다른 걸 바꾸면 거부', async () => {
    await assertFails(updateDoc(group(db('bob')), { memberUids: arrayRemove('bob'), 이름: 'x' }));
    await assertFails(updateDoc(group(db('bob')), { memberUids: [] }));
    await assertFails(updateDoc(group(db('bob')), { memberUids: arrayRemove('bob'), 'people.alice': deleteField() }));
    await assertFails(updateDoc(group(db('bob')), { memberUids: arrayRemove('bob'), admins: arrayRemove('dave') }));
    await assertSucceeds(updateDoc(group(db('bob')), { memberUids: arrayRemove('bob'), 'people.bob': { name: 'Bob', photo: '' } }));
  });
  test('회원 탈퇴의 나가기 batch: memberUids · people(내 칸 지움) + joins/나', async () => {
    const d = db('bob');
    const b = writeBatch(d);
    b.update(group(d), new FieldPath('memberUids'), arrayRemove('bob'), new FieldPath('people', 'bob'), deleteField());
    b.delete(join(d, 'bob'));
    await assertSucceeds(b.commit());
  });
});

describe('groups: 주인', () => {
  test('주인은 멤버를 빼고 초대 코드를 새로 만든다', async () => {
    const d = db('alice');
    const b = writeBatch(d);
    b.update(group(d), { memberUids: arrayRemove('bob'), inviteCode: CODE2 });
    b.delete(join(d, 'bob'));
    await assertSucceeds(b.commit());
    await assertFails(getDoc(group(db('bob'))));
    await assertFails(getDocs(collection(db('bob'), 'groups', G, 'rows')));
  });
  test('주인은 관리자를 정하고 해제하고, 관리자인 멤버를 내보낼 때는 관리자에서도 뺀다', async () => {
    await assertSucceeds(updateDoc(group(db('alice')), { admins: arrayUnion('bob') }));
    await assertSucceeds(updateDoc(group(db('alice')), { admins: arrayRemove('bob') }));
    await assertFails(updateDoc(group(db('alice')), { memberUids: arrayRemove('dave') })); // 관리자 목록에 남으면 거부
    await assertSucceeds(updateDoc(group(db('alice')), { memberUids: arrayRemove('dave'), admins: arrayRemove('dave') }));
  });
  test('관리자는 멤버 중에서만, 주인은 관리자가 될 수 없음', async () => {
    await assertFails(updateDoc(group(db('alice')), { admins: arrayUnion('carol') }));
    await assertFails(updateDoc(group(db('alice')), { admins: arrayUnion('alice') }));
    await assertFails(updateDoc(group(db('alice')), { admins: 'dave' }));
  });
  test('주인은 기능을 켜고 끈다 (1개 이상)', async () => {
    await assertSucceeds(updateDoc(group(db('alice')), { modules: ['plan', 'feed'] }));
    await assertFails(updateDoc(group(db('alice')), { modules: [] }));
  });
  test('주인도 자기를 빼거나 · 멤버를 더하거나 · 종류를 바꾸거나 · 남의 people 칸 · 짧은 코드는 못 한다', async () => {
    await assertFails(updateDoc(group(db('alice')), { memberUids: arrayRemove('alice') }));
    await assertFails(updateDoc(group(db('alice')), { memberUids: arrayUnion('carol') }));
    await assertFails(updateDoc(group(db('alice')), { kind: 'meetup' }));
    await assertFails(updateDoc(group(db('alice')), new FieldPath('people', 'bob'), { name: '가짜', photo: '' }));
    await assertFails(updateDoc(group(db('alice')), { inviteCode: 'short' }));
  });
  test('주인은 나갈 수 없다 (먼저 넘김)', async () => {
    await assertFails(updateDoc(group(db('alice')), { memberUids: arrayRemove('alice') }));
    const d = db('alice');
    const b = writeBatch(d);
    b.update(group(d), { memberUids: arrayRemove('alice') });
    b.delete(join(d, 'alice'));
    await assertFails(b.commit());
  });
  test('모임 지우기는 주인만 (관리자 · 멤버는 거부)', async () => {
    await assertFails(deleteDoc(group(db('bob'))));
    await assertFails(deleteDoc(group(db('dave'))));
    await assertSucceeds(deleteDoc(group(db('alice'))));
  });
});

describe('groups: 주인 넘기기', () => {
  test('주인이 멤버에게 넘기면 넘긴 사람은 관리자가 된다', async () => {
    await assertSucceeds(updateDoc(group(db('alice')), { owner: 'bob', admins: ['dave', 'alice'] }));
    const g = (await getDoc(group(db('bob')))).data();
    if (g.owner !== 'bob' || g.admins.join() !== 'dave,alice') throw new Error('넘긴 뒤 owner/admins 가 이상함');
    // 새 주인은 모임을 지울 수 있고, 예전 주인(이제 관리자)은 못 함 · 이제는 나갈 수 있음
    await assertFails(deleteDoc(group(db('alice'))));
    await assertSucceeds(updateDoc(group(db('alice')), { memberUids: arrayRemove('alice'), admins: arrayRemove('alice') }));
  });
  test('관리자에게 넘기면 그 사람은 관리자 목록에서 빠져야 한다', async () => {
    await assertFails(updateDoc(group(db('alice')), { owner: 'dave', admins: ['dave', 'alice'] }));
    await assertSucceeds(updateDoc(group(db('alice')), { owner: 'dave', admins: ['alice'] }));
  });
  test('멤버가 아닌 사람 · 자기를 관리자로 넣지 않음 · 다른 칸도 바꿈 · 주인이 아닌 사람은 거부', async () => {
    await assertFails(updateDoc(group(db('alice')), { owner: 'carol', admins: ['dave', 'alice'] }));
    await assertFails(updateDoc(group(db('alice')), { owner: 'bob', admins: ['dave'] }));
    await assertFails(updateDoc(group(db('alice')), { owner: 'bob', admins: ['dave', 'alice'], 이름: 'x' }));
    await assertFails(updateDoc(group(db('alice')), { owner: 'bob', admins: ['dave', 'alice'], inviteCode: CODE2 }));
    await assertFails(updateDoc(group(db('dave')), { owner: 'dave', admins: ['alice'] }));
    await assertFails(updateDoc(group(db('bob')), { owner: 'bob', admins: ['dave', 'alice'] }));
  });
});

describe('groups: 공동 관리자', () => {
  test('관리자는 모임 정보 · 기능 · 초대 코드를 바꾼다', async () => {
    await assertSucceeds(updateDoc(group(db('dave')), { 이름: '세부 (관리자가 고침)', 메모: 'x' }));
    await assertSucceeds(updateDoc(group(db('dave')), { modules: ['plan', 'money'] }));
    await assertSucceeds(updateDoc(group(db('dave')), { inviteCode: CODE2 }));
  });
  test('관리자는 일반 멤버를 내보낸다 (초대 코드 새로 + joins 삭제)', async () => {
    const d = db('dave');
    const b = writeBatch(d);
    b.update(group(d), { memberUids: arrayRemove('bob'), inviteCode: CODE2 });
    b.delete(join(d, 'bob'));
    await assertSucceeds(b.commit());
    await assertFails(getDoc(group(db('bob'))));
  });
  test('관리자는 주인 · 다른 관리자를 내보내지 못한다', async () => {
    await assertFails(updateDoc(group(db('dave')), { memberUids: arrayRemove('alice') }));
    await asAdmin(d => updateDoc(group(d), { admins: ['dave', 'bob'] }));
    await assertFails(updateDoc(group(db('dave')), { memberUids: arrayRemove('bob') }));
    await assertFails(updateDoc(group(db('dave')), { memberUids: arrayRemove('bob'), admins: arrayRemove('bob') }));
  });
  test('관리자는 관리자 목록 · 주인 · 종류를 못 바꾸고, 자기를 빼지도(나가기 말고) 못 한다', async () => {
    await assertFails(updateDoc(group(db('dave')), { admins: arrayUnion('bob') }));
    await assertFails(updateDoc(group(db('dave')), { admins: arrayRemove('dave'), 이름: 'x' })); // 그만두기는 관리자 목록에서 나만 빼는 쓰기로만
    await assertFails(updateDoc(group(db('dave')), { owner: 'dave' }));
    await assertFails(updateDoc(group(db('dave')), { kind: 'meetup' }));
    await assertFails(updateDoc(group(db('dave')), { memberUids: arrayUnion('carol') }));
    await assertFails(updateDoc(group(db('dave')), { modules: [] }));
    await assertFails(updateDoc(group(db('dave')), new FieldPath('people', 'bob'), { name: '가짜', photo: '' }));
  });
  test('관리자는 나갈 때 관리자 목록에서도 빠진다', async () => {
    await assertFails(updateDoc(group(db('dave')), { memberUids: arrayRemove('dave') }));
    await assertSucceeds(updateDoc(group(db('dave')), { memberUids: arrayRemove('dave'), admins: arrayRemove('dave') }));
  });
  test('관리자에서 해제되면 관리자 권한도 사라진다', async () => {
    await assertSucceeds(updateDoc(group(db('alice')), { admins: [] }));
    await assertFails(updateDoc(group(db('dave')), { inviteCode: CODE2 }));
    await assertFails(updateDoc(group(db('dave')), { modules: ['plan'] }));
    await assertFails(deleteDoc(row(db('dave'), 'postB')));
  });
});

describe('rows', () => {
  test('남은 읽지도 쓰지도 못한다', async () => {
    for (const who of ['carol', null]) {
      const d = db(who);
      await assertFails(getDoc(row(d, 'plan1')));
      await assertFails(getDocs(collection(d, 'groups', G, 'rows')));
      await assertFails(setDoc(row(d, 'x'), st(who, { tab: '일정', 제목: 'x' })));
      await assertFails(updateDoc(row(d, 'plan1'), st(who, { 제목: 'x' })));
      await assertFails(deleteDoc(row(d, 'plan1')));
      await assertFails(updateDoc(row(d, 'postA'), { 좋아요: arrayUnion(who || 'x') }));
    }
  });
  test('멤버는 읽고, 일반 탭 행을 만들고 고치고 지운다', async () => {
    const d = db('bob');
    await assertSucceeds(getDoc(row(d, 'plan1')));
    await assertSucceeds(getDocs(collection(d, 'groups', G, 'rows')));
    await assertSucceeds(setDoc(row(d, 'cost1'), st('bob', { tab: '비용', 항목: '저녁', 금액: 1000 })));
    await assertSucceeds(updateDoc(row(d, 'plan1'), new FieldPath('인당 선결제(원)'), 5000, '제목', '호핑투어', '수정자', 'bob', '수정시각', serverTimestamp()));
    await assertSucceeds(deleteDoc(row(d, 'plan1')));
  });
  test('모르는 tab · tab 없음 · tab 바꾸기는 거부', async () => {
    const d = db('bob');
    await assertFails(setDoc(row(d, 'x1'), st('bob', { tab: '여행', 이름: 'x' })));
    await assertFails(setDoc(row(d, 'x2'), st('bob', { 제목: 'x' })));
    await assertFails(updateDoc(row(d, 'plan1'), st('bob', { tab: '피드', uid: 'bob' })));
    await assertFails(updateDoc(row(d, 'postA'), st('bob', { tab: '일정' })));
  });
  test('행 10개 batch 만들기', async () => {
    const d = db('bob');
    const b = writeBatch(d);
    for (let i = 0; i < 10; i++) b.set(row(d, 'todo' + i), st('bob', { tab: '준비', 할일: '짐 ' + i }));
    await assertSucceeds(b.commit());
  });
  test('글·댓글은 uid가 자기여야 만든다 · 좋아요를 채워서 만들 수 없다', async () => {
    const d = db('bob');
    await assertSucceeds(setDoc(row(d, 'p1'), st('bob', { tab: '피드', uid: 'bob', 본문: 'x', 좋아요: [] })));
    await assertSucceeds(setDoc(row(d, 'c1'), st('bob', { tab: '댓글', uid: 'bob', 글id: 'postA', 내용: 'x' })));
    await assertFails(setDoc(row(d, 'p2'), st('bob', { tab: '피드', uid: 'alice', 본문: 'x', 좋아요: [] })));
    await assertFails(setDoc(row(d, 'p3'), st('bob', { tab: '피드', 본문: 'x', 좋아요: [] })));
    await assertFails(setDoc(row(d, 'p4'), st('bob', { tab: '피드', uid: 'bob', 본문: 'x', 좋아요: ['alice'] })));
    await assertFails(setDoc(row(d, 'c2'), st('bob', { tab: '댓글', uid: 'alice', 글id: 'postA', 내용: 'x' })));
  });
  test('글은 쓴 사람만 고친다 (uid는 못 바꾼다) · 관리자도 남의 글 내용은 못 고친다', async () => {
    await assertSucceeds(updateDoc(row(db('alice'), 'postA'), st('alice', { 본문: '고침', 토픽: '맛집' })));
    await assertFails(updateDoc(row(db('alice'), 'postA'), st('alice', { uid: 'bob' })));
    await assertFails(updateDoc(row(db('bob'), 'postA'), st('bob', { 본문: '남이 고침' })));
    await assertFails(updateDoc(row(db('dave'), 'postA'), st('dave', { 본문: '관리자가 고침' })));
    await assertFails(updateDoc(row(db('bob'), 'postA'), st('bob', { uid: 'bob' })));
    await assertFails(updateDoc(row(db('bob'), 'postA'), st('bob', { 작성자: 'Bob' })));
  });
  test('다른 멤버는 좋아요와 토픽만 바꾼다 · 좋아요는 자기 uid만', async () => {
    await assertSucceeds(updateDoc(row(db('bob'), 'postA'), { 좋아요: arrayUnion('bob') }));
    await assertSucceeds(updateDoc(row(db('bob'), 'postA'), { 좋아요: arrayRemove('bob') }));
    await assertSucceeds(updateDoc(row(db('bob'), 'postA'), st('bob', { 토픽: '바다' })));
    await assertSucceeds(updateDoc(row(db('alice'), 'postB'), { 좋아요: arrayUnion('alice') }));
    await assertFails(updateDoc(row(db('bob'), 'postA'), { 좋아요: arrayUnion('alice') }));
    await assertFails(updateDoc(row(db('alice'), 'postB'), { 좋아요: arrayRemove('bob') }));
    await assertFails(updateDoc(row(db('alice'), 'postA'), { 좋아요: ['bob'] }));
    await assertFails(updateDoc(row(db('bob'), 'postA'), { 좋아요: arrayUnion('bob'), 본문: 'x' }));
  });
  test('댓글은 쓴 사람만 고친다', async () => {
    await assertSucceeds(updateDoc(row(db('bob'), 'cmtB-on-A'), st('bob', { 내용: '고침' })));
    await assertFails(updateDoc(row(db('alice'), 'cmtB-on-A'), st('alice', { 내용: '남이 고침' })));
    await assertFails(updateDoc(row(db('bob'), 'cmtB-on-A'), st('bob', { uid: 'alice' })));
  });
  test('글 지우기: 쓴 사람 · 주인 · 관리자 (멤버는 남의 글 거부)', async () => {
    await assertFails(deleteDoc(row(db('bob'), 'postA')));
    await assertSucceeds(deleteDoc(row(db('dave'), 'postB')));
    await assertSucceeds(deleteDoc(row(db('alice'), 'postA')));
  });
  test('댓글 지우기: 쓴 사람 · 주인 · 관리자', async () => {
    await assertFails(deleteDoc(row(db('bob'), 'cmtA-on-A')));
    await assertFails(deleteDoc(row(db('bob'), 'cmtA-on-B')));
    await assertSucceeds(deleteDoc(row(db('bob'), 'cmtB-on-A')));
    await assertSucceeds(deleteDoc(row(db('dave'), 'cmtA-on-B')));
    await assertSucceeds(deleteDoc(row(db('alice'), 'cmtA-on-A')));
  });
  test('글을 지우는 batch에서는 남의 댓글·사진도 같이 지운다 (연쇄 삭제)', async () => {
    const d = db('bob');
    const bad = writeBatch(d);
    bad.delete(row(d, 'cmtA-on-B'));
    bad.delete(photo(d, 'phA-on-B'));
    await assertFails(bad.commit());
    const b = writeBatch(d);
    b.delete(row(d, 'postB'));
    b.delete(row(d, 'cmtA-on-B'));
    b.delete(photo(d, 'phB'));
    b.delete(photo(d, 'phA-on-B'));
    await assertSucceeds(b.commit());
  });
  test('남의 글은 batch로도 못 지운다', async () => {
    const d = db('bob');
    const b = writeBatch(d);
    b.delete(row(d, 'postA'));
    b.delete(row(d, 'cmtA-on-A'));
    await assertFails(b.commit());
  });
  test('연쇄 삭제 10개 batch (글 1 + 남의 댓글 9)', async () => {
    await asAdmin(async d => { for (let i = 0; i < 9; i++) await setDoc(row(d, 'many' + i), { tab: '댓글', uid: 'alice', 글id: 'postB', 내용: String(i) }); });
    const d = db('bob');
    const b = writeBatch(d);
    b.delete(row(d, 'postB'));
    for (let i = 0; i < 9; i++) b.delete(row(d, 'many' + i));
    await assertSucceeds(b.commit());
    const b2 = writeBatch(d);
    b2.delete(row(d, 'cmtA-on-B'));
    b2.delete(photo(d, 'phA-on-B'));
    await assertSucceeds(b2.commit());
  });
  test('관리자가 남의 글·댓글 10개를 한 batch로 정리 (조회 한도 안)', async () => {
    await asAdmin(async d => { for (let i = 0; i < 10; i++) await setDoc(row(d, 'spam' + i), { tab: i % 2 ? '댓글' : '피드', uid: 'bob', 글id: 'postA', 본문: 'x', 좋아요: [] }); });
    const d = db('dave');
    const b = writeBatch(d);
    for (let i = 0; i < 10; i++) b.delete(row(d, 'spam' + i));
    await assertSucceeds(b.commit());
  });
  test('이미 없는 행·사진 지우기: 멤버는 통과(아무 일도 없음), 남은 거부', async () => {
    const d = db('bob');
    const b = writeBatch(d);
    b.delete(row(d, 'never-existed'));
    b.delete(photo(d, 'never-existed'));
    b.delete(row(d, 'cmtB-on-A'));
    await assertSucceeds(b.commit());
    await assertFails(deleteDoc(row(db('carol'), 'never-existed')));
    await assertFails(deleteDoc(photo(db('carol'), 'never-existed')));
    await assertFails(deleteDoc(row(db(null), 'never-existed')));
  });
});

describe('photos', () => {
  const rec = (uid, n = 1000) => ({ post: 'postB', uid, mime: 'image/jpeg', w: 10, h: 10, at: 'now', data: bytes(n) });
  test('남은 읽지도 올리지도 지우지도 못한다', async () => {
    for (const who of ['carol', null]) {
      const d = db(who);
      await assertFails(getDoc(photo(d, 'phA')));
      await assertFails(getDocs(collection(d, 'groups', G, 'photos')));
      await assertFails(setDoc(photo(d, 'new'), rec(who || 'x')));
      await assertFails(upPhoto(d, 'new', rec(who || 'x')));
      await assertFails(deleteDoc(photo(d, 'phA')));
    }
  });
  test('멤버는 읽고, 자기 uid로 올린다 · 자기 사진을 uid로 찾는다', async () => {
    const d = db('bob');
    await assertSucceeds(getDoc(photo(d, 'phA')));
    await assertSucceeds(upPhoto(d, 'new1', rec('bob')));
    await assertSucceeds(upPhoto(d, 'new2', rec('bob', 300000)));
    await assertSucceeds(getDocs(query(collection(d, 'groups', G, 'photos'), where('uid', '==', 'bob'))));
  });
  test('남의 uid · 너무 큰 사진 · Bytes가 아닌 data는 거부', async () => {
    const d = db('bob');
    await assertFails(upPhoto(d, 'n1', rec('alice')));
    await assertFails(upPhoto(d, 'n2', rec('bob', 300001)));
    await assertFails(upPhoto(d, 'n3', { ...rec('bob'), data: 'base64...' }));
    await assertFails(upPhoto(d, 'n4', { ...rec('bob'), post: null }));
  });
  test('사진은 고칠 수 없다', async () => {
    await assertFails(updateDoc(photo(db('bob'), 'phB'), { w: 2 }));
    await assertFails(setDoc(photo(db('bob'), 'phB'), rec('bob')));
    await assertFails(updateDoc(photo(db('alice'), 'phB'), { w: 2 }));
  });
  test('지우기: 올린 사람 · 주인 · 관리자 · 글이 없는 사진', async () => {
    await assertFails(deleteDoc(photo(db('bob'), 'phA')));
    await assertSucceeds(deleteDoc(photo(db('bob'), 'phB')));
    await assertSucceeds(deleteDoc(photo(db('alice'), 'phA-on-B')));
    await assertSucceeds(deleteDoc(photo(db('dave'), 'phA')));
    await assertSucceeds(deleteDoc(photo(db('bob'), 'orphan')));
  });
});

describe('혼자인 모임 지우기 (회원 탈퇴)', () => {
  test('혼자인 주인은 행 · 사진 · 초대 기록 · 모임을 10개씩 지운다', async () => {
    await asAdmin(async d => {
      await setDoc(doc(d, 'groups', 'solo'), { 이름: '혼자', kind: 'meetup', owner: 'erin', admins: [], memberUids: ['erin'], inviteCode: CODE, people: {} });
      for (let i = 0; i < 12; i++) await setDoc(doc(d, 'groups', 'solo', 'rows', 'r' + i), { tab: i % 3 ? '준비' : '피드', uid: 'erin', 할일: String(i), 좋아요: [] });
      await setDoc(doc(d, 'groups', 'solo', 'photos', 'p1'), { post: 'r0', uid: 'erin', data: bytes(5) });
      await setDoc(doc(d, 'groups', 'solo', 'joins', 'erin'), { code: CODE, at: 'x' });
    });
    const d = db('erin');
    const rows = await assertSucceeds(getDocs(collection(d, 'groups', 'solo', 'rows')));
    const refs = [doc(d, 'groups', 'solo', 'photos', 'p1'), ...rows.docs.map(x => x.ref), doc(d, 'groups', 'solo', 'joins', 'erin')];
    for (let i = 0; i < refs.length; i += 10) {
      const b = writeBatch(d);
      refs.slice(i, i + 10).forEach(r => b.delete(r));
      await assertSucceeds(b.commit());
    }
    await assertSucceeds(deleteDoc(doc(d, 'groups', 'solo')));
  });
});

/* ═══════════ 2단계: 모임 기능 (공지 · 투표 · 참석 · 공유함 · 회비) · 다음 일정 요약 · 행사 ═══════════ */
const later = () => Date.now() + 7 * 864e5;
// 에뮬레이터의 request.time 은 밀리초 단위라, 바로 앞 쓰기와 같은 밀리초에 걸리면 그 쓰기의 시각이 ‘지금’으로 통과함
const tick = () => new Promise(r => setTimeout(r, 20));
// 지어낸 시각이 거절되는지 볼 때는 1분 전 시각으로: Timestamp.now() 는 서버 시각과 같은 밀리초에 걸리면 통과함
const madeUp = () => Timestamp.fromMillis(Date.now() - 6e4);
const poll = (extra = {}) => ({ tab: '투표', uid: 'bob', 질문: '언제 볼까요', 종류: '선택', 선택지: ['A', 'B', 'C'], 복수: '', 익명: '', 마감: '', 진행: '열림', 표: {}, ...extra });
describe('공지 (주인·관리자만 쓰고, 읽음은 자기 칸만)', () => {
  beforeEach(async () => {
    await asAdmin(d => setDoc(row(d, 'note1'), { tab: '공지', uid: 'alice', 제목: '안내', 본문: '첫 줄', 고정: '예', 읽음: {} }));
  });
  test('주인·관리자는 만들고 고치고 지운다', async () => {
    await assertSucceeds(setDoc(row(db('alice'), 'n2'), st('alice', { tab: '공지', uid: 'alice', 제목: '새 공지', 읽음: {} })));
    await assertSucceeds(setDoc(row(db('dave'), 'n3'), st('dave', { tab: '공지', uid: 'dave', 제목: '관리자 공지' })));
    await assertSucceeds(updateDoc(row(db('dave'), 'note1'), st('dave', { 제목: '고친 안내', 고정: '' })));
    await assertSucceeds(deleteDoc(row(db('dave'), 'n3')));
    await assertSucceeds(deleteDoc(row(db('alice'), 'note1')));
  });
  test('멤버는 공지를 만들거나 고치거나 지우지 못한다 · 남은 읽지도 못한다', async () => {
    await assertFails(setDoc(row(db('bob'), 'n4'), st('bob', { tab: '공지', uid: 'bob', 제목: '멤버 공지' })));
    await assertFails(updateDoc(row(db('bob'), 'note1'), st('bob', { 제목: '멤버가 고침' })));
    await assertFails(deleteDoc(row(db('bob'), 'note1')));
    await assertFails(getDoc(row(db('carol'), 'note1')));
    await assertSucceeds(getDoc(row(db('bob'), 'note1')));
  });
  test('읽음: 누구나 자기 키에 서버 시각만 넣는다', async () => {
    await assertSucceeds(updateDoc(row(db('bob'), 'note1'), new FieldPath('읽음', 'bob'), serverTimestamp()));
    await assertSucceeds(updateDoc(row(db('alice'), 'note1'), new FieldPath('읽음', 'alice'), serverTimestamp()));
    const r = (await getDoc(row(db('bob'), 'note1'))).data().읽음;
    if (!r.bob || !r.alice) throw new Error('두 사람의 읽음이 모두 남아야 함');
  });
  test('읽음: 남의 키 · 지어낸 시각 · 다른 칸 같이 바꾸기 · 남의 읽음 지우기 · 만들 때 채우기는 거부', async () => {
    await asAdmin(d => updateDoc(row(d, 'note1'), new FieldPath('읽음', 'dave'), new Date()));
    await assertFails(updateDoc(row(db('bob'), 'note1'), new FieldPath('읽음', 'alice'), serverTimestamp()));
    await assertFails(updateDoc(row(db('bob'), 'note1'), new FieldPath('읽음', 'bob'), new Date(2020, 0, 1)));
    await assertFails(updateDoc(row(db('bob'), 'note1'), new FieldPath('읽음', 'bob'), serverTimestamp(), '제목', 'x'));
    await assertFails(updateDoc(row(db('bob'), 'note1'), new FieldPath('읽음', 'dave'), deleteField()));
    await assertFails(updateDoc(row(db('alice'), 'note1'), new FieldPath('읽음', 'dave'), deleteField())); // 주인도 남의 읽음은 못 지움
    await assertFails(setDoc(row(db('alice'), 'n5'), st('alice', { tab: '공지', uid: 'alice', 제목: 'x', 읽음: { bob: 1 } })));
  });
  test('두 사람이 동시에 읽어도 서로의 읽음이 지워지지 않는다', async () => {
    await Promise.all(['bob', 'dave', 'alice'].map(u => updateDoc(row(db(u), 'note1'), new FieldPath('읽음', u), serverTimestamp())));
    const r = (await getDoc(row(db('bob'), 'note1'))).data().읽음;
    if (Object.keys(r).sort().join() !== 'alice,bob,dave') throw new Error(`읽음 ${Object.keys(r)}`);
  });
});

describe('투표 (자기 표만 · 마감 · 닫기)', () => {
  beforeEach(async () => {
    await asAdmin(async d => {
      await setDoc(row(d, 'pollA'), poll());
      await setDoc(row(d, 'pollD'), poll({ 종류: '날짜', 선택지: ['2027-04-10', '2027-04-17 18:30'] }));
      await setDoc(row(d, 'pollM'), poll({ 복수: '예' }));
      await setDoc(row(d, 'pollPast'), poll({ 마감: Date.now() - 60000 }));
      await setDoc(row(d, 'pollLater'), poll({ 마감: later() }));
      await setDoc(row(d, 'pollShut'), poll({ 진행: '닫힘' }));
    });
  });
  const vote = (who, id, v) => updateDoc(row(db(who), id), new FieldPath('표', who), v);
  test('멤버는 투표를 만든다 (자기 uid, 표는 빈 채로) · 선택지가 없거나 표를 채우면 거부', async () => {
    await assertSucceeds(setDoc(row(db('bob'), 'p1'), st('bob', poll())));
    await assertFails(setDoc(row(db('bob'), 'p2'), st('bob', poll({ uid: 'alice' }))));
    await assertFails(setDoc(row(db('bob'), 'p3'), st('bob', poll({ 표: { alice: ['A'] } }))));
    await assertFails(setDoc(row(db('bob'), 'p4'), st('bob', poll({ 선택지: [] }))));
    await assertFails(setDoc(row(db('bob'), 'p5'), st('bob', poll({ 마감: '내일' }))));
    await assertFails(setDoc(row(db('carol'), 'p6'), st('carol', poll({ uid: 'carol' }))));
  });
  test('자기 표: 넣고 · 바꾸고 · 지운다 (마감 전이면 마감이 있어도)', async () => {
    await assertSucceeds(vote('alice', 'pollA', ['B']));
    await assertSucceeds(vote('alice', 'pollA', ['C']));
    await assertSucceeds(vote('alice', 'pollA', deleteField()));
    await assertSucceeds(vote('dave', 'pollD', ['2027-04-10', '2027-04-17 18:30']));
    await assertSucceeds(vote('dave', 'pollM', ['A', 'C']));
    await assertSucceeds(vote('bob', 'pollLater', ['A']));
  });
  test('남의 표 · 선택지에 없는 값 · 하나만 고르는 투표에 여러 개 · 겹친 값 · 다른 칸 같이 바꾸기는 거부', async () => {
    await assertFails(updateDoc(row(db('bob'), 'pollA'), new FieldPath('표', 'alice'), ['A']));
    await assertFails(vote('bob', 'pollA', ['Z']));
    await assertFails(vote('bob', 'pollA', ['A', 'B']));
    await assertFails(vote('bob', 'pollM', ['A', 'A']));
    await assertFails(vote('bob', 'pollA', 'A'));
    await assertFails(updateDoc(row(db('bob'), 'pollA'), new FieldPath('표', 'bob'), ['A'], '질문', '바꿈'));
    await assertFails(updateDoc(row(db('carol'), 'pollA'), new FieldPath('표', 'carol'), ['A']));
  });
  test('마감이 지났거나 닫힌 투표에는 표를 넣지도 지우지도 못한다', async () => {
    await assertFails(vote('alice', 'pollPast', ['A']));
    await assertFails(vote('alice', 'pollShut', ['A']));
    await asAdmin(d => updateDoc(row(d, 'pollShut'), new FieldPath('표', 'alice'), ['A']));
    await assertFails(vote('alice', 'pollShut', deleteField()));
  });
  test('두 사람이 동시에 투표해도 서로의 표가 지워지지 않는다', async () => {
    await Promise.all([vote('alice', 'pollM', ['A']), vote('bob', 'pollM', ['B', 'C']), vote('dave', 'pollM', ['C'])]);
    const t = (await getDoc(row(db('bob'), 'pollM'))).data().표;
    const got = Object.keys(t).sort().map(k => `${k}:${t[k].join('+')}`).join(',');
    if (got !== 'alice:A,bob:B+C,dave:C') throw new Error(got);
  });
  test('만든 사람 · 주인 · 관리자는 닫고 다시 열고 고치고 지운다 (표는 못 건드림)', async () => {
    await assertSucceeds(updateDoc(row(db('bob'), 'pollA'), st('bob', { 진행: '닫힘', 결정: 'B' })));
    await assertSucceeds(updateDoc(row(db('dave'), 'pollA'), st('dave', { 진행: '열림' })));
    await assertSucceeds(updateDoc(row(db('alice'), 'pollA'), st('alice', { 마감: later(), 질문: '언제 만날까요' })));
    await assertFails(updateDoc(row(db('alice'), 'pollA'), st('alice', { 표: { alice: ['A'], bob: ['B'] } })));
    await assertFails(updateDoc(row(db('bob'), 'pollA'), st('bob', { uid: 'alice' })));
    await assertFails(updateDoc(row(db('bob'), 'pollA'), st('bob', { 진행: '끝' })));
    await assertSucceeds(deleteDoc(row(db('bob'), 'pollLater')));
    await assertSucceeds(deleteDoc(row(db('dave'), 'pollPast')));
  });
  test('다른 멤버는 남의 투표를 닫거나 고치거나 지우지 못한다', async () => {
    await asAdmin(d => setDoc(row(d, 'pollAlice'), poll({ uid: 'alice' })));
    await assertFails(updateDoc(row(db('bob'), 'pollAlice'), st('bob', { 진행: '닫힘' })));
    await assertFails(updateDoc(row(db('bob'), 'pollAlice'), st('bob', { 질문: 'x' })));
    await assertFails(deleteDoc(row(db('bob'), 'pollAlice')));
  });
  test('날짜로 정하기: 일정 만들기 + 투표 닫기 + 모임의 다음 일정 요약을 한 batch로 (관리자)', async () => {
    const d = db('dave');
    const b = writeBatch(d);
    b.set(row(d, 'plan-decided'), st('dave', { tab: '일정', 날짜: '2027-04-17', 시간: '18:30', 제목: '4월 모임' }));
    b.update(row(d, 'pollD'), st('dave', { 진행: '닫힘', 결정: '2027-04-17 18:30' }));
    b.update(group(d), { next: { date: '2027-04-17', time: '18:30', title: '4월 모임' } });
    await assertSucceeds(b.commit());
  });
});

describe('참석 (사람마다 행 하나, 자기 것만)', () => {
  const rsvp = (who, ev, 답, extra = {}) => ({ tab: '참석', uid: who, 일정id: ev, 답, 메모: '', ...extra });
  test('자기 응답을 만들고 바꾸고 지운다 (id = rsvp-<일정id>-<uid>)', async () => {
    await assertSucceeds(setDoc(row(db('bob'), 'rsvp-plan1-bob'), st('bob', rsvp('bob', 'plan1', '참석'))));
    await assertSucceeds(setDoc(row(db('bob'), 'rsvp-plan1-bob'), st('bob', rsvp('bob', 'plan1', '미정', { 메모: '조금 늦어요' }))));
    await assertSucceeds(updateDoc(row(db('bob'), 'rsvp-plan1-bob'), st('bob', { 답: '불참' })));
    await assertSucceeds(setDoc(row(db('alice'), 'rsvp-g-alice'), st('alice', rsvp('alice', 'g', '참석'))));
    await assertSucceeds(deleteDoc(row(db('bob'), 'rsvp-plan1-bob')));
  });
  test('남의 응답 · 다른 id · 모르는 답 · 긴 메모는 거부', async () => {
    await assertFails(setDoc(row(db('bob'), 'rsvp-plan1-alice'), st('bob', rsvp('alice', 'plan1', '참석'))));
    await assertFails(setDoc(row(db('bob'), 'rsvp-plan1-alice'), st('bob', rsvp('bob', 'plan1', '참석'))));
    await assertFails(setDoc(row(db('bob'), 'whatever'), st('bob', rsvp('bob', 'plan1', '참석'))));
    await assertFails(setDoc(row(db('bob'), 'rsvp-plan1-bob'), st('bob', rsvp('bob', 'plan1', '아마'))));
    await assertFails(setDoc(row(db('bob'), 'rsvp-plan1-bob'), st('bob', rsvp('bob', 'plan1', '참석', { 메모: 'x'.repeat(61) }))));
    await asAdmin(d => setDoc(row(d, 'rsvp-plan1-alice'), rsvp('alice', 'plan1', '참석')));
    await assertFails(updateDoc(row(db('bob'), 'rsvp-plan1-alice'), st('bob', { 답: '불참' })));
    await assertFails(updateDoc(row(db('bob'), 'rsvp-plan1-alice'), st('bob', { uid: 'bob' })));
    await assertFails(deleteDoc(row(db('bob'), 'rsvp-plan1-alice')));
    await assertFails(setDoc(row(db('carol'), 'rsvp-plan1-carol'), st('carol', rsvp('carol', 'plan1', '참석'))));
  });
  test('두 사람이 동시에 답해도 서로의 응답이 남는다', async () => {
    await Promise.all(['alice', 'bob', 'dave'].map((u, i) => setDoc(row(db(u), `rsvp-plan1-${u}`), st(u, rsvp(u, 'plan1', ['참석', '불참', '미정'][i])))));
    const all = await getDocs(query(collection(db('bob'), 'groups', G, 'rows'), where('tab', '==', '참석')));
    if (all.size !== 3) throw new Error(`응답 ${all.size}개`);
  });
  test('일정을 지우는 batch에서는 남의 응답도 같이 지운다 · 일정이 남아 있으면 거부', async () => {
    await asAdmin(async d => { for (const u of ['alice', 'dave']) await setDoc(row(d, `rsvp-plan1-${u}`), rsvp(u, 'plan1', '참석')); });
    const d = db('bob');
    await assertFails(deleteDoc(row(d, 'rsvp-plan1-alice')));
    const b = writeBatch(d);
    b.delete(row(d, 'plan1'));
    b.delete(row(d, 'rsvp-plan1-alice'));
    b.delete(row(d, 'rsvp-plan1-dave'));
    await assertSucceeds(b.commit());
  });
  test('주인·관리자는 응답을 정리(지우기)할 수 있지만 고치지는 못한다', async () => {
    await asAdmin(d => setDoc(row(d, 'rsvp-plan1-bob'), rsvp('bob', 'plan1', '참석')));
    await assertFails(updateDoc(row(db('dave'), 'rsvp-plan1-bob'), st('dave', { 답: '불참' })));
    await assertSucceeds(deleteDoc(row(db('dave'), 'rsvp-plan1-bob')));
  });
});

describe('공유함 (누구나 추가, 쓴 사람·관리자가 고치고 지움, 링크는 http(s)만)', () => {
  const item = (who, extra = {}) => ({ tab: '공유', uid: who, 종류: '링크', 제목: '예약 페이지', 링크: 'https://example.com/r', ...extra });
  beforeEach(async () => { await asAdmin(d => setDoc(row(d, 'shareA'), item('alice', { 종류: '계좌', 링크: '', 은행: '예시은행', 계좌번호: '000-00' }))); });
  test('멤버는 링크·메모·장소·계좌를 추가한다', async () => {
    await assertSucceeds(setDoc(row(db('bob'), 's1'), st('bob', item('bob'))));
    await assertSucceeds(setDoc(row(db('bob'), 's2'), st('bob', item('bob', { 종류: '링크', 링크: 'http://example.com' }))));
    await assertSucceeds(setDoc(row(db('bob'), 's3'), st('bob', item('bob', { 종류: '장소', 링크: '', 주소: '역 앞' }))));
    await assertSucceeds(setDoc(row(db('bob'), 's4'), st('bob', item('bob', { 종류: '메모', 링크: '' }))));
  });
  test('http(s)가 아닌 링크 · 남의 uid 로 추가 · 남이 만들기는 거부', async () => {
    await assertFails(setDoc(row(db('bob'), 'x1'), st('bob', item('bob', { 링크: 'javascript:alert(1)' }))));
    await assertFails(setDoc(row(db('bob'), 'x2'), st('bob', item('bob', { 링크: 'data:text/html,hi' }))));
    await assertFails(setDoc(row(db('bob'), 'x3'), st('bob', item('bob', { 링크: 'https://exa mple.com' }))));
    await assertFails(setDoc(row(db('bob'), 'x4'), st('bob', item('alice'))));
    await assertFails(setDoc(row(db('carol'), 'x5'), st('carol', item('carol'))));
  });
  test('쓴 사람 · 관리자는 고치고 지운다, 다른 멤버는 못 한다', async () => {
    await assertSucceeds(updateDoc(row(db('alice'), 'shareA'), st('alice', { 제목: '회비 계좌' })));
    await assertSucceeds(updateDoc(row(db('dave'), 'shareA'), st('dave', { 메모: '관리자가 고침' })));
    await assertFails(updateDoc(row(db('bob'), 'shareA'), st('bob', { 제목: '남이 고침' })));
    await assertFails(updateDoc(row(db('alice'), 'shareA'), st('alice', { uid: 'bob' })));
    await assertFails(updateDoc(row(db('alice'), 'shareA'), st('alice', { 종류: '링크', 링크: 'javascript:x' })));
    await assertFails(deleteDoc(row(db('bob'), 'shareA')));
    await assertSucceeds(deleteDoc(row(db('dave'), 'shareA')));
  });
});

describe('회비 장부 (주인·관리자만 쓰고, 멤버는 읽기만)', () => {
  const ent = { tab: '회비', 구분: '입금', 이름: 'Bob', 금액: 10000, 날짜: '2027-03-01', 메모: '' };
  test('주인·관리자는 만들고 고치고 지운다 · 멤버는 읽는다', async () => {
    await assertSucceeds(setDoc(row(db('alice'), 'dues1'), st('alice', ent)));
    await assertSucceeds(setDoc(row(db('dave'), 'dues2'), st('dave', { ...ent, 구분: '지출', 이름: '', 항목: '케이크', 메모: '영수증 사진은 단톡' })));
    await assertSucceeds(updateDoc(row(db('dave'), 'dues1'), st('dave', { 금액: 20000 })));
    await assertSucceeds(getDoc(row(db('bob'), 'dues1')));
    await assertSucceeds(deleteDoc(row(db('alice'), 'dues2')));
  });
  test('멤버는 만들거나 고치거나 지우지 못하고, 남은 읽지 못한다', async () => {
    await asAdmin(d => setDoc(row(d, 'dues1'), ent));
    await assertFails(setDoc(row(db('bob'), 'dues3'), st('bob', ent)));
    await assertFails(updateDoc(row(db('bob'), 'dues1'), st('bob', { 금액: 1 })));
    await assertFails(deleteDoc(row(db('bob'), 'dues1')));
    await assertFails(getDoc(row(db('carol'), 'dues1')));
  });
});

describe('일반 행에 표 · 읽음 칸을 몰래 붙이지 못함', () => {
  test('일정 · 비용에 표 · 읽음을 넣으면 거부', async () => {
    await assertFails(setDoc(row(db('bob'), 'pz'), st('bob', { tab: '일정', 제목: 'x', 표: { bob: ['x'] } })));
    await assertFails(updateDoc(row(db('bob'), 'plan1'), st('bob', { 읽음: { bob: 1 } })));
    await assertSucceeds(updateDoc(row(db('bob'), 'plan1'), st('bob', { 제목: '그대로 됨' })));
  });
});

describe('모임의 다음 일정 요약 (next)', () => {
  test('멤버 · 관리자 · 주인은 모양이 맞는 요약을 쓰고 지운다', async () => {
    await assertSucceeds(updateDoc(group(db('bob')), { next: { date: '2027-04-17', time: '18:30', title: '4월 모임' } }));
    await assertSucceeds(updateDoc(group(db('dave')), { next: { date: '2027-04-18', time: '', title: '' } }));
    await assertSucceeds(updateDoc(group(db('alice')), { next: null }));
    await assertSucceeds(updateDoc(group(db('bob')), { next: deleteField() }));
  });
  test('모양이 틀린 요약은 거부 (날짜 모양 · 모르는 칸 · 긴 제목 · 시간 모양 · 글자)', async () => {
    await assertFails(updateDoc(group(db('bob')), { next: { date: '4월 17일', time: '', title: 'x' } }));
    await assertFails(updateDoc(group(db('bob')), { next: { date: '2027-04-17', time: '', title: 'x', uid: 'bob' } }));
    await assertFails(updateDoc(group(db('bob')), { next: { date: '2027-04-17', time: '', title: 'x'.repeat(81) } }));
    await assertFails(updateDoc(group(db('bob')), { next: { date: '2027-04-17', time: '저녁', title: 'x' } }));
    await assertFails(updateDoc(group(db('alice')), { next: '2027-04-17' }));
    await assertFails(updateDoc(group(db('carol')), { next: null }));
  });
  test('만들 때도 같은 검사', async () => {
    const base = { 이름: '새 모임', kind: 'meetup', modules: ['plan'], owner: 'carol', admins: [], memberUids: ['carol'], inviteCode: CODE2, people: {} };
    await assertSucceeds(setDoc(group(db('carol'), 'n-ok'), { ...base, next: null }));
    await assertFails(setDoc(group(db('carol'), 'n-bad'), { ...base, next: { date: 'x' } }));
  });
});

describe('행사(event) 종류', () => {
  test('행사 모임을 만든다 · 만든 뒤 종류는 못 바꾼다', async () => {
    const base = { 이름: '생일 파티', kind: 'event', modules: ['notice', 'rsvp', 'plan', 'feed', 'money', 'prep'], owner: 'carol', admins: [], memberUids: ['carol'], inviteCode: CODE2, people: {} };
    await assertSucceeds(setDoc(group(db('carol'), 'ev1'), base));
    await assertFails(updateDoc(group(db('carol'), 'ev1'), { kind: 'meetup' }));
    await assertFails(setDoc(group(db('carol'), 'ev2'), { ...base, kind: 'evnt' }));
  });
});

/* ══════════════════ 3단계: 친구 ══════════════════
 * 원칙: "B 가 A 의 것에 X" 는 늘 exists(/users/A/friends/B) — A 만 고치는 A 의 목록.
 * 아래에서 alice(모임 G 의 주인)는 carol 을 친구로 둠(users/alice/friends/carol). erin 은 누구의 친구도 아님. */
const sha = s => createHash('sha256').update(s).digest('hex');
const PASS = 'secret12';
const HASH = sha(`${G}:${PASS}`);
const me2 = (name, photo = '') => ({ name, photo, at: serverTimestamp() });
const uref = (d, ...p) => doc(d, 'users', ...p);
const listAlice = (who = 'carol') => asAdmin(d => setDoc(uref(d, 'alice', 'friends', who), { name: who, photo: '', at: Timestamp.now() }));

describe('친구: 공개 프로필 (profiles)', () => {
  test('로그인한 사람은 uid 로 이름·사진을 보지만 목록은 못 봄 · 비로그인은 못 봄', async () => {
    await assertSucceeds(setDoc(doc(db('alice'), 'profiles', 'alice'), { name: 'Alice', photo: 'https://example.com/a.png' }));
    await assertSucceeds(getDoc(doc(db('erin'), 'profiles', 'alice')));
    await assertFails(getDocs(collection(db('erin'), 'profiles')));
    await assertFails(getDocs(query(collection(db('erin'), 'profiles'), where('name', '==', 'Alice'))));
    await assertFails(getDoc(doc(db(null), 'profiles', 'alice')));
  });
  test('본인만 쓰고 지움 · 모양이 틀리면 거부', async () => {
    await assertFails(setDoc(doc(db('bob'), 'profiles', 'alice'), { name: '가짜', photo: '' }));
    await assertFails(setDoc(doc(db('alice'), 'profiles', 'alice'), { name: 'Alice', photo: '', email: 'a@x' }));
    await assertFails(setDoc(doc(db('alice'), 'profiles', 'alice'), { name: 'x'.repeat(21), photo: '' }));
    await assertFails(setDoc(doc(db('alice'), 'profiles', 'alice'), { name: '', photo: '' }));
    await assertFails(setDoc(doc(db('alice'), 'profiles', 'alice'), { name: 'Alice', photo: 'javascript:alert(1)' }));
    await assertSucceeds(setDoc(doc(db('alice'), 'profiles', 'alice'), { name: 'Alice', photo: '' }));
    await assertFails(deleteDoc(doc(db('bob'), 'profiles', 'alice')));
    await assertSucceeds(deleteDoc(doc(db('alice'), 'profiles', 'alice')));
  });
});

describe('친구: 친구 코드 (friendCodes)', () => {
  const code = 'Abc_def-1234';
  test('자기 코드만 만들고, 코드를 알면 찾지만 목록은 못 봄', async () => {
    await assertSucceeds(setDoc(doc(db('alice'), 'friendCodes', code), { uid: 'alice' }));
    await assertSucceeds(getDoc(doc(db('erin'), 'friendCodes', code)));
    await assertFails(getDocs(collection(db('erin'), 'friendCodes')));
    await assertFails(getDocs(query(collection(db('erin'), 'friendCodes'), where('uid', '==', 'alice'))));
    await assertFails(getDoc(doc(db(null), 'friendCodes', code)));
  });
  test('남의 uid · 짧은 코드 · 이상한 글자 · 다른 칸 · 남의 코드 덮어쓰기 · 고치기는 거부', async () => {
    await assertFails(setDoc(doc(db('erin'), 'friendCodes', 'erin-code-1'), { uid: 'alice' }));
    await assertFails(setDoc(doc(db('erin'), 'friendCodes', 'short1234'), { uid: 'erin' })); // 9자
    await assertFails(setDoc(doc(db('erin'), 'friendCodes', 'bad.code.12'), { uid: 'erin' }));
    await assertFails(setDoc(doc(db('erin'), 'friendCodes', 'erin-code-2'), { uid: 'erin', name: 'E' }));
    await asAdmin(d => setDoc(doc(d, 'friendCodes', code), { uid: 'alice' }));
    await assertFails(setDoc(doc(db('erin'), 'friendCodes', code), { uid: 'erin' }));
    await assertFails(updateDoc(doc(db('alice'), 'friendCodes', code), { uid: 'alice' }));
  });
  test('자기 코드만 지움 (새로 만들기)', async () => {
    await asAdmin(d => setDoc(doc(d, 'friendCodes', code), { uid: 'alice' }));
    await assertFails(deleteDoc(doc(db('erin'), 'friendCodes', code)));
    const d = db('alice');
    const b = writeBatch(d);
    b.delete(doc(d, 'friendCodes', code));
    b.set(doc(d, 'friendCodes', 'New_code-5678'), { uid: 'alice' });
    b.set(uref(d, 'alice'), { friendCode: 'New_code-5678' }, { merge: true });
    await assertSucceeds(b.commit());
  });
});

describe('친구: 요청 (users/{받는 사람}/requests/{보낸 사람})', () => {
  test('보낸 사람만 자기 이름으로 만들고(서버 시각), 받는 사람이 목록을 봄', async () => {
    await assertSucceeds(setDoc(uref(db('carol'), 'bob', 'requests', 'carol'), me2('Carol')));
    await assertSucceeds(getDocs(collection(db('bob'), 'users', 'bob', 'requests')));
    await assertSucceeds(getDoc(uref(db('carol'), 'bob', 'requests', 'carol'))); // 보낸 사람은 자기 요청을 봄
    await assertFails(getDocs(collection(db('carol'), 'users', 'bob', 'requests')));
    await assertFails(getDoc(uref(db('erin'), 'bob', 'requests', 'carol')));
  });
  test('남인 척 · 자기에게 · 시각 꾸미기 · 다른 칸 · 고치기는 거부', async () => {
    await assertFails(setDoc(uref(db('carol'), 'bob', 'requests', 'erin'), me2('Erin')));
    await assertFails(setDoc(uref(db('carol'), 'carol', 'requests', 'carol'), me2('Carol')));
    await assertFails(setDoc(uref(db('carol'), 'bob', 'requests', 'carol'), { name: 'Carol', photo: '', at: madeUp() }));
    await assertFails(setDoc(uref(db('carol'), 'bob', 'requests', 'carol'), { ...me2('Carol'), admin: true }));
    await assertFails(setDoc(uref(db(null), 'bob', 'requests', 'carol'), me2('Carol')));
    await asAdmin(d => setDoc(uref(d, 'bob', 'requests', 'carol'), { name: 'Carol', photo: '', at: Timestamp.now() }));
    await assertFails(setDoc(uref(db('carol'), 'bob', 'requests', 'carol'), me2('Carol 2')));
  });
  test('받는 사람(거절)과 보낸 사람(취소)만 지움', async () => {
    await asAdmin(d => setDoc(uref(d, 'bob', 'requests', 'carol'), { name: 'Carol', photo: '', at: Timestamp.now() }));
    await assertFails(deleteDoc(uref(db('erin'), 'bob', 'requests', 'carol')));
    await assertSucceeds(deleteDoc(uref(db('carol'), 'bob', 'requests', 'carol')));
    await asAdmin(d => setDoc(uref(d, 'bob', 'requests', 'carol'), { name: 'Carol', photo: '', at: Timestamp.now() }));
    await assertSucceeds(deleteDoc(uref(db('bob'), 'bob', 'requests', 'carol')));
  });
});

describe('친구: 수락 · 친구 목록 (users/{uid}/friends/{fid})', () => {
  const accept = (me, from, { withReq = true } = {}) => {
    const d = db(me);
    const b = writeBatch(d);
    b.set(uref(d, me, 'friends', from), me2(from));
    b.set(uref(d, from, 'friends', me), me2(me));
    if (withReq) b.delete(uref(d, me, 'requests', from));
    return b.commit();
  };
  test('수락은 한 batch: 내 목록 + 상대 목록의 나 + 요청 지우기 (요청이 있을 때만)', async () => {
    await asAdmin(d => setDoc(uref(d, 'bob', 'requests', 'carol'), { name: 'Carol', photo: '', at: Timestamp.now() }));
    await assertSucceeds(accept('bob', 'carol'));
    await assertSucceeds(getDocs(collection(db('carol'), 'users', 'carol', 'friends')));
    const req = await asAdmin(async d => (await getDoc(uref(d, 'bob', 'requests', 'carol'))).exists());
    if (req) throw new Error('수락하면 요청이 지워져야 함');
  });
  test('요청 없이 수락(상대 목록에 나를 넣기)은 거부', async () => {
    await assertFails(accept('bob', 'carol', { withReq: false }));
    await assertFails(setDoc(uref(db('erin'), 'bob', 'friends', 'erin'), me2('Erin')));
  });
  test('남의 목록에는 그 사람이 나에게 보낸 요청이 있을 때만 나를 넣음 (다른 사람·다른 방향은 거부)', async () => {
    await asAdmin(d => setDoc(uref(d, 'erin', 'requests', 'bob'), { name: 'Bob', photo: '', at: Timestamp.now() })); // bob → erin
    await assertFails(setDoc(uref(db('erin'), 'carol', 'friends', 'erin'), me2('Erin'))); // carol 은 요청하지 않음
    await assertFails(setDoc(uref(db('carol'), 'bob', 'friends', 'carol'), me2('Carol'))); // 요청은 erin 에게 간 것
    await assertFails(setDoc(uref(db('erin'), 'bob', 'friends', 'carol'), me2('Carol'))); // 남의 항목
    await assertSucceeds(setDoc(uref(db('erin'), 'bob', 'friends', 'erin'), me2('Erin')));
  });
  test('내 목록은 마음대로 넣고 빼지만, 남의 목록은 읽지 못함 · 모양 검사', async () => {
    await assertSucceeds(setDoc(uref(db('alice'), 'alice', 'friends', 'erin'), me2('Erin')));
    await assertFails(setDoc(uref(db('alice'), 'alice', 'friends', 'alice'), me2('Alice')));
    await assertFails(setDoc(uref(db('alice'), 'alice', 'friends', 'erin'), { name: 'Erin', photo: '', at: madeUp() }));
    await assertFails(getDocs(collection(db('erin'), 'users', 'alice', 'friends')));
    await assertFails(getDoc(uref(db('erin'), 'alice', 'friends', 'erin')));
    await assertSucceeds(deleteDoc(uref(db('alice'), 'alice', 'friends', 'erin')));
  });
  test('친구 끊기: 내 항목과 상대 목록의 내 항목을 지움, 남의 관계는 못 지움', async () => {
    await listAlice('carol');
    await asAdmin(d => setDoc(uref(d, 'carol', 'friends', 'alice'), { name: 'Alice', photo: '', at: Timestamp.now() }));
    await assertFails(deleteDoc(uref(db('erin'), 'alice', 'friends', 'carol')));
    const d = db('carol');
    const b = writeBatch(d);
    b.delete(uref(d, 'carol', 'friends', 'alice'));
    b.delete(uref(d, 'alice', 'friends', 'carol'));
    await assertSucceeds(b.commit());
  });
});

describe('친구: 받은 초대 (users/{받는 사람}/inbox/{모임})', () => {
  const inv = (from, extra = {}) => ({ groupName: '세부', kind: 'trip', fromUid: from, fromName: from, code: CODE, at: serverTimestamp(), ...extra });
  beforeEach(async () => {
    await asAdmin(async d => {
      await setDoc(uref(d, 'carol', 'friends', 'alice'), { name: 'Alice', photo: '', at: Timestamp.now() });
      await setDoc(uref(d, 'carol', 'friends', 'erin'), { name: 'Erin', photo: '', at: Timestamp.now() });
    });
  });
  test('받는 사람이 나를 친구로 두고, 내가 멤버이고, 지금 초대 코드면 보냄', async () => {
    await assertSucceeds(setDoc(uref(db('alice'), 'carol', 'inbox', G), inv('alice')));
    await assertSucceeds(setDoc(uref(db('alice'), 'carol', 'inbox', G), inv('alice'))); // 다시 보내기
    await assertSucceeds(getDocs(collection(db('carol'), 'users', 'carol', 'inbox')));
  });
  test('받는 사람의 친구 목록에 없음 · 멤버 아님 · 틀린/옛 코드 · 남인 척 · 종류 틀림은 거부', async () => {
    await assertFails(setDoc(uref(db('bob'), 'carol', 'inbox', G), inv('bob'))); // carol 은 bob 을 친구로 두지 않음
    await assertFails(setDoc(uref(db('erin'), 'carol', 'inbox', G), inv('erin'))); // erin 은 모임 멤버가 아님
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', G), inv('alice', { code: CODE2 })));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', G), inv('alice', { fromUid: 'dave' })));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', G), inv('alice', { kind: 'meetup' })));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', 'no-such-group'), inv('alice')));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', G), { ...inv('alice'), at: madeUp() }));
    await assertFails(setDoc(uref(db('carol'), 'carol', 'inbox', G), inv('carol')));
  });
  test('받는 사람만 읽고, 받는 사람(거절·참여 뒤)과 보낸 사람만 지움', async () => {
    await assertSucceeds(setDoc(uref(db('alice'), 'carol', 'inbox', G), inv('alice')));
    await assertFails(getDoc(uref(db('alice'), 'carol', 'inbox', G)));
    await assertFails(deleteDoc(uref(db('erin'), 'carol', 'inbox', G)));
    await assertSucceeds(deleteDoc(uref(db('carol'), 'carol', 'inbox', G)));
    await assertSucceeds(setDoc(uref(db('alice'), 'carol', 'inbox', G), inv('alice')));
    await assertSucceeds(deleteDoc(uref(db('alice'), 'carol', 'inbox', G)));
  });
});

describe('친구: 친구에게 보이는 모임 카드 (users/{주인}/cards/{모임})', () => {
  const card = (extra = {}) => ({ name: '세부', kind: 'trip', date: '2027-03-01', next: null, memberCount: 3, mode: 'password', at: serverTimestamp(), ...extra });
  test('모임의 주인만 자기 아래에 씀 (모양 검사)', async () => {
    await assertSucceeds(setDoc(uref(db('alice'), 'alice', 'cards', G), card()));
    await assertSucceeds(setDoc(uref(db('alice'), 'alice', 'cards', G), card({ mode: 'approval', next: { date: '2027-03-02', time: '', title: 'x' } })));
    await assertFails(setDoc(uref(db('dave'), 'dave', 'cards', G), card())); // 관리자도 자기 아래에는 못 씀 (주인 아님)
    await assertFails(setDoc(uref(db('bob'), 'alice', 'cards', G), card()));
    await assertFails(setDoc(uref(db('alice'), 'alice', 'cards', G), card({ mode: 'off' })));
    await assertFails(setDoc(uref(db('alice'), 'alice', 'cards', G), card({ memberCount: 0 })));
    await assertFails(setDoc(uref(db('alice'), 'alice', 'cards', G), card({ passHash: HASH })));
    await assertFails(setDoc(uref(db('alice'), 'alice', 'cards', G), card({ date: '3월' })));
    await asAdmin(d => setDoc(doc(d, 'groups', 'g-bob'), { 이름: 'B', kind: 'meetup', owner: 'bob', admins: [], memberUids: ['bob', 'alice'], inviteCode: CODE, people: {} }));
    await assertFails(setDoc(uref(db('alice'), 'alice', 'cards', 'g-bob'), card()));
  });
  test('주인이 친구로 둔 사람만 읽음 (친구 아닌 사람 · 같은 모임 멤버라도 거부)', async () => {
    await listAlice('carol');
    await assertSucceeds(setDoc(uref(db('alice'), 'alice', 'cards', G), card()));
    await assertSucceeds(getDoc(uref(db('carol'), 'alice', 'cards', G)));
    await assertSucceeds(getDocs(collection(db('carol'), 'users', 'alice', 'cards')));
    await assertFails(getDoc(uref(db('erin'), 'alice', 'cards', G)));
    await assertFails(getDocs(collection(db('erin'), 'users', 'alice', 'cards')));
    await assertFails(getDocs(collection(db('bob'), 'users', 'alice', 'cards')));
    await assertFails(deleteDoc(uref(db('carol'), 'alice', 'cards', G)));
    await assertSucceeds(deleteDoc(uref(db('alice'), 'alice', 'cards', G)));
  });
});

describe('친구: 들어오는 방법 설정 (joinMode · passHash)', () => {
  test('주인·관리자가 정함, 멤버는 못 바꿈 · 값 검사', async () => {
    await assertSucceeds(updateDoc(group(db('alice')), { joinMode: { friends: 'password' }, passHash: HASH }));
    await assertSucceeds(updateDoc(group(db('dave')), { joinMode: { friends: 'approval' }, passHash: deleteField() }));
    await assertSucceeds(updateDoc(group(db('alice')), { joinMode: { friends: 'off' } }));
    await assertFails(updateDoc(group(db('bob')), { joinMode: { friends: 'password' } }));
    await assertFails(updateDoc(group(db('bob')), { passHash: HASH }));
    await assertFails(updateDoc(group(db('alice')), { joinMode: { friends: 'everyone' } }));
    await assertFails(updateDoc(group(db('alice')), { joinMode: { friends: 'off', all: true } }));
    await assertFails(updateDoc(group(db('alice')), { passHash: 'secret12' }));
    await assertFails(updateDoc(group(db('alice')), { passHash: HASH.toUpperCase() }));
  });
});

describe('친구: 비밀번호로 들어오기 (주인의 친구 · 30초에 1번)', () => {
  const attempt = (who, pass) => setDoc(join(db(who), who), { pass, passAt: serverTimestamp() }, { merge: true });
  const enter = who => updateDoc(group(db(who)), { memberUids: arrayUnion(who) });
  beforeEach(async () => {
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'password' }, passHash: HASH }));
    await listAlice('carol');
  });
  test('맞는 비밀번호: 시도 기록 → 멤버에 나를 더함', async () => {
    await assertSucceeds(attempt('carol', sha(`${G}:${PASS}`)));
    await assertSucceeds(enter('carol'));
    await assertSucceeds(getDoc(group(db('carol'))));
  });
  test('틀린 비밀번호: 시도는 기록되지만 들어오지 못함', async () => {
    await assertSucceeds(attempt('carol', sha(`${G}:wrong-pass`)));
    await assertFails(enter('carol'));
    await assertFails(getDoc(group(db('carol')))); // 해시를 보려고 모임을 읽을 수도 없음
  });
  test('30초 안의 두 번째 시도는 거부, 30초가 지나면 허용', async () => {
    await assertSucceeds(attempt('carol', sha(`${G}:wrong-pass`)));
    await assertFails(attempt('carol', sha(`${G}:${PASS}`)));
    await asAdmin(d => updateDoc(join(d, 'carol'), { passAt: Timestamp.fromMillis(Date.now() - 31000) }));
    await assertSucceeds(attempt('carol', sha(`${G}:${PASS}`)));
    await assertSucceeds(enter('carol'));
  });
  test('기다림을 건너뛰는 방법(지우기 · 코드로 덮어쓰기 · 시각 꾸미기)은 거부', async () => {
    await assertSucceeds(attempt('carol', sha(`${G}:wrong-pass`)));
    await assertFails(deleteDoc(join(db('carol'), 'carol')));
    await assertFails(setDoc(join(db('carol'), 'carol'), { code: 'x', at: 'now' })); // pass·passAt 을 지움
    await assertSucceeds(setDoc(join(db('carol'), 'carol'), { code: 'x', at: 'now' }, { merge: true })); // 그대로 두면 됨 (초대 링크)
    await assertFails(setDoc(join(db('carol'), 'carol'), { pass: sha(`${G}:${PASS}`), passAt: Timestamp.fromMillis(Date.now() - 60000) }, { merge: true }));
    await asAdmin(d => updateDoc(join(d, 'carol'), { passAt: Timestamp.fromMillis(Date.now() - 31000) }));
    await assertSucceeds(deleteDoc(join(db('carol'), 'carol')));
  });
  test('주인의 친구가 아니면 시도도, 들어오기도 거부', async () => {
    await assertFails(attempt('erin', HASH));
    await asAdmin(d => setDoc(join(d, 'erin'), { pass: HASH, passAt: Timestamp.fromMillis(Date.now() - 60000) }));
    await assertFails(enter('erin'));
  });
  test('친구 공개가 꺼져 있거나(승인제 포함) 해시가 없으면 맞는 비밀번호여도 거부', async () => {
    await assertSucceeds(attempt('carol', HASH));
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'off' } }));
    await assertFails(enter('carol'));
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'approval' } }));
    await assertFails(enter('carol'));
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'password' }, passHash: deleteField() }));
    await assertFails(enter('carol'));
    await asAdmin(d => updateDoc(group(d), { joinMode: deleteField(), passHash: HASH }));
    await assertFails(enter('carol'));
  });
  test('들어오면서 다른 칸을 바꾸거나 남을 넣으면 거부', async () => {
    await assertSucceeds(attempt('carol', HASH));
    await assertFails(updateDoc(group(db('carol')), { memberUids: arrayUnion('carol'), 이름: 'x' }));
    await assertFails(updateDoc(group(db('carol')), { memberUids: arrayUnion('carol', 'erin') }));
    await assertFails(updateDoc(group(db('carol')), { memberUids: arrayUnion('carol'), joinMode: { friends: 'off' } }));
  });
  test('시도 모양 검사 (해시 모양 · 다른 칸)', async () => {
    await assertFails(setDoc(join(db('carol'), 'carol'), { pass: PASS, passAt: serverTimestamp() }));
    await assertFails(setDoc(join(db('carol'), 'carol'), { pass: HASH, passAt: serverTimestamp(), extra: 1 }));
    await assertFails(setDoc(join(db('carol'), 'erin'), { pass: HASH, passAt: serverTimestamp() }));
  });
  test('초대 링크로 들어오기는 그대로 (같은 문서의 다른 칸)', async () => {
    await assertSucceeds(attempt('carol', sha(`${G}:wrong-pass`)));
    const d = db('carol');
    const b = writeBatch(d);
    b.set(join(d, 'carol'), { code: CODE, at: 'now' }, { merge: true });
    b.update(group(d), { memberUids: arrayUnion('carol') });
    await assertSucceeds(b.commit());
  });
});

describe('친구: 승인제 (groups/{모임}/requests/{uid})', () => {
  const ask = who => setDoc(doc(db(who), 'groups', G, 'requests', who), me2(who));
  const approve = (by, who, { withReq = true } = {}) => {
    const d = db(by);
    const b = writeBatch(d);
    b.update(group(d), { memberUids: arrayUnion(who) });
    if (withReq) b.delete(doc(d, 'groups', G, 'requests', who));
    return b.commit();
  };
  beforeEach(async () => {
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'approval' } }));
    await listAlice('carol');
  });
  test('주인의 친구는 자기 요청 하나를 만들고 보고 취소함', async () => {
    await assertSucceeds(ask('carol'));
    await assertSucceeds(getDoc(doc(db('carol'), 'groups', G, 'requests', 'carol')));
    await assertFails(getDocs(collection(db('carol'), 'groups', G, 'requests')));
    await assertSucceeds(deleteDoc(doc(db('carol'), 'groups', G, 'requests', 'carol')));
  });
  test('친구 아님 · 남인 척 · 이미 멤버 · 승인제가 아님은 거부', async () => {
    await assertFails(ask('erin'));
    await assertFails(setDoc(doc(db('carol'), 'groups', G, 'requests', 'erin'), me2('Erin')));
    await asAdmin(d => setDoc(uref(d, 'alice', 'friends', 'bob'), { name: 'Bob', photo: '', at: Timestamp.now() }));
    await assertFails(ask('bob'));
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'password' } }));
    await assertFails(ask('carol'));
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'off' } }));
    await assertFails(ask('carol'));
  });
  test('주인·관리자는 요청을 보고 수락(멤버 + 요청 지우기 한 batch) · 거절', async () => {
    await assertSucceeds(ask('carol'));
    await assertSucceeds(getDocs(collection(db('dave'), 'groups', G, 'requests')));
    const n = await assertSucceeds(getCountFromServer(collection(db('alice'), 'groups', G, 'requests')));
    if (n.data().count !== 1) throw new Error('요청 수 1');
    await assertFails(getDocs(collection(db('bob'), 'groups', G, 'requests')));
    await assertFails(deleteDoc(doc(db('bob'), 'groups', G, 'requests', 'carol')));
    await assertSucceeds(approve('dave', 'carol')); // 관리자 수락
    await assertSucceeds(getDoc(group(db('carol'))));
    await asAdmin(d => setDoc(doc(d, 'groups', G, 'requests', 'erin'), { name: 'Erin', photo: '', at: Timestamp.now() }));
    await assertSucceeds(deleteDoc(doc(db('alice'), 'groups', G, 'requests', 'erin'))); // 주인 거절
  });
  test('주인도 수락할 수 있음', async () => {
    await assertSucceeds(ask('carol'));
    await assertSucceeds(approve('alice', 'carol'));
  });
  test('요청 없는 사람 넣기 · 멤버가 수락 · 두 명 한꺼번에 · 승인제가 꺼진 뒤 수락은 거부', async () => {
    await assertFails(approve('dave', 'erin', { withReq: false }));
    await assertSucceeds(ask('carol'));
    await assertFails(approve('bob', 'carol'));
    await asAdmin(d => setDoc(doc(d, 'groups', G, 'requests', 'erin'), { name: 'Erin', photo: '', at: Timestamp.now() }));
    await assertFails(updateDoc(group(db('dave')), { memberUids: arrayUnion('carol', 'erin') }));
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'off' } }));
    await assertFails(approve('dave', 'carol'));
  });
  // 요청 지우기를 붙이지 않고 모임 문서만: 요청 삭제가 거절돼서가 아니라 모임 문서의 규칙이 막는지 봄
  test('신청한 사람이 스스로 · 보통 멤버 · 다른 신청자가 모임 문서만 고쳐 수락하기 거부 (관리자는 됨)', async () => {
    await assertSucceeds(ask('carol'));
    await asAdmin(d => setDoc(doc(d, 'groups', G, 'requests', 'erin'), { name: 'Erin', photo: '', at: Timestamp.now() }));
    for (const who of ['carol', 'bob', 'erin']) {
      await assertFails(updateDoc(group(db(who)), { memberUids: arrayUnion('carol') }));
      await assertFails(updateDoc(group(db(who)), { memberUids: arrayUnion('carol'), viewers: arrayUnion('carol') }));
    }
    await assertSucceeds(updateDoc(group(db('dave')), { memberUids: arrayUnion('carol') }));
  });
});

// 앱이 만드는 모양은 아니지만(만들기 규칙이 owner 를 꼭 받음) 콘솔로 만든 문서가 있을 수 있음: 역할을 가르는 첫 갈래가 없는 칸을 읽다 오류로 다 막지 않는지
describe('주인 칸(owner)이 없는 모임 문서', () => {
  beforeEach(() => asAdmin(d => updateDoc(group(d), { owner: deleteField() })));
  test('멤버 · 관리자의 보통 고치기는 예전 규칙처럼 됨, 남은 거부, 주인이 되는 길은 없음', async () => {
    await assertSucceeds(updateDoc(group(db('bob')), new FieldPath('people', 'bob'), { name: '밥', photo: '' }, new FieldPath('pn', 'bob'), '밥'));
    await assertSucceeds(updateDoc(group(db('bob')), { 이름: '세부 2', 'activity.plan': serverTimestamp() }));
    await assertSucceeds(updateDoc(group(db('dave')), { modules: ['plan', 'money'] }));
    await assertFails(updateDoc(group(db('carol')), { 이름: 'x' }));
    for (const who of ['alice', 'bob', 'dave', 'carol']) { await assertFails(updateDoc(group(db(who)), { owner: who })); await assertFails(updateDoc(group(db(who)), { owner: '' })); }
    await assertFails(updateDoc(group(db('bob')), { modules: ['plan'] }));
  });
});

/* ══════════════════ 4단계: 다듬기 ══════════════════ */
describe('고친 사람 · 시각 (수정자 · 수정시각)', () => {
  test('만들기·고치기는 수정자 = 나, 수정시각 = 서버 시각이어야 함', async () => {
    const d = db('bob');
    await assertFails(setDoc(row(d, 'n1'), { tab: '일정', 제목: 'x' })); // 없음
    await assertFails(setDoc(row(d, 'n2'), { tab: '일정', 제목: 'x', 수정자: 'alice', 수정시각: serverTimestamp() })); // 남인 척
    await assertFails(setDoc(row(d, 'n3'), { tab: '일정', 제목: 'x', 수정자: 'bob', 수정시각: madeUp() })); // 지어낸 시각
    await assertFails(setDoc(row(d, 'n4'), { tab: '일정', 제목: 'x', 수정자: 'bob' }));
    await assertSucceeds(setDoc(row(d, 'n5'), st('bob', { tab: '일정', 제목: 'x' })));
    await assertFails(updateDoc(row(d, 'plan1'), { 제목: '없이 고침' }));
    await assertFails(updateDoc(row(d, 'plan1'), { 제목: 'x', 수정자: 'dave', 수정시각: serverTimestamp() }));
    await assertSucceeds(updateDoc(row(d, 'plan1'), st('bob', { 제목: '고침' })));
    const r = (await getDoc(row(d, 'plan1'))).data();
    if (r.수정자 !== 'bob' || !(r.수정시각 instanceof Timestamp)) throw new Error('수정자·수정시각이 남아야 함');
  });
  test('예전 행(수정자 없음)도 고칠 수 있고, 지울 때는 필요 없음', async () => {
    await assertSucceeds(updateDoc(row(db('bob'), 'plan1'), st('bob', { 메모: '예전 행' })));
    await assertSucceeds(deleteDoc(row(db('bob'), 'plan1')));
  });
  test('사람마다 누르는 것(좋아요 · 표 · 읽음)은 붙이지 않아도 되고, 토픽 바꾸기는 붙여야 함', async () => {
    await assertSucceeds(updateDoc(row(db('bob'), 'postA'), { 좋아요: arrayUnion('bob') }));
    await assertFails(updateDoc(row(db('bob'), 'postA'), { 토픽: '바다' }));
    await assertSucceeds(updateDoc(row(db('bob'), 'postA'), st('bob', { 토픽: '바다' })));
    await assertFails(updateDoc(row(db('bob'), 'postA'), st('bob', { 본문: '남의 글' })));
  });
  test('되돌리기: 지운 일반 행을 같은 id 로 다시 만들고, 내 글·댓글도 다시 만든다 (남의 것은 거부)', async () => {
    await assertSucceeds(deleteDoc(row(db('bob'), 'plan1')));
    await assertSucceeds(setDoc(row(db('bob'), 'plan1'), st('bob', { tab: '일정', 제목: '호핑', '인당 선결제(원)': 0 })));
    await assertSucceeds(deleteDoc(row(db('bob'), 'cmtB-on-A')));
    await assertSucceeds(setDoc(row(db('bob'), 'cmtB-on-A'), st('bob', { tab: '댓글', uid: 'bob', 글id: 'postA', 내용: '2' })));
    await assertSucceeds(deleteDoc(row(db('dave'), 'cmtA-on-A')));
    await assertFails(setDoc(row(db('dave'), 'cmtA-on-A'), st('dave', { tab: '댓글', uid: 'alice', 글id: 'postA', 내용: '1' })));
  });
});

describe('새 소식 (모임 문서 activity · users/{uid}.seen)', () => {
  const act = (who, k, v = serverTimestamp()) => updateDoc(group(db(who)), new FieldPath('activity', k), v);
  test('멤버 · 관리자 · 주인은 아는 기능 키에 서버 시각을 쓴다', async () => {
    await assertSucceeds(act('bob', 'plan'));
    await assertSucceeds(act('dave', 'feed'));
    await assertSucceeds(act('alice', 'money'));
    await assertSucceeds(act('bob', 'plan')); // 다시 (다른 키는 그대로)
    const a = (await getDoc(group(db('bob')))).data().activity;
    if (Object.keys(a).sort().join() !== 'feed,money,plan') throw new Error(`activity ${Object.keys(a)}`);
  });
  test('행 쓰기와 같은 batch 로 (조회 한도 안)', async () => {
    const d = db('bob');
    const b = writeBatch(d);
    for (let i = 0; i < 9; i++) b.set(row(d, 'todo' + i), st('bob', { tab: '준비', 할일: String(i) }));
    b.update(group(d), new FieldPath('activity', 'prep'), serverTimestamp());
    await assertSucceeds(b.commit());
  });
  test('모르는 키 · 지어낸 시각 · 키 지우기 · 맵이 아님 · 남은 거부', async () => {
    await asAdmin(d => updateDoc(group(d), { activity: { plan: Timestamp.now() } }));
    await assertFails(act('bob', 'hack'));
    await assertFails(act('bob', 'feed', Timestamp.fromMillis(Date.now() + 864e5 * 365)));
    await assertFails(act('bob', 'feed', madeUp()));
    await assertFails(act('bob', 'plan', deleteField()));
    await assertFails(updateDoc(group(db('bob')), { activity: 'x' }));
    await assertFails(updateDoc(group(db('alice')), { activity: {} }));
    await assertFails(act('carol', 'plan'));
  });
  test('나가기 · 들어오기에 activity 를 끼워 넣으면 거부', async () => {
    await assertFails(updateDoc(group(db('bob')), { memberUids: arrayRemove('bob'), 'activity.plan': serverTimestamp() }));
  });
  test('만들 때도 같은 검사', async () => {
    const base = { 이름: '새 모임', kind: 'meetup', modules: ['plan'], owner: 'carol', admins: [], memberUids: ['carol'], inviteCode: CODE2, people: {} };
    await assertSucceeds(setDoc(group(db('carol'), 'a-ok'), { ...base, activity: { plan: serverTimestamp() } }));
    await assertFails(setDoc(group(db('carol'), 'a-bad'), { ...base, activity: { plan: madeUp() } }));
    await assertFails(setDoc(group(db('carol'), 'a-bad2'), { ...base, activity: { x: serverTimestamp() } }));
  });
  test('본 시각(seen)은 내 계정 문서에 merge 로 (남의 것은 거부)', async () => {
    await assertSucceeds(setDoc(doc(db('alice'), 'users', 'alice'), { seen: { [G]: { plan: serverTimestamp() } } }, { merge: true }));
    await assertSucceeds(setDoc(doc(db('alice'), 'users', 'alice'), { seen: { [G]: { feed: serverTimestamp() } } }, { merge: true }));
    const u = (await getDoc(doc(db('alice'), 'users', 'alice'))).data();
    if (!u.seen[G].plan || !u.seen[G].feed || u.name !== 'Alice') throw new Error('merge 로 다른 칸이 남아야 함');
    await assertFails(setDoc(doc(db('bob'), 'users', 'alice'), { seen: { [G]: { plan: serverTimestamp() } } }, { merge: true }));
  });
});

describe('탭바 순서 (bar, 내 템플릿에서)', () => {
  test('주인·관리자만, 4개까지 · 만들 때도', async () => {
    await assertSucceeds(updateDoc(group(db('alice')), { bar: ['plan', 'feed'] }));
    await assertSucceeds(updateDoc(group(db('dave')), { bar: ['plan', 'feed', 'money', 'prep'] }));
    await assertFails(updateDoc(group(db('bob')), { bar: ['plan'] }));
    await assertFails(updateDoc(group(db('alice')), { bar: ['a', 'b', 'c', 'd', 'e'] }));
    await assertFails(updateDoc(group(db('alice')), { bar: 'plan' }));
    const base = { 이름: '새 모임', kind: 'meetup', modules: ['plan'], owner: 'carol', admins: [], memberUids: ['carol'], inviteCode: CODE2, people: {} };
    await assertSucceeds(setDoc(group(db('carol'), 'b-ok'), { ...base, bar: ['plan'] }));
    await assertFails(setDoc(group(db('carol'), 'b-bad'), { ...base, bar: ['a', 'b', 'c', 'd', 'e'] }));
  });
});

describe('정산 송금 완료 (tab 송금)', () => {
  const xf = (from, to, extra = {}) => ({ tab: '송금', 보낸쪽: from, 받는쪽: to, 금액: 700517, 통화: '원', 표시: '보냄', ...extra });
  test('보낸 사람 · 받는 사람(이 모임에서 쓰는 이름)이 표시하고 바꾸고 지운다', async () => {
    await assertSucceeds(setDoc(row(db('bob'), 'xf1'), st('bob', xf('Bob', 'Alice'))));
    await assertSucceeds(updateDoc(row(db('alice'), 'xf1'), st('alice', { 표시: '받음' })));
    await assertSucceeds(updateDoc(row(db('bob'), 'xf1'), st('bob', { 금액: 1000, 표시: '보냄' }))); // 금액이 바뀌어 다시 표시
    await assertSucceeds(deleteDoc(row(db('alice'), 'xf1')));
  });
  test('주인·관리자는 남의 송금도 표시 · 정리', async () => {
    await assertSucceeds(setDoc(row(db('dave'), 'xf2'), st('dave', xf('Bob', 'Alice'))));
    await assertSucceeds(updateDoc(row(db('alice'), 'xf2'), st('alice', { 표시: '받음' })));
    await asAdmin(d => setDoc(row(d, 'xf3'), xf('Alice', 'Dave')));
    await assertSucceeds(deleteDoc(row(db('dave'), 'xf3')));
  });
  test('두 사람이 아닌 멤버 · 남 · 모양이 틀림 · 보낸/받는 쪽 바꾸기 · 고친 사람 없음은 거부', async () => {
    await asAdmin(d => updateDoc(group(d), { admins: [] })); // dave 도 이제 일반 멤버
    await asAdmin(d => setDoc(row(d, 'xf4'), xf('Alice', 'Dave')));
    await assertFails(setDoc(row(db('bob'), 'xf5'), st('bob', xf('Alice', 'Dave'))));
    await assertFails(updateDoc(row(db('bob'), 'xf4'), st('bob', { 표시: '받음' })));
    await assertFails(deleteDoc(row(db('bob'), 'xf4')));
    await assertFails(setDoc(row(db('carol'), 'xf6'), st('carol', xf('Carol', 'Alice'))));
    await assertFails(setDoc(row(db('bob'), 'xf7'), st('bob', xf('Bob', 'Bob'))));
    await assertFails(setDoc(row(db('bob'), 'xf8'), st('bob', xf('Bob', 'Alice', { 금액: 0 }))));
    await assertFails(setDoc(row(db('bob'), 'xf9'), st('bob', xf('Bob', 'Alice', { 표시: '끝' }))));
    await assertFails(setDoc(row(db('bob'), 'xf10'), st('bob', xf('Bob', 'Alice', { 통화: '달러' }))));
    await assertFails(setDoc(row(db('bob'), 'xf11'), st('bob', xf('Bob', 'Alice', { 메모: 'x' }))));
    await assertFails(setDoc(row(db('bob'), 'xf12'), xf('Bob', 'Alice')));
    await assertSucceeds(setDoc(row(db('dave'), 'xf13'), st('dave', xf('Dave', 'Alice'))));
    await assertFails(updateDoc(row(db('dave'), 'xf13'), st('dave', { 보낸쪽: 'Bob' })));
    await assertFails(updateDoc(row(db('dave'), 'xf13'), { 표시: '받음' }));
  });
});

describe('정산 팀 (모임 문서 teams · 정산방식)', () => {
  const T = { t1: { name: 'Alice·Bob', members: ['Alice', 'Bob'], o: 0 }, t2: { name: 'Dave', members: ['Dave'], o: 1 } };
  const by = (who, d) => ({ ...d, teamsBy: who, teamsAt: serverTimestamp() });
  test('멤버는 팀을 만들고 고치고 지운다 (고친 사람 · 서버 시각을 같이) · 주인·관리자도', async () => {
    await assertSucceeds(updateDoc(group(db('bob')), by('bob', { teams: T, 정산방식: '팀' })));
    await assertSucceeds(updateDoc(group(db('bob')), by('bob', { 정산방식: '사람' })));
    await assertSucceeds(updateDoc(group(db('bob')), by('bob', { [`teams`]: { ...T, t1: { name: '우리 팀', members: ['Alice'], o: 0 } } })));
    await assertSucceeds(updateDoc(group(db('dave')), by('dave', { teams: deleteField(), 정산방식: '' })));
    await assertSucceeds(updateDoc(group(db('alice')), by('alice', { teams: T, 정산방식: '팀' })));
    // 팀을 건드리지 않는 다른 쓰기는 그대로 (고친 사람 칸 없이)
    await assertSucceeds(updateDoc(group(db('bob')), { 메모: '그냥 메모' }));
    await assertSucceeds(updateDoc(group(db('alice')), { modules: arrayUnion('prep') }));
  });
  test('고친 사람·시각이 없거나 남의 이름 · 지어낸 시각 · 고친 사람만 바꾸기는 거부', async () => {
    await assertFails(updateDoc(group(db('bob')), { teams: T, 정산방식: '팀' }));
    await assertFails(updateDoc(group(db('bob')), by('alice', { teams: T })));
    await assertFails(updateDoc(group(db('bob')), { teams: T, teamsBy: 'bob', teamsAt: Timestamp.fromMillis(Date.now() - 60000) }));
    await assertFails(updateDoc(group(db('bob')), by('alice', {})));
  });
  test('모양이 틀린 팀은 거부 (주인도)', async () => {
    const many = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`t${i}`, { name: `팀${i}`, members: Array.from({ length: 5 }, (_, j) => `사람${i}-${j}`), o: i }]));
    const bad = [
      { t1: { name: '', members: ['Alice'], o: 0 } },
      { t1: { name: 'x'.repeat(31), members: ['Alice'], o: 0 } },
      { t1: { name: 'A', members: Array.from({ length: 31 }, (_, i) => `p${i}`), o: 0 } },
      { t1: { members: ['Alice'], o: 0 } },
      { t1: 'A' },
      many(7), // 6개까지
      ['Alice', 'Bob'],
    ];
    for (const teams of bad) await assertFails(updateDoc(group(db('alice')), by('alice', { teams })));
    await assertFails(updateDoc(group(db('bob')), by('bob', { teams: T, 정산방식: '반반' })));
    // 6개 · 꽉 찬 모임 문서 · 관리자(검사가 가장 큰 길)도 규칙의 식 개수 한도 안
    await asAdmin(d => updateDoc(group(d), { bar: ['money'], joinMode: { friends: 'password' }, passHash: 'a'.repeat(64), next: { date: '2027-01-01', time: '10:00', title: 'x' },
      activity: Object.fromEntries(['notice', 'poll', 'rsvp', 'plan', 'book', 'feed', 'money', 'prep', 'share', 'dues'].map(k => [k, Timestamp.fromMillis(Date.now() - 864e5)])) }));
    await assertSucceeds(updateDoc(group(db('dave')), { ...by('dave', { teams: many(6), 정산방식: '사람', 멤버: 'Alice, Bob, Dave, Erin' }), 'activity.money': serverTimestamp() }));
    await assertSucceeds(updateDoc(group(db('alice')), by('alice', { teams: many(6) })));
    await assertSucceeds(updateDoc(group(db('bob')), by('bob', { teams: many(5) })));
  });
  test('남은 못 바꾸고, 새 모임에 모양이 맞는 팀은 같이 만들 수 있다', async () => {
    await assertFails(updateDoc(group(db('carol')), by('carol', { teams: T })));
    const base = { 이름: '새 모임', kind: 'meetup', modules: ['money'], owner: 'carol', admins: [], memberUids: ['carol'], inviteCode: CODE };
    await assertSucceeds(setDoc(group(db('carol'), 'g-new'), { ...base, teams: { a: { name: '우리', members: ['carol'], o: 0 } }, 정산방식: '팀' }));
    await assertFails(setDoc(group(db('carol'), 'g-bad'), { ...base, teams: { a: { name: '', members: ['carol'], o: 0 } } }));
  });
});

describe('정산 팀 송금 표시 (팀원 누구나)', () => {
  const xf = (from, to, extra = {}) => ({ tab: '송금', 보낸쪽: from, 받는쪽: to, 금액: 30000, 통화: '원', 표시: '보냄', ...extra });
  const by = (who, d) => ({ ...d, teamsBy: who, teamsAt: serverTimestamp() });
  beforeEach(async () => {
    // 여행: 팀원은 ‘멤버’ 칸의 이름 · dave 는 일반 멤버로
    await asAdmin(d => updateDoc(group(d), { admins: [], teams: { t1: { name: 'Alice·Bob', members: ['Alice', 'Bob'], o: 0 }, t2: { name: 'Dave·Erin', members: ['Dave', 'Erin'], o: 1 } }, 정산방식: '팀' }));
    // 간단 모임: 팀원은 uid
    await asAdmin(d => setDoc(group(d, 'meet-1'), {
      이름: '모임', kind: 'meetup', modules: ['money'], owner: 'alice', admins: [], memberUids: ['alice', 'bob', 'dave'], inviteCode: CODE,
      people: { alice: { name: '앨리스', photo: '' }, bob: { name: '밥', photo: '' }, dave: { name: '데이브', photo: '' } },
      pn: { alice: '앨리스', bob: '밥', dave: '데이브' },
      teams: { k1: { name: '앨리스·밥', members: ['alice', 'bob'], o: 0 } }, 정산방식: '팀',
    }));
  });
  const mrow = (d, id) => doc(d, 'groups', 'meet-1', 'rows', id);
  test('보내는 팀 · 받는 팀의 사람이 표시하고 바꾸고 지운다 (여행: 이름 · 간단 모임: uid)', async () => {
    await assertSucceeds(setDoc(row(db('bob'), 'tx1'), st('bob', xf('Dave·Erin', 'Alice·Bob', { 보낸팀: 't2', 받는팀: 't1' }))));
    await assertSucceeds(updateDoc(row(db('dave'), 'tx1'), st('dave', { 표시: '받음' })));
    await assertSucceeds(deleteDoc(row(db('bob'), 'tx1')));
    await assertSucceeds(setDoc(mrow(db('bob'), 'mx1'), st('bob', xf('데이브', '앨리스·밥', { 받는팀: 'k1' }))));
    await assertSucceeds(setDoc(mrow(db('dave'), 'mx2'), st('dave', xf('데이브', '앨리스·밥', { 받는팀: 'k1', 금액: 5 }))));
  });
  test('팀이 아닌 사람 · 다른 팀 id · 이름이 다른 팀 id · 없는 팀은 거부', async () => {
    await assertFails(setDoc(row(db('dave'), 'tx2'), st('dave', xf('Alice·Bob', 'Carol', { 보낸팀: 't1' }))));      // dave 는 t1 이 아님
    await assertFails(setDoc(row(db('bob'), 'tx3'), st('bob', xf('Dave·Erin', 'Carol', { 보낸팀: 't1' }))));        // t1 이름이 보낸 쪽과 다름
    await assertFails(setDoc(row(db('bob'), 'tx4'), st('bob', xf('Dave·Erin', 'Carol', { 보낸팀: 'none' }))));
    await assertFails(setDoc(row(db('carol'), 'tx5'), st('carol', xf('Alice·Bob', 'Dave·Erin', { 보낸팀: 't1' }))));
    await assertFails(setDoc(mrow(db('dave'), 'mx3'), st('dave', xf('앨리스·밥', '누구', { 보낸팀: 'k1' }))));       // uid 가 팀에 없음
    await assertFails(setDoc(row(db('bob'), 'tx6'), st('bob', xf('Alice·Bob', 'Dave·Erin', { 보낸팀: 1 }))));
    await assertFails(setDoc(row(db('bob'), 'tx7'), st('bob', xf('Alice·Bob', 'Dave·Erin', { 보낸팀: 'x'.repeat(41) }))));
  });
  test('예전 표시 행에 팀 id 를 붙이며 고칠 수 있고, 보낸 쪽 · 받는 쪽은 그대로', async () => {
    await asAdmin(d => setDoc(row(d, 'old'), xf('Alice·Bob', 'Dave·Erin')));
    await assertFails(updateDoc(row(db('bob'), 'old'), st('bob', { 표시: '받음' })));                         // 팀 id 가 없으면 이름으로만 (Bob ≠ Alice·Bob)
    await assertSucceeds(updateDoc(row(db('bob'), 'old'), st('bob', { 보낸팀: 't1', 표시: '보냄', 금액: 31000 })));
    await assertFails(updateDoc(row(db('bob'), 'old'), st('bob', { 보낸쪽: 'Bob' })));
    await assertFails(updateDoc(row(db('carol'), 'old'), st('carol', { 표시: '받음' })));
    await assertSucceeds(deleteDoc(row(db('bob'), 'old')));
  });
  test('팀에서 빠지면 더는 그 팀으로 표시하지 못한다 (팀 설정이 기준)', async () => {
    await assertSucceeds(updateDoc(group(db('alice')), by('alice', { 'teams.t1.members': ['Alice'] })));
    await assertFails(setDoc(row(db('bob'), 'tx8'), st('bob', xf('Alice·Bob', 'Dave·Erin', { 보낸팀: 't1' }))));
  });
});

describe('비용의 나누는 방식 (나누기 · 대상)', () => {
  const cost = extra => st('bob', { tab: '비용', 항목: '저녁', 금액: 30000, 통화: '원', 결제자: 'Bob', 지불: '완료', ...extra });
  test('기본 · 팀끼리 · 사람끼리 · 직접 고르기(팀 · 사람)를 만들고 바꾼다', async () => {
    await assertSucceeds(setDoc(row(db('bob'), 'c1'), cost({ 나누기: '직접', 대상: ['t:t1', 'Dave'] })));
    await assertSucceeds(updateDoc(row(db('bob'), 'c1'), st('bob', { 나누기: '팀', 대상: '' })));
    await assertSucceeds(updateDoc(row(db('alice'), 'c1'), st('alice', { 나누기: '사람' })));
    await assertSucceeds(setDoc(row(db('bob'), 'c2'), cost({ 나누기: '', 대상: '' })));
    await assertSucceeds(setDoc(row(db('bob'), 'c3'), cost({})));
  });
  test('모르는 방식 · 글자 대상 · 너무 많은 대상은 거부', async () => {
    await assertFails(setDoc(row(db('bob'), 'c4'), cost({ 나누기: '반반' })));
    await assertFails(setDoc(row(db('bob'), 'c5'), cost({ 나누기: '직접', 대상: 'Bob' })));
    await assertFails(setDoc(row(db('bob'), 'c6'), cost({ 나누기: '직접', 대상: Array.from({ length: 41 }, (_, i) => `p${i}`) })));
    await assertSucceeds(setDoc(row(db('bob'), 'c7'), cost({})));
    await assertFails(updateDoc(row(db('bob'), 'c7'), st('bob', { 나누기: 7 })));
  });
});

describe('일정의 지도 위치 (위치 = {lat, lng, 이름, 주소})', () => {
  const plan = extra => st('bob', { tab: '일정', 날짜: '2027-01-14', 시간: '', 제목: '오슬롭', 장소: '', 메모: '', 순서: 1, ...extra });
  const here = { lat: 9.4627, lng: 123.3797, 이름: 'Oslob', 주소: 'Cebu, Philippines' };
  test('멤버는 위치를 넣고 바꾸고 지운다 (주소 · 이름 없이 좌표만도 됨)', async () => {
    await assertSucceeds(setDoc(row(db('bob'), 'p1'), plan({ 위치: here })));
    await assertSucceeds(updateDoc(row(db('alice'), 'p1'), st('alice', { 위치: { lat: -33.8, lng: 151.2 } })));
    await assertSucceeds(updateDoc(row(db('bob'), 'p1'), st('bob', { 위치: '' })));
    await assertSucceeds(setDoc(row(db('bob'), 'p2'), plan({})));
    await assertSucceeds(updateDoc(row(db('bob'), 'p2'), st('bob', { 위치: { lat: 90, lng: -180, 이름: 'x'.repeat(100), 주소: 'y'.repeat(200) } })));
    // 구글에서 고른 곳은 좌표 + 장소 ID + 받은 시각만 (이름 · 주소 없이)
    await assertSucceeds(updateDoc(row(db('bob'), 'p2'), st('bob', { 위치: { lat: 9.4, lng: 123.3, placeId: 'ChIJ' + 'a'.repeat(296), at: 1796000000000 } })));
  });
  test('범위 밖 좌표 · 글자 좌표 · 모르는 칸 · 긴 이름 · 일정이 아닌 표 · 비멤버는 거부', async () => {
    await assertFails(setDoc(row(db('bob'), 'p3'), plan({ 위치: { ...here, lat: 91 } })));
    await assertFails(setDoc(row(db('bob'), 'p3'), plan({ 위치: { ...here, lng: -180.5 } })));
    await assertFails(setDoc(row(db('bob'), 'p3'), plan({ 위치: { ...here, lat: '9.46' } })));
    await assertFails(setDoc(row(db('bob'), 'p3'), plan({ 위치: { lat: 9.4 } })));
    await assertFails(setDoc(row(db('bob'), 'p3'), plan({ 위치: { ...here, 메모: 'x' } })));
    await assertFails(setDoc(row(db('bob'), 'p3'), plan({ 위치: { ...here, 이름: 'x'.repeat(101) } })));
    await assertFails(setDoc(row(db('bob'), 'p3'), plan({ 위치: { ...here, 주소: 'y'.repeat(201) } })));
    await assertFails(setDoc(row(db('bob'), 'p3'), plan({ 위치: '9.46,123.37' })));
    await assertFails(setDoc(row(db('bob'), 'p3'), plan({ 위치: { ...here, placeId: 'x'.repeat(301) } })));
    await assertFails(setDoc(row(db('bob'), 'p3'), plan({ 위치: { ...here, placeId: 12345 } })));
    await assertFails(setDoc(row(db('bob'), 'p3'), plan({ 위치: { lat: 9.4, lng: 123.3, placeId: 'ChIJx', at: '2026-12-10' } })));
    await assertFails(setDoc(row(db('bob'), 'p3'), plan({ 위치: { lat: 9.4, lng: 123.3, placeId: 'ChIJx', at: -1 } })));
    await assertFails(setDoc(row(db('bob'), 'p3'), st('bob', { tab: '준비', 할일: '짐', 위치: here })));
    await assertSucceeds(setDoc(row(db('bob'), 'p4'), plan({})));
    await assertFails(updateDoc(row(db('bob'), 'p4'), st('bob', { 위치: { ...here, lat: -91 } })));
    await assertFails(updateDoc(row(db('carol'), 'p4'), st('carol', { 위치: here })));
    await assertFails(setDoc(row(db('carol'), 'p5'), st('carol', { tab: '일정', 제목: 'x', 위치: here })));
  });
  test('카카오: 찾기에서 고른 곳은 {src, kakaoId, q} 만 · 카카오맵을 누른 점은 {lat, lng, src} 만 (이름 · 주소 · 좌표를 같이 저장 못 함)', async () => {
    await assertSucceeds(setDoc(row(db('bob'), 'k1'), plan({ 위치: { src: 'kakao', kakaoId: '8130498', q: '광장시장' } })));
    await assertSucceeds(updateDoc(row(db('alice'), 'k1'), st('alice', { 위치: { src: 'kakao', kakaoId: '1'.repeat(30) } })));
    await assertSucceeds(updateDoc(row(db('bob'), 'k1'), st('bob', { 위치: { src: 'kakao', kakaoId: '27', q: 'q'.repeat(100) } })));
    await assertSucceeds(updateDoc(row(db('bob'), 'k1'), st('bob', { 위치: { lat: 37.57, lng: 126.99, src: 'kakao' } })));
    // 로컬 API 결과(이름 · 주소 · 좌표)를 카카오 ID 와 같이 저장하는 모양은 거절
    await assertFails(setDoc(row(db('bob'), 'k2'), plan({ 위치: { src: 'kakao', kakaoId: '8130498', q: '광장', 이름: '광장시장' } })));
    await assertFails(setDoc(row(db('bob'), 'k2'), plan({ 위치: { src: 'kakao', kakaoId: '8130498', 주소: '서울 종로구' } })));
    await assertFails(setDoc(row(db('bob'), 'k2'), plan({ 위치: { src: 'kakao', kakaoId: '8130498', lat: 37.57, lng: 126.99 } })));
    await assertFails(setDoc(row(db('bob'), 'k2'), plan({ 위치: { lat: 37.57, lng: 126.99, src: 'kakao', 주소: '서울 종로구' } })));
    await assertFails(setDoc(row(db('bob'), 'k2'), plan({ 위치: { lat: 37.57, lng: 126.99, src: 'kakao', placeId: 'ChIJx' } })));
    await assertFails(setDoc(row(db('bob'), 'k2'), plan({ 위치: { lat: 37.57, lng: 126.99, src: 'naver' } })));
    await assertFails(setDoc(row(db('bob'), 'k2'), plan({ 위치: { src: 'google', kakaoId: '8130498' } })));
    await assertFails(setDoc(row(db('bob'), 'k2'), plan({ 위치: { src: 'kakao', kakaoId: 'abc' } })));
    await assertFails(setDoc(row(db('bob'), 'k2'), plan({ 위치: { src: 'kakao', kakaoId: 8130498 } })));
    await assertFails(setDoc(row(db('bob'), 'k2'), plan({ 위치: { src: 'kakao', kakaoId: '1'.repeat(31) } })));
    await assertFails(setDoc(row(db('bob'), 'k2'), plan({ 위치: { src: 'kakao', kakaoId: '27', q: 'q'.repeat(101) } })));
    await assertFails(setDoc(row(db('bob'), 'k2'), plan({ 위치: { src: 'kakao' } })));
    await assertFails(setDoc(row(db('bob'), 'k2'), plan({ 위치: { lat: 91, lng: 126.99, src: 'kakao' } })));
    await assertFails(setDoc(row(db('carol'), 'k3'), st('carol', { tab: '일정', 제목: 'x', 위치: { src: 'kakao', kakaoId: '27' } })));
  });
  test('숙소도 같은 모양의 위치 (구글 · 카카오 · Photon) · 모양이 틀리면 · 항공 · 비멤버는 거부', async () => {
    const stay = extra => st('bob', { tab: '숙소', 숙소명: '리조트', 유형: '리조트', 체크인: '2027-01-15', 체크아웃: '2027-01-17', 주소: '', 예약담당: '', 상태: '미완', 메모: '', ...extra });
    await assertSucceeds(setDoc(row(db('bob'), 's1'), stay({ 위치: here })));
    await assertSucceeds(updateDoc(row(db('alice'), 's1'), st('alice', { 위치: { lat: 9.4, lng: 123.3, placeId: 'ChIJx', at: 1796000000000 } })));
    await assertSucceeds(updateDoc(row(db('bob'), 's1'), st('bob', { 위치: { src: 'kakao', kakaoId: '8130498', q: '리조트' } })));
    await assertSucceeds(updateDoc(row(db('bob'), 's1'), st('bob', { 위치: { lat: 37.57, lng: 126.99, src: 'kakao' } })));
    await assertSucceeds(updateDoc(row(db('bob'), 's1'), st('bob', { 위치: '' })));
    await assertFails(updateDoc(row(db('bob'), 's1'), st('bob', { 위치: { src: 'kakao', kakaoId: '8130498', 이름: '리조트' } })));
    await assertFails(updateDoc(row(db('bob'), 's1'), st('bob', { 위치: { ...here, lat: 91 } })));
    await assertFails(setDoc(row(db('bob'), 's2'), st('bob', { tab: '항공', 구간: '가는 편', 위치: here })));
    await assertFails(updateDoc(row(db('carol'), 's1'), st('carol', { 위치: here })));
  });
});

describe('예약 가격 → 정산 (숙소 · 항공 · 투어의 금액 · 통화 · 결제자 · 지불, 비용의 예약id · 예약탭)', () => {
  const stay = extra => st('bob', { tab: '숙소', 숙소명: '시내 호텔', 유형: '호텔', 체크인: '2027-01-15', 체크아웃: '2027-01-17', 주소: '', 예약담당: 'Bob', 상태: '완료', 메모: '', ...extra });
  const cost = extra => st('bob', { tab: '비용', 항목: '시내 호텔', 금액: 300000, 통화: '원', 결제자: 'Bob', 지불: '완료', 분류: '숙소', 날짜: '2027-01-15', 나누기: '', 메모: '', ...extra });
  test('멤버는 예약에 가격을 넣고 연결 비용을 같은 batch 로 만들고 · 고치고 · 같이 지운다', async () => {
    const B = db('bob'), A = db('alice');
    const b = writeBatch(B);
    b.set(row(B, 'stay1'), stay({ 금액: 300000, 통화: '원', 결제자: 'Bob', 지불: '완료' }));
    b.set(row(B, 'cost1'), cost({ 예약id: 'stay1', 예약탭: '숙소' }));
    await assertSucceeds(b.commit());
    const b2 = writeBatch(A);
    b2.update(row(A, 'stay1'), st('alice', { 금액: 350000, 통화: '페소', 지불: '예정' }));
    b2.update(row(A, 'cost1'), st('alice', { 금액: 350000, 통화: '페소', 지불: '예정' }));
    await assertSucceeds(b2.commit());
    await assertSucceeds(updateDoc(row(db('dave'), 'cost1'), st('dave', { 나누기: '직접', 대상: ['Bob', 'Dave'] }))); // 나누는 방식은 비용에서
    await assertSucceeds(updateDoc(row(db('bob'), 'stay1'), st('bob', { 금액: '', 통화: '', 결제자: '', 지불: '' })));
    const b3 = writeBatch(B);
    b3.delete(row(B, 'stay1')); b3.delete(row(B, 'cost1'));
    await assertSucceeds(b3.commit());
    await assertSucceeds(setDoc(row(db('bob'), 'air1'), st('bob', { tab: '항공', 구간: '가는 편', 날짜: '2027-01-13', 출발시각: '09:30', 금액: 0, 통화: '', 결제자: '', 지불: '' })));
    // 교통(표 이름은 항공 그대로): 수단 · 도착날짜 · 좌석 · 예약번호 칸, 이동 일정의 수단. 비멤버 · 보기 전용이 아닌 규칙은 예전과 같음
    const trainRow = { tab: '항공', 수단: '기차', 구간: '가는 편', 날짜: '2027-01-13', 도착날짜: '2027-01-14', 편명: 'KTX 101', 좌석: '7호차 12A', 예약번호: 'R1' };
    await assertSucceeds(setDoc(row(db('bob'), 'air2'), st('bob', trainRow)));
    await assertSucceeds(updateDoc(row(db('dave'), 'air2'), st('dave', { 수단: '버스', 예약번호: '' })));
    await assertFails(setDoc(row(db('carol'), 'air3'), st('carol', trainRow)));
    await assertFails(updateDoc(row(db('carol'), 'air2'), st('carol', { 수단: '배' })));
    await assertSucceeds(setDoc(row(db('bob'), 'plan-mode'), st('bob', { tab: '일정', 날짜: '2027-01-13', 제목: '역으로', 분류: '이동', 수단: '지하철' })));
    await assertSucceeds(setDoc(row(db('bob'), 'tour1'), st('bob', { tab: '투어', 투어명: '스노클링', 날짜: '2027-01-14', 시간: '08:00', 금액: 120000, 통화: '원', 결제자: 'Dave', 지불: '예정' })));
    await assertSucceeds(setDoc(row(db('bob'), 'cost2'), cost({ 예약id: 'tour1', 예약탭: '투어', 분류: '투어' })));
    await assertSucceeds(setDoc(row(db('bob'), 'cost3'), cost({ 예약id: '', 예약탭: '' })));
  });
  test('글자 금액 · 음수 · 모르는 통화 · 지불 · 긴 결제자 · 비용이 아닌 표의 예약id · 짝 없는 예약id · 모르는 예약탭 · 비멤버는 거부', async () => {
    await assertFails(setDoc(row(db('bob'), 's2'), stay({ 금액: '30만' })));
    await assertFails(setDoc(row(db('bob'), 's2'), stay({ 금액: -1 })));
    await assertFails(setDoc(row(db('bob'), 's2'), stay({ 금액: 1000, 통화: '달러' })));
    await assertFails(setDoc(row(db('bob'), 's2'), stay({ 금액: 1000, 지불: '반' })));
    await assertFails(setDoc(row(db('bob'), 's2'), stay({ 금액: 1000, 결제자: 'x'.repeat(41) })));
    await assertFails(setDoc(row(db('bob'), 's2'), st('bob', { tab: '항공', 구간: '오는 편', 금액: 1000, 통화: 7 })));
    await assertFails(setDoc(row(db('bob'), 's2'), stay({ 예약id: 'stay9', 예약탭: '숙소' })));
    await assertFails(setDoc(row(db('bob'), 'c4'), cost({ 예약id: 'stay1' })));
    await assertFails(setDoc(row(db('bob'), 'c4'), cost({ 예약탭: '숙소' })));
    await assertFails(setDoc(row(db('bob'), 'c4'), cost({ 예약id: 'stay1', 예약탭: '일정' })));
    await assertFails(setDoc(row(db('bob'), 'c4'), cost({ 예약id: 'x'.repeat(101), 예약탭: '숙소' })));
    await assertFails(setDoc(row(db('bob'), 'c4'), cost({ 예약id: 12, 예약탭: '숙소' })));
    await assertSucceeds(setDoc(row(db('bob'), 's3'), stay({})));
    await assertFails(updateDoc(row(db('bob'), 's3'), st('bob', { 금액: '많이' })));
    await assertFails(updateDoc(row(db('carol'), 's3'), st('carol', { 금액: 1000 })));
    await assertFails(setDoc(row(db('carol'), 'c5'), st('carol', { tab: '비용', 항목: 'x', 금액: 1, 예약id: 's3', 예약탭: '숙소' })));
  });
  test('투어도 지도 위치(같은 모양) · 항공은 거부', async () => {
    const here = { lat: 9.4627, lng: 123.3797, 이름: 'Oslob', 주소: 'Cebu, Philippines' };
    await assertSucceeds(setDoc(row(db('bob'), 't1'), st('bob', { tab: '투어', 투어명: '스노클링', 날짜: '2027-01-14', 위치: here })));
    await assertSucceeds(updateDoc(row(db('alice'), 't1'), st('alice', { 위치: { src: 'kakao', kakaoId: '27', q: '스노클링' } })));
    await assertSucceeds(updateDoc(row(db('bob'), 't1'), st('bob', { 위치: { lat: 9.4, lng: 123.3, placeId: 'ChIJx', at: 1796000000000 } })));
    await assertFails(updateDoc(row(db('bob'), 't1'), st('bob', { 위치: { src: 'kakao', kakaoId: '27', 이름: '스노클링' } })));
    await assertFails(setDoc(row(db('bob'), 'a1'), st('bob', { tab: '항공', 구간: '가는 편', 위치: here })));
  });
});

describe('통화 · 환율 (모임 문서 외화 · 환율 · 환율자동 · 환율시각, 행의 통화 코드)', () => {
  test('멤버는 현지 통화 · 자동 환율을 고친다 · 주인 · 관리자도 · 새 여행에 같이 만든다', async () => {
    await assertSucceeds(updateDoc(group(db('bob')), { 외화: 'USD', 환율: '', 환율시각: '' }));
    await assertSucceeds(updateDoc(group(db('bob')), { 환율: 1319.26, 환율시각: 1796860952000, 환율자동: true })); // 받은 환율
    await assertSucceeds(updateDoc(group(db('dave')), { 환율: 1350, 환율시각: '', 환율자동: false })); // 직접 넣은 값
    await assertSucceeds(updateDoc(group(db('alice')), { 외화: 'JPY', 환율: 9.05 }));
    await assertSucceeds(updateDoc(group(db('bob')), { 메모: '통화와 상관없는 쓰기' }));
    const base = { 이름: '새 여행', kind: 'trip', modules: MODS, owner: 'carol', admins: [], memberUids: ['carol'], inviteCode: CODE2, people: {} };
    await assertSucceeds(setDoc(group(db('carol'), 'g-usd'), { ...base, 외화: 'USD', 환율: '', 환율자동: true, 환율시각: '' }));
    await assertSucceeds(setDoc(group(db('carol'), 'g-old'), base)); // 칸이 없는 예전 모양
  });
  test('모르는 모양의 통화 · 글자 환율 · 음수 · 너무 큰 환율 · bool 이 아닌 자동 · 글자 시각 · 비멤버는 거부', async () => {
    for (const bad of [{ 외화: 'usd' }, { 외화: '달러' }, { 외화: 'KRW' }, { 외화: 'USDX' }, { 외화: 7 }, { 환율: '1300' }, { 환율: -1 }, { 환율: 2000000 },
      { 환율자동: 'true' }, { 환율자동: 1 }, { 환율시각: '어제' }, { 환율시각: -5 }]) {
      await assertFails(updateDoc(group(db('bob')), bad));
    }
    await assertFails(updateDoc(group(db('carol')), { 환율: 1300 }));
    const base = { 이름: '새 여행', kind: 'trip', modules: MODS, owner: 'carol', admins: [], memberUids: ['carol'], inviteCode: CODE2, people: {} };
    await assertFails(setDoc(group(db('carol'), 'g-bad'), { ...base, 외화: 'dollar' }));
    await assertFails(setDoc(group(db('carol'), 'g-bad2'), { ...base, 환율자동: 'yes' }));
  });
  test('환율자동 칸이 없던 여행의 되돌리기: 빈 글자는 거부 · 예전에 뜻하던 값(false)이면 통화 · 환율과 같이 통과', async () => {
    await assertSucceeds(updateDoc(group(db('bob')), { 외화: 'JPY', 환율: '', 환율시각: '', 환율자동: true }));
    await assertFails(updateDoc(group(db('bob')), { 외화: '', 환율: 24.5, 환율시각: '', 환율자동: '' }));
    await assertSucceeds(updateDoc(group(db('bob')), { 외화: '', 환율: 24.5, 환율시각: '', 환율자동: false }));
  });
  test('국내 · 해외(지역): 아는 값만 · 되돌리기의 빈 글자 · 새 여행에 같이 · 멤버는 정산과 모임 정보 권한이 모두 있어야', async () => {
    await assertSucceeds(updateDoc(group(db('bob')), { 지역: '국내' }));
    await assertSucceeds(updateDoc(group(db('dave')), { 지역: '해외', 외화: 'USD', 환율: '', 환율시각: '', 환율자동: true }));
    await assertSucceeds(updateDoc(group(db('alice')), { 지역: '' }));
    for (const bad of ['제주', '국내 ', 'domestic', 1, true, null, ['국내']]) await assertFails(updateDoc(group(db('bob')), { 지역: bad }));
    await assertFails(updateDoc(group(db('carol')), { 지역: '국내' }));
    const base = { 이름: '강릉', kind: 'trip', modules: MODS, owner: 'carol', admins: [], memberUids: ['carol'], inviteCode: CODE2, people: {} };
    await assertSucceeds(setDoc(group(db('carol'), 'g-kr'), { ...base, 지역: '국내', 외화: '', 환율: '', 환율시각: '', 환율자동: false }));
    await assertSucceeds(setDoc(group(db('carol'), 'g-ov'), { ...base, 지역: '해외', 외화: 'JPY', 환율: '', 환율시각: '', 환율자동: true }));
    await assertFails(setDoc(group(db('carol'), 'g-badr'), { ...base, 지역: '서울' }));
    for (const perms of [{ money: 'admin' }, { info: 'admin' }]) {
      await asAdmin(d => updateDoc(group(d), { perms }));
      await assertFails(updateDoc(group(db('bob')), { 지역: '국내' }));
      await assertSucceeds(updateDoc(group(db('dave')), { 지역: '국내' }));
      await assertSucceeds(updateDoc(group(db('dave')), { 지역: '' }));
    }
  });
  test('비용 · 예약 가격 · 송금 표시의 통화: 원 · 페소(예전) · 외화 코드는 되고, 모르는 글자는 거부', async () => {
    const cost = (cur, extra = {}) => st('bob', { tab: '비용', 항목: '저녁', 금액: 12.5, 통화: cur, 결제자: 'Bob', 지불: '완료', ...extra });
    await assertSucceeds(setDoc(row(db('bob'), 'c-usd'), cost('USD')));
    await assertSucceeds(setDoc(row(db('bob'), 'c-peso'), cost('페소')));
    await assertSucceeds(setDoc(row(db('bob'), 'c-won'), cost('원')));
    await assertSucceeds(updateDoc(row(db('alice'), 'c-peso'), st('alice', { 통화: 'PHP' })));
    await assertSucceeds(setDoc(row(db('bob'), 's-usd'), st('bob', { tab: '숙소', 숙소명: '호텔', 금액: 220, 통화: 'USD', 결제자: 'Bob', 지불: '완료' })));
    await assertSucceeds(setDoc(row(db('bob'), 'xfer-usd-a-b'), st('bob', { tab: '송금', 보낸쪽: 'Bob', 받는쪽: 'Alice', 금액: 12.5, 통화: 'USD', 표시: '보냄' })));
    for (const bad of ['달러', 'usd', 'KRW', 'US', 5]) {
      await assertFails(setDoc(row(db('bob'), 'c-bad'), cost(bad)));
      await assertFails(setDoc(row(db('bob'), 's-bad'), st('bob', { tab: '숙소', 숙소명: '호텔', 금액: 220, 통화: bad, 결제자: 'Bob', 지불: '완료' })));
      await assertFails(setDoc(row(db('bob'), 'xfer-bad'), st('bob', { tab: '송금', 보낸쪽: 'Bob', 받는쪽: 'Alice', 금액: 10, 통화: bad, 표시: '보냄' })));
    }
    await assertFails(updateDoc(row(db('bob'), 'c-usd'), st('bob', { 통화: '엔' })));
  });
  test('꽉 찬 모임 문서 + 관리자 길에서 팀과 환율을 같이 바꿔도 식 개수 한도 안', async () => {
    const many = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`t${i}`, { name: `팀${i}`, members: Array.from({ length: 5 }, (_, j) => `사람${i}-${j}`), o: i }]));
    await asAdmin(d => updateDoc(group(d), { bar: ['money'], joinMode: { friends: 'password' }, passHash: 'a'.repeat(64), next: { date: '2027-01-01', time: '10:00', title: 'x' }, 외화: 'USD', 환율: 1300, 환율자동: true, 환율시각: 1796860952000,
      activity: Object.fromEntries(['notice', 'poll', 'rsvp', 'plan', 'book', 'feed', 'money', 'prep', 'share', 'dues'].map(k => [k, Timestamp.fromMillis(Date.now() - 864e5)])) }));
    await assertSucceeds(updateDoc(group(db('dave')), { teams: many(6), 정산방식: '사람', teamsBy: 'dave', teamsAt: serverTimestamp(), 외화: 'EUR', 환율: 1500.5, 환율자동: false, 환율시각: '', 'activity.money': serverTimestamp() }));
    await assertSucceeds(updateDoc(group(db('dave')), { 이름: '세부 2', 지역: '해외', 외화: 'USD', 환율: 1320.5, 환율자동: true, 환율시각: 1796860952000 }));
    await assertSucceeds(updateDoc(group(db('bob')), { 이름: '강릉', 지역: '국내' }));
  });
});

describe('일정의 보류 (보류 = 예 면 날짜 없이)', () => {
  const plan = extra => st('bob', { tab: '일정', 날짜: '', 시간: '', 제목: '가고 싶은 곳', 장소: '', 메모: '', 순서: 9, ...extra });
  test('멤버는 보류로 만들고(날짜 없이) 일정에 넣고(보류 풀기) 다시 보류로', async () => {
    await assertSucceeds(setDoc(row(db('bob'), 'h1'), plan({ 보류: '예' })));
    await assertSucceeds(updateDoc(row(db('alice'), 'h1'), st('alice', { 보류: '', 날짜: '2027-01-15', 순서: 3 })));
    await assertSucceeds(updateDoc(row(db('bob'), 'h1'), st('bob', { 보류: '예' })));
    await assertSucceeds(setDoc(row(db('bob'), 'h2'), plan({ 날짜: '2027-01-14', 보류: '' })));
  });
  test('추천에서 넣은 일정: 영어이름 칸이 붙어도 만들고, 비우고, 되돌린다', async () => {
    await assertSucceeds(setDoc(row(db('bob'), 'en1'), plan({ 날짜: '2027-01-14', 영어이름: 'Test Tower' })));
    await assertSucceeds(updateDoc(row(db('alice'), 'en1'), st('alice', { 제목: '다른 곳', 영어이름: '' })));
    await assertSucceeds(updateDoc(row(db('bob'), 'en1'), st('bob', { 제목: '가고 싶은 곳', 영어이름: 'Test Tower' })));
    await assertFails(setDoc(row(db('carol'), 'en2'), st('carol', { tab: '일정', 제목: 'x', 영어이름: 'Test Tower' })));
  });
  test('모르는 값 · 참거짓 · 일정이 아닌 표 · 비멤버는 거부', async () => {
    await assertFails(setDoc(row(db('bob'), 'h3'), plan({ 보류: '아니오' })));
    await assertFails(setDoc(row(db('bob'), 'h3'), plan({ 보류: true })));
    await assertFails(setDoc(row(db('bob'), 'h3'), st('bob', { tab: '준비', 할일: '짐', 보류: '예' })));
    await assertSucceeds(setDoc(row(db('bob'), 'h4'), plan({ 보류: '예' })));
    await assertFails(updateDoc(row(db('bob'), 'h4'), st('bob', { 보류: 1 })));
    await assertFails(updateDoc(row(db('carol'), 'h4'), st('carol', { 보류: '' })));
    await assertFails(setDoc(row(db('carol'), 'h5'), st('carol', { tab: '일정', 제목: 'x', 보류: '예' })));
  });
});

describe('알림함: 친구 요청 수락 알림 (inbox/fa-<보낸 사람>, type friendAccepted)', () => {
  const fa = (from, extra = {}) => ({ type: 'friendAccepted', fromUid: from, fromName: from, fromPhoto: '', at: serverTimestamp(), ...extra });
  beforeEach(async () => { await asAdmin(d => setDoc(uref(d, 'carol', 'friends', 'alice'), { name: 'Alice', photo: '', at: Timestamp.now() })); });
  test('받는 사람이 나를 친구로 두면 보냄 · 받는 사람이 읽고 지움 · 보낸 사람도 지움', async () => {
    await assertSucceeds(setDoc(uref(db('alice'), 'carol', 'inbox', 'fa-alice'), fa('alice')));
    const list = await assertSucceeds(getDocs(collection(db('carol'), 'users', 'carol', 'inbox')));
    if (list.docs[0].data().type !== 'friendAccepted') throw new Error('type');
    await assertFails(getDoc(uref(db('alice'), 'carol', 'inbox', 'fa-alice')));
    await assertSucceeds(deleteDoc(uref(db('carol'), 'carol', 'inbox', 'fa-alice')));
    await assertSucceeds(setDoc(uref(db('alice'), 'carol', 'inbox', 'fa-alice'), fa('alice')));
    await assertSucceeds(deleteDoc(uref(db('alice'), 'carol', 'inbox', 'fa-alice')));
  });
  test('친구 목록에 없음 · 다른 문서 id · 남인 척 · 다른 칸 · 지어낸 시각 · 사진 주소 모양은 거부', async () => {
    await assertFails(setDoc(uref(db('bob'), 'carol', 'inbox', 'fa-bob'), fa('bob')));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', 'fa-bob'), fa('alice')));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', G), fa('alice')));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', 'fa-alice'), fa('alice', { fromUid: 'bob' })));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', 'fa-alice'), fa('alice', { code: CODE })));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', 'fa-alice'), fa('alice', { at: madeUp() })));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', 'fa-alice'), fa('alice', { fromPhoto: 'javascript:x' })));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', 'fa-alice'), fa('alice', { type: 'other' })));
    await asAdmin(d => setDoc(uref(d, 'carol', 'inbox', 'fa-alice'), { ...fa('alice'), at: Timestamp.now() }));
    await assertFails(deleteDoc(uref(db('bob'), 'carol', 'inbox', 'fa-alice')));
  });
  test('선물 알림(aiGift)은 서버만 씀: 친구도 만들거나 고치지 못하고, 받는 사람만 읽고 지움', async () => {
    const gift = { type: 'aiGift', fromUid: 'alice', at: serverTimestamp() }, at = who => uref(db(who), 'carol', 'inbox', 'gift-alice');
    await assertFails(setDoc(at('alice'), gift)); await assertFails(setDoc(at('carol'), gift)); await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', 'fa-alice'), gift));
    await asAdmin(d => setDoc(uref(d, 'carol', 'inbox', 'gift-alice'), { ...gift, at: Timestamp.now() }));
    await assertFails(setDoc(at('alice'), gift)); await assertFails(getDoc(at('alice'))); await assertFails(getDoc(at('bob')));
    await assertSucceeds(getDoc(at('carol'))); await assertFails(deleteDoc(at('bob'))); await assertSucceeds(deleteDoc(at('carol')));
  });
  test('모임 id 를 gift- · fa- 로 지어도 남이 보낸 알림을 초대로 덮어쓰지 못한다 (서버가 쓴 aiGift 포함)', async () => {
    const eve = 'erin', inv = () => ({ groupName: '덫', kind: 'trip', fromUid: eve, fromName: eve, code: CODE, at: serverTimestamp() });
    const at = nid => uref(db(eve), 'carol', 'inbox', nid), traps = ['gift-alice', 'fa-alice'];
    await asAdmin(async d => {
      await setDoc(uref(d, 'carol', 'friends', eve), { name: 'Erin', photo: '', at: Timestamp.now() });
      // 문서 id 만 다르고 나머지는 초대를 보낼 수 있는 모임 (마지막은 앱이 만드는 모양의 id)
      for (const id of [...traps, 'gift-', 'fa-x', 'trip-mj1abcd2x', 'gifts']) await setDoc(group(d, id), { 이름: '덫', kind: 'trip', modules: MODS, owner: eve, admins: [], memberUids: [eve], inviteCode: CODE, people: { [eve]: { name: eve, photo: '' } } });
      await setDoc(uref(d, 'carol', 'inbox', 'gift-alice'), { type: 'aiGift', fromUid: 'alice', at: Timestamp.now() });
      await setDoc(uref(d, 'carol', 'inbox', 'fa-alice'), { ...fa('alice'), at: Timestamp.now() });
    });
    for (const nid of traps) { await assertFails(setDoc(at(nid), inv())); await assertFails(deleteDoc(at(nid))); }
    const left = await getDocs(collection(db('carol'), 'users', 'carol', 'inbox'));
    if (left.docs.map(d => `${d.id}:${d.data().type}:${d.data().fromUid}`).sort().join() !== 'fa-alice:friendAccepted:alice,gift-alice:aiGift:alice') throw new Error('알림이 바뀜');
    await asAdmin(async d => { for (const nid of traps) await deleteDoc(uref(d, 'carol', 'inbox', nid)); });
    for (const nid of [...traps, 'gift-', 'fa-x']) await assertFails(setDoc(at(nid), inv())); // 자리가 비어 있어도 새로 만들지 못함
    for (const nid of ['trip-mj1abcd2x', 'gifts']) await assertSucceeds(setDoc(at(nid), inv()));
  });
  test('초대는 예전 모양 그대로 (type 없이)', async () => {
    await assertSucceeds(setDoc(uref(db('alice'), 'carol', 'inbox', G), { groupName: '세부', kind: 'trip', fromUid: 'alice', fromName: 'alice', code: CODE, at: serverTimestamp() }));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', G), { type: 'invite', groupName: '세부', kind: 'trip', fromUid: 'alice', fromName: 'alice', code: CODE, at: serverTimestamp() }));
  });
});

describe('내 템플릿 (users/{uid}/templates)', () => {
  const tpl = (extra = {}) => ({ name: '정기 모임', kind: 'meetup', modules: ['notice', 'plan', 'money'], bar: ['plan', 'money'], prep: [{ t: '장소 예약', g: '' }], plans: [{ d: 0, t: '18:30', title: '저녁', place: '' }], at: serverTimestamp(), ...extra });
  const tref = (who, owner, id = 't1') => doc(db(who), 'users', owner, 'templates', id);
  test('나만 만들고 읽고 고치고 지운다', async () => {
    await assertSucceeds(setDoc(tref('alice', 'alice'), tpl()));
    await assertSucceeds(getDoc(tref('alice', 'alice')));
    await assertSucceeds(getDocs(collection(db('alice'), 'users', 'alice', 'templates')));
    await assertSucceeds(setDoc(tref('alice', 'alice'), tpl({ name: '새 이름' })));
    const { bar, prep, plans, ...bare } = tpl();
    await assertSucceeds(setDoc(tref('alice', 'alice', 't2'), bare));
    await assertSucceeds(deleteDoc(tref('alice', 'alice')));
  });
  test('남은 읽지도 쓰지도 지우지도 못한다', async () => {
    await asAdmin(d => setDoc(doc(d, 'users', 'alice', 'templates', 't1'), { ...tpl(), at: Timestamp.now() }));
    for (const who of ['bob', null]) {
      await assertFails(getDoc(tref(who, 'alice')));
      await assertFails(getDocs(collection(db(who), 'users', 'alice', 'templates')));
      await assertFails(setDoc(tref(who, 'alice', 't3'), tpl()));
      await assertFails(deleteDoc(tref(who, 'alice')));
    }
  });
  test('모양 검사 (이름 · 종류 · 기능 · 탭바 · 목록 크기 · 모르는 칸 · 시각 · id)', async () => {
    await assertFails(setDoc(tref('alice', 'alice'), tpl({ name: '' })));
    await assertFails(setDoc(tref('alice', 'alice'), tpl({ name: 'x'.repeat(41) })));
    await assertFails(setDoc(tref('alice', 'alice'), tpl({ kind: 'party' })));
    await assertFails(setDoc(tref('alice', 'alice'), tpl({ modules: [] })));
    await assertFails(setDoc(tref('alice', 'alice'), tpl({ bar: ['a', 'b', 'c', 'd', 'e'] })));
    await assertFails(setDoc(tref('alice', 'alice'), tpl({ prep: Array.from({ length: 101 }, (_, i) => ({ t: String(i), g: '' })) })));
    await assertFails(setDoc(tref('alice', 'alice'), tpl({ members: ['bob'] })));
    await assertFails(setDoc(tref('alice', 'alice'), tpl({ at: madeUp() })));
    await assertFails(setDoc(tref('alice', 'alice', 'bad.id'), tpl()));
  });
});

describe('사진 크기 (bytes)', () => {
  test('새 사진 문서의 bytes 는 실제 크기와 같아야 함 (없어도 됨)', async () => {
    const rec = { post: 'postB', uid: 'bob', mime: 'image/jpeg', w: 10, h: 10, at: 'now', data: bytes(1234) };
    await assertSucceeds(upPhoto(db('bob'), 'sz1', { ...rec, bytes: 1234 }));
    await assertFails(upPhoto(db('bob'), 'sz2', { ...rec, bytes: 10 }));
    await assertFails(upPhoto(db('bob'), 'sz3', { ...rec, bytes: '1234' }));
    await assertSucceeds(upPhoto(db('bob'), 'sz4', rec));
  });
});

/* ═══════════════════ 권한 · 참여 · 보안 (1단계) ═══════════════════ */
// 비밀번호 해시 2(PBKDF2): 화면(passHashOf)과 같은 값 — SHA-256 · 310,000번 · 소금 uritrip:<모임 id> · 32바이트
const pbk = (gid, pw) => pbkdf2Sync(pw.normalize('NFC'), `uritrip:${gid}`, 310000, 32, 'sha256').toString('hex');
const nowMs = () => Date.now();
// 규칙 없이 읽기 (asAdmin 은 값을 돌려주지 않아서)
const aget = async refOf => { let snap = null; await asAdmin(async d => { snap = await getDoc(refOf(d)); }); return snap; };

describe('비밀번호 30초 제한: 시도와 들어오기를 같은 batch 로 보내면 거부', () => {
  const both = (who, pass) => {
    const d = db(who);
    const b = writeBatch(d);
    b.set(join(d, who), { pass, passAt: serverTimestamp() }, { merge: true });
    b.update(group(d), { memberUids: arrayUnion(who) });
    return b.commit();
  };
  beforeEach(async () => {
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'password' }, passHash: HASH }));
    await listAlice('carol');
  });
  test('맞는 비밀번호라도 같은 batch 면 거부 (규칙은 batch 전의 시도 기록을 봄) · 따로 쓰면 허용', async () => {
    await assertFails(both('carol', sha(`${G}:${PASS}`)));
    const j = await aget(d => join(d, 'carol'));
    if (j.exists()) throw new Error('거부된 batch 의 시도 기록이 남으면 안 됨');
    await assertSucceeds(setDoc(join(db('carol'), 'carol'), { pass: sha(`${G}:${PASS}`), passAt: serverTimestamp() }, { merge: true }));
    await assertSucceeds(updateDoc(group(db('carol')), { memberUids: arrayUnion('carol') }));
  });
  test('틀린 시도가 남아 있으면 30초 뒤에 맞는 시도 + 들어오기를 한 batch 로 보내도 거부', async () => {
    await assertSucceeds(setDoc(join(db('carol'), 'carol'), { pass: sha(`${G}:wrong`), passAt: serverTimestamp() }, { merge: true }));
    await asAdmin(d => updateDoc(join(d, 'carol'), { passAt: Timestamp.fromMillis(nowMs() - 31000) }));
    await assertFails(both('carol', sha(`${G}:${PASS}`)));
  });
});

describe('비밀번호 해시 방식 2 (PBKDF2) · 예전 방식과 같이', () => {
  const H2 = pbk(G, PASS);
  const attempt = (who, data) => setDoc(join(db(who), who), { ...data, passAt: serverTimestamp() }, { merge: true });
  const enter = who => updateDoc(group(db(who)), { memberUids: arrayUnion(who) });
  beforeEach(async () => { await listAlice('carol'); });
  test('주인 · 관리자는 해시 방식(passV 1 · 2)을 정하고, 멤버 · 모르는 방식은 거부', async () => {
    await assertSucceeds(updateDoc(group(db('alice')), { joinMode: { friends: 'password' }, passHash: H2, passV: 2 }));
    await assertSucceeds(updateDoc(group(db('dave')), { passV: 1, passHash: HASH }));
    await assertFails(updateDoc(group(db('bob')), { passV: 2 }));
    await assertFails(updateDoc(group(db('alice')), { passV: 3 }));
    await assertFails(updateDoc(group(db('alice')), { passV: '2' }));
  });
  test('방식 2: 시도의 pass(PBKDF2)가 맞으면 들어옴 · 예전 해시(pass1)만 맞으면 거부', async () => {
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'password' }, passHash: H2, passV: 2 }));
    await assertSucceeds(attempt('carol', { pass: sha(`${G}:wrong`), pass1: HASH }));
    await assertFails(enter('carol'));
    await asAdmin(d => updateDoc(join(d, 'carol'), { passAt: Timestamp.fromMillis(nowMs() - 31000) }));
    await assertSucceeds(attempt('carol', { pass: H2, pass1: deleteField() }));
    await assertSucceeds(enter('carol'));
  });
  test('예전 방식(passV 없음): 새 앱은 pass1 로, 예전 앱은 pass 로 맞추면 들어옴', async () => {
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'password' }, passHash: HASH }));
    await assertSucceeds(attempt('carol', { pass: H2, pass1: HASH }));
    await assertSucceeds(enter('carol'));
    await listAlice('erin');
    await assertSucceeds(attempt('erin', { pass: HASH }));
    await assertSucceeds(enter('erin'));
  });
  test('시도 모양: pass1 도 16진수 64자 · 모르는 칸은 거부', async () => {
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'password' }, passHash: H2, passV: 2 }));
    await assertFails(attempt('carol', { pass: H2, pass1: 'x' }));
    await assertFails(attempt('carol', { pass: H2, pass2: HASH }));
  });
  test('친구 카드에 해시 방식(pv 1 · 2)을 적음 · 모르는 값은 거부', async () => {
    const card = extra => setDoc(uref(db('alice'), 'alice', 'cards', G), { name: '세부', kind: 'trip', date: '', next: null, memberCount: 3, mode: 'password', at: serverTimestamp(), ...extra });
    await assertSucceeds(card({ pv: 2 }));
    await assertSucceeds(card({}));
    await assertFails(card({ pv: 5 }));
  });
});

describe('people 모양 · 이름 찾기표 pn (송금 표시에서 남인 척 막기)', () => {
  const xf = (from, to, extra = {}) => ({ tab: '송금', 보낸쪽: from, 받는쪽: to, 금액: 1000, 통화: '원', 표시: '보냄', ...extra });
  test('내 people 칸: name 1~20자 · photo https · 다른 칸 · 맵이 아님은 거부', async () => {
    const me = v => updateDoc(group(db('bob')), new FieldPath('people', 'bob'), v);
    await assertSucceeds(me({ name: 'Bob', photo: 'https://lh3.example.com/a' }));
    await assertFails(me({ name: '', photo: '' }));
    await assertFails(me({ name: 'x'.repeat(21), photo: '' }));
    await assertFails(me({ name: 'Bob', photo: 'javascript:alert(1)' }));
    await assertFails(me({ name: 'Bob', photo: '', admin: true }));
    await assertFails(me('Bob'));
    await assertFails(me({ photo: '' }));
  });
  test('pn: 내 칸만, 내 people 이름과 같고 다른 멤버의 이름이 아니어야 함', async () => {
    await assertSucceeds(updateDoc(group(db('bob')), new FieldPath('people', 'bob'), { name: '밥', photo: '' }, new FieldPath('pn', 'bob'), '밥'));
    await assertFails(updateDoc(group(db('bob')), new FieldPath('people', 'bob'), { name: 'Alice', photo: '' }, new FieldPath('pn', 'bob'), 'Alice')); // 남의 이름
    await assertFails(updateDoc(group(db('bob')), new FieldPath('pn', 'bob'), '보비'));                       // people 이름과 다름
    await assertFails(updateDoc(group(db('bob')), new FieldPath('pn', 'alice'), 'Bob2'));                     // 남의 칸
    await assertFails(updateDoc(group(db('bob')), new FieldPath('pn', 'dave'), deleteField()));               // 지금 멤버의 칸은 못 지움
    await assertFails(updateDoc(group(db('bob')), { pn: 'x' }));
    await assertSucceeds(updateDoc(group(db('bob')), new FieldPath('people', 'bob'), { name: 'Robert', photo: '' })); // people 만 바꾸면 pn 은 그대로(예전 이름)
  });
  test('남의 이름으로 바꾼 뒤에도 그 사람의 송금을 표시하지 못함 (pn 은 그대로라서)', async () => {
    await asAdmin(d => updateDoc(group(d), { admins: [] }));
    await assertSucceeds(updateDoc(group(db('bob')), new FieldPath('people', 'bob'), { name: 'Alice', photo: '' }));
    await assertFails(setDoc(row(db('bob'), 'imp1'), st('bob', xf('Alice', 'Dave'))));
    await assertSucceeds(setDoc(row(db('alice'), 'imp2'), st('alice', xf('Alice', 'Dave'))));
    await assertFails(updateDoc(row(db('bob'), 'imp2'), st('bob', { 표시: '받음' })));
    await assertFails(deleteDoc(row(db('bob'), 'imp2')));
  });
  test('pn 이 없는 예전 모임: 이름으로는 표시 못 함 · 앱이 내 칸을 채우면 됨', async () => {
    await asAdmin(d => updateDoc(group(d), { admins: [], pn: deleteField() }));
    await assertFails(setDoc(row(db('bob'), 'old1'), st('bob', xf('Bob', 'Alice'))));
    await assertSucceeds(updateDoc(group(db('bob')), new FieldPath('pn', 'bob'), 'Bob'));
    await assertSucceeds(setDoc(row(db('bob'), 'old1'), st('bob', xf('Bob', 'Alice'))));
  });
  test('나간 · 내보낸 사람의 pn 칸은 누구나 지움 (이름 풀기) · 나갈 때 내 칸도 지움', async () => {
    await assertSucceeds(updateDoc(group(db('bob')), new FieldPath('memberUids'), arrayRemove('bob'), new FieldPath('pn', 'bob'), deleteField()));
    await asAdmin(d => updateDoc(group(d), { memberUids: ['alice', 'dave'], admins: ['dave'], 'pn.erin': 'Erin' }));
    await assertSucceeds(updateDoc(group(db('dave')), new FieldPath('pn', 'erin'), deleteField()));
    await assertFails(updateDoc(group(db('dave')), new FieldPath('pn', 'alice'), deleteField()));
  });
  test('같은 이름이 둘 있으면 뒤에 온 사람은 그 이름으로 채우지 못함 (화면이 이름 뒤에 숫자를 붙임)', async () => {
    await asAdmin(d => updateDoc(group(d), { 'pn.dave': deleteField(), 'people.dave': { name: 'Bob', photo: '' } }));
    await assertFails(updateDoc(group(db('dave')), new FieldPath('pn', 'dave'), 'Bob'));
    await assertSucceeds(updateDoc(group(db('dave')), new FieldPath('people', 'dave'), { name: 'Bob 2', photo: '' }, new FieldPath('pn', 'dave'), 'Bob 2'));
  });
});

describe('프로필 사진 (photo: 기본 그림 av:0~5 · 올린 사진 data URL 6,000자 · 구글 https)', () => {
  const dataURL = (n, mime = 'webp') => `data:image/${mime};base64,${'A'.repeat(n - `data:image/${mime};base64,`.length)}`;
  const GOOD = ['', 'av:0', 'av:5', dataURL(6000), dataURL(800, 'jpeg'), dataURL(900).slice(0, -2) + '==', 'https://lh3.example.com/a'];
  const BAD = ['av:6', 'av:', 'av:01', 'av:-1', dataURL(6001), 'data:image/png;base64,AAAA', 'data:image/svg+xml;base64,AAAA', 'data:image/webp;base64,AA AA',
    'data:image/webp,AAAA', 'data:text/html;base64,AAAA', 'javascript:alert(1)', 'http://x.example/a', `https://x.example/${'a'.repeat(990)}`, 5];
  test('모임의 내 people 칸: 세 모양은 받고 나머지는 거부', async () => {
    const me = v => updateDoc(group(db('bob')), new FieldPath('people', 'bob'), { name: 'Bob', photo: v });
    for (const v of GOOD) await assertSucceeds(me(v));
    for (const v of BAD) await assertFails(me(v));
  });
  test('공개 프로필 · 계정 문서 · 친구 요청 · 친구 목록 · 수락 알림 · 승인 요청도 같은 검사', async () => {
    const pic = dataURL(5000);
    await assertSucceeds(setDoc(doc(db('alice'), 'profiles', 'alice'), { name: 'Alice', photo: pic }));
    await assertSucceeds(setDoc(doc(db('alice'), 'profiles', 'alice'), { name: 'Alice', photo: 'av:3' }));
    await assertFails(setDoc(doc(db('alice'), 'profiles', 'alice'), { name: 'Alice', photo: 'av:9' }));
    await assertFails(setDoc(doc(db('alice'), 'profiles', 'alice'), { name: 'Alice', photo: dataURL(6001) }));
    // 계정 문서: 사진 모양 + 내가 고른 사진인지(photoOwn, 참 · 거짓)
    await assertSucceeds(setDoc(doc(db('alice'), 'users', 'alice'), { name: 'Alice', photo: pic, photoOwn: true }, { merge: true }));
    await assertSucceeds(setDoc(doc(db('alice'), 'users', 'alice'), { photo: 'https://lh3.example.com/a', photoOwn: false }, { merge: true }));
    await assertFails(setDoc(doc(db('alice'), 'users', 'alice'), { photo: 'data:image/png;base64,AAAA' }, { merge: true }));
    await assertFails(setDoc(doc(db('alice'), 'users', 'alice'), { photoOwn: 'yes' }, { merge: true }));
    // 친구 요청 · 친구 목록(수락 batch 의 내 항목)
    await assertSucceeds(setDoc(uref(db('carol'), 'bob', 'requests', 'carol'), me2('Carol', 'av:2')));
    await assertSucceeds(deleteDoc(uref(db('carol'), 'bob', 'requests', 'carol')));
    await assertFails(setDoc(uref(db('carol'), 'bob', 'requests', 'carol'), me2('Carol', 'av:7')));
    await assertSucceeds(setDoc(uref(db('carol'), 'bob', 'requests', 'carol'), me2('Carol', pic)));
    await assertSucceeds(setDoc(uref(db('bob'), 'bob', 'friends', 'carol'), me2('Carol', pic)));
    await assertFails(setDoc(uref(db('bob'), 'bob', 'friends', 'carol'), me2('Carol', dataURL(7000))));
    await assertSucceeds(setDoc(uref(db('carol'), 'carol', 'friends', 'bob'), me2('Bob', 'av:0')));
    // 수락 알림의 fromPhoto (bob 은 carol 을 친구로 둠)
    const fa = p => setDoc(uref(db('carol'), 'bob', 'inbox', 'fa-carol'), { type: 'friendAccepted', fromUid: 'carol', fromName: 'Carol', fromPhoto: p, at: serverTimestamp() });
    await assertSucceeds(fa(pic));
    await assertFails(fa('data:image/gif;base64,AAAA'));
    // 승인제 참여 요청
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'approval' } }));
    await listAlice('carol');
    await assertSucceeds(setDoc(doc(db('carol'), 'groups', G, 'requests', 'carol'), me2('Carol', 'av:4')));
    await assertSucceeds(deleteDoc(doc(db('carol'), 'groups', G, 'requests', 'carol')));
    await assertFails(setDoc(doc(db('carol'), 'groups', G, 'requests', 'carol'), me2('Carol', 'av:x')));
  });
});

describe('크기 제한 (행 · 모임 정보)', () => {
  test('행: 칸 40개까지 · 메모 · 본문 5000자 · 댓글 2000자 · 제목 300자 · 글자가 아니면 거부', async () => {
    const d = db('bob');
    const many = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, 'x']));
    await assertSucceeds(setDoc(row(d, 'z1'), st('bob', { tab: '준비', 할일: 'x', 메모: 'm'.repeat(5000) })));
    await assertFails(setDoc(row(d, 'z2'), st('bob', { tab: '준비', 할일: 'x', 메모: 'm'.repeat(5001) })));
    await assertFails(setDoc(row(d, 'z3'), st('bob', { tab: '일정', 제목: 't'.repeat(301) })));
    await assertFails(setDoc(row(d, 'z4'), st('bob', { tab: '일정', 제목: 'x', 메모: 5 })));
    await assertSucceeds(setDoc(row(d, 'z5'), st('bob', { tab: '일정', 제목: 'x', ...many(36) })));
    await assertFails(setDoc(row(d, 'z6'), st('bob', { tab: '일정', 제목: 'x', ...many(37) })));
    await assertFails(setDoc(row(d, 'z7'), st('bob', { tab: '댓글', uid: 'bob', 글id: 'postA', 내용: 'c'.repeat(2001) })));
    await assertFails(setDoc(row(d, 'z8'), st('bob', { tab: '피드', uid: 'bob', 본문: 'b'.repeat(5001), 좋아요: [] })));
    await assertFails(updateDoc(row(d, 'plan1'), st('bob', { 메모: 'm'.repeat(5001) })));
    await assertSucceeds(updateDoc(row(d, 'plan1'), st('bob', { 메모: 'm'.repeat(10) })));
  });
  test('모임: 이름 100자 · 메모 5000자 · 멤버 1000자 (바뀔 때 · 만들 때)', async () => {
    await assertSucceeds(updateDoc(group(db('bob')), { 이름: 'n'.repeat(100), 메모: 'm'.repeat(5000) }));
    await assertFails(updateDoc(group(db('bob')), { 이름: 'n'.repeat(101) }));
    await assertFails(updateDoc(group(db('alice')), { 메모: 'm'.repeat(5001) }));
    await assertFails(updateDoc(group(db('bob')), { 멤버: 'a'.repeat(1001) }));
    await assertFails(updateDoc(group(db('bob')), { 이름: 3 }));
    const base = { 이름: '새', kind: 'meetup', modules: ['plan'], owner: 'carol', admins: [], memberUids: ['carol'], inviteCode: CODE2, people: {} };
    await assertFails(setDoc(group(db('carol'), 'big'), { ...base, 메모: 'm'.repeat(5001) }));
    await assertSucceeds(setDoc(group(db('carol'), 'ok1'), { ...base, people: { carol: { name: 'Carol', photo: '' } }, pn: { carol: 'Carol' } }));
    await assertFails(setDoc(group(db('carol'), 'bad1'), { ...base, people: { alice: { name: 'A', photo: '' } } }));
    await assertFails(setDoc(group(db('carol'), 'bad2'), { ...base, photoCount: 5 }));
  });
});

describe('사진 장수 (photoCount · photoLast, 300장까지)', () => {
  const rec = (uid, n = 100) => ({ post: 'postB', uid, mime: 'image/jpeg', w: 1, h: 1, data: bytes(n) });
  test('장수를 같이 올려야 올라감 · 한 batch 에 한 장 · 사진 없이 장수만은 거부', async () => {
    const d = db('bob');
    await assertFails(setDoc(photo(d, 'q1'), rec('bob')));
    await assertSucceeds(upPhoto(d, 'q1', rec('bob')));
    const b = writeBatch(d);
    b.set(photo(d, 'q2'), rec('bob')); b.set(photo(d, 'q3'), rec('bob'));
    b.update(group(d), { photoCount: increment(1), photoLast: 'q3' });
    await assertFails(b.commit());
    const b2 = writeBatch(d);
    b2.set(photo(d, 'q2'), rec('bob')); b2.set(photo(d, 'q3'), rec('bob'));
    b2.update(group(d), { photoCount: increment(2), photoLast: 'q3' });
    await assertFails(b2.commit());
    await assertFails(updateDoc(group(d), { photoCount: increment(1), photoLast: 'nothing' }));
    await assertFails(updateDoc(group(d), { photoCount: increment(-1), photoLast: 'phB' })); // 지우지 않고 내리기
    const g = (await aget(x => group(x))).data();
    if (g.photoCount !== 5 || g.photoLast !== 'q1') throw new Error(`장수 ${g.photoCount} ${g.photoLast}`);
  });
  test('지우면서 내림 · 지우기만 해도 됨 · 0 아래로는 안 됨', async () => {
    await assertSucceeds(dropPhoto(db('bob'), 'phB'));
    await assertSucceeds(deleteDoc(photo(db('alice'), 'phA')));
    await asAdmin(d => updateDoc(group(d), { photoCount: 0 }));
    await assertFails(dropPhoto(db('alice'), 'orphan'));
    await assertSucceeds(deleteDoc(photo(db('alice'), 'orphan')));
  });
  test('300장이면 더 못 올림 · 예전 모임(칸 없음)은 0부터', async () => {
    await asAdmin(d => updateDoc(group(d), { photoCount: 300 }));
    await assertFails(upPhoto(db('bob'), 'full', rec('bob')));
    await assertSucceeds(dropPhoto(db('bob'), 'phB'));
    await assertSucceeds(upPhoto(db('bob'), 'full', rec('bob')));
    await asAdmin(d => updateDoc(group(d), { photoCount: deleteField(), photoLast: deleteField() }));
    await assertSucceeds(upPhoto(db('bob'), 'legacy1', rec('bob')));
  });
  // 규칙의 diff 는 정수 5 와 실수 5.0 을 같은 값으로 봐서, 누구나 저장 형식만 바꿀 수 있음 (increment(-0) = 실수 0 을 더함)
  test('장수가 실수(5.0)로 바뀌어 있어도 올리기 · 지우기가 막히지 않음. 1씩 · 사진과 함께 · 300장은 그대로', async () => {
    await asAdmin(d => updateDoc(group(d), { viewers: ['bob'] }));
    await assertSucceeds(updateDoc(group(db('bob')), { photoCount: increment(-0) })); // 보기 전용 멤버가 형식만
    await assertSucceeds(upPhoto(db('alice'), 'r1', rec('alice'))); await assertSucceeds(dropPhoto(db('alice'), 'r1'));
    const mixed = n => { const d = db('alice'), b = writeBatch(d); b.set(photo(d, 'r2'), rec('alice')); b.update(group(d), { photoCount: n, photoLast: 'r2' }); return b.commit(); };
    for (const n of [increment(0.5), increment(1.5), increment(2), increment(-1), 4.5, '5', NaN, null]) await assertFails(mixed(n));
    await assertFails(updateDoc(group(db('alice')), { photoCount: increment(1), photoLast: 'r2' })); // 사진 없이
    await asAdmin(async d => { await updateDoc(group(d), { photoCount: 300 }); await updateDoc(group(d), { photoCount: increment(-0) }); });
    await assertFails(mixed(increment(1)));
  });
});

describe('보기 전용 멤버 (viewers)', () => {
  const xf = (from, to) => ({ tab: '송금', 보낸쪽: from, 받는쪽: to, 금액: 1000, 통화: '원', 표시: '보냄' });
  beforeEach(async () => {
    await asAdmin(async d => {
      await updateDoc(group(d), { viewers: ['bob'], modules: ['plan', 'book', 'feed', 'money', 'prep', 'notice', 'poll', 'rsvp', 'share'] });
      await setDoc(row(d, 'pollA'), { tab: '투표', uid: 'alice', 질문: 'q', 종류: '선택', 선택지: ['A', 'B'], 복수: '', 마감: '', 진행: '열림', 표: {} });
      await setDoc(row(d, 'noticeA'), { tab: '공지', uid: 'alice', 제목: 'n', 본문: '', 읽음: {} });
    });
  });
  test('주인 · 관리자가 정함 · 멤버 · 남은 못 함 · 모양 (멤버만, 주인 · 관리자 아님)', async () => {
    await assertSucceeds(updateDoc(group(db('alice')), { viewers: [] }));
    await assertSucceeds(updateDoc(group(db('dave')), { viewers: ['bob'] }));
    await assertFails(updateDoc(group(db('bob')), { viewers: [] }));
    await assertFails(updateDoc(group(db('carol')), { viewers: [] }));
    await assertFails(updateDoc(group(db('alice')), { viewers: ['carol'] }));
    await assertFails(updateDoc(group(db('alice')), { viewers: ['alice'] }));
    await assertFails(updateDoc(group(db('alice')), { viewers: ['dave'] }));
    await assertFails(updateDoc(group(db('alice')), { viewers: 'bob' }));
    await assertFails(updateDoc(group(db('alice')), { admins: arrayUnion('bob') }));      // 관리자로 정하면 보기 전용에서 빼야 함
    await assertSucceeds(updateDoc(group(db('alice')), { admins: arrayUnion('bob'), viewers: arrayRemove('bob') }));
  });
  test('내용(일정 · 예약 · 비용 · 준비 · 글 · 댓글 · 공유 · 투표 만들기)은 못 만들고 고치고 지움', async () => {
    const d = db('bob');
    await assertFails(setDoc(row(d, 'v1'), st('bob', { tab: '일정', 제목: 'x' })));
    await assertFails(setDoc(row(d, 'v2'), st('bob', { tab: '숙소', 숙소명: 'x' })));
    await assertFails(setDoc(row(d, 'v3'), st('bob', { tab: '비용', 항목: 'x', 금액: 1, 통화: '원' })));
    await assertFails(setDoc(row(d, 'v4'), st('bob', { tab: '준비', 할일: 'x' })));
    await assertFails(setDoc(row(d, 'v5'), st('bob', { tab: '피드', uid: 'bob', 본문: 'x', 좋아요: [] })));
    await assertFails(setDoc(row(d, 'v6'), st('bob', { tab: '댓글', uid: 'bob', 글id: 'postA', 내용: 'x' })));
    await assertFails(setDoc(row(d, 'v7'), st('bob', { tab: '공유', uid: 'bob', 종류: '메모', 제목: 'x' })));
    await assertFails(setDoc(row(d, 'v8'), st('bob', { tab: '투표', uid: 'bob', 질문: 'q', 종류: '선택', 선택지: ['A'], 표: {} })));
    await assertFails(updateDoc(row(d, 'plan1'), st('bob', { 제목: 'y' })));
    await assertFails(deleteDoc(row(d, 'plan1')));
    await assertFails(updateDoc(row(d, 'postA'), st('bob', { 토픽: '바다' })));
    await assertFails(upPhoto(d, 'vp', { post: 'postB', uid: 'bob', data: bytes(5) }));
  });
  test('사람마다 누르는 것(투표 · 공지 읽음 · 참석 · 좋아요 · 내 송금 표시)과 내 칸 · 내가 쓴 글 지우기는 그대로', async () => {
    const d = db('bob');
    await assertSucceeds(updateDoc(row(d, 'pollA'), { '표.bob': ['A'] }));
    await assertSucceeds(updateDoc(row(d, 'noticeA'), { '읽음.bob': serverTimestamp() }));
    await assertSucceeds(setDoc(row(d, 'rsvp-g-bob'), st('bob', { tab: '참석', uid: 'bob', 일정id: 'g', 답: '참석', 메모: '' })));
    await assertSucceeds(updateDoc(row(d, 'postA'), { 좋아요: arrayUnion('bob') }));
    await assertSucceeds(setDoc(row(d, 'xv1'), st('bob', xf('Bob', 'Alice'))));
    await assertSucceeds(updateDoc(group(d), new FieldPath('people', 'bob'), { name: 'Bob', photo: 'https://x.example/p' }));
    await assertSucceeds(updateDoc(group(d), { 'activity.poll': serverTimestamp() }));
    await assertSucceeds(deleteDoc(row(d, 'postB')));   // 보기 전용이 되기 전에 쓴 내 글
    await assertSucceeds(deleteDoc(photo(d, 'phB')));
  });
  test('모임 정보 · 정산 팀 · 환율 · 다음 일정 · 토픽은 못 바꿈', async () => {
    const d = db('bob');
    await assertFails(updateDoc(group(d), { 이름: 'x' }));
    await assertFails(updateDoc(group(d), { 토픽: '바다' }));
    await assertFails(updateDoc(group(d), { 환율: 1000 }));
    await assertFails(updateDoc(group(d), { 지역: '국내' }));
    await assertFails(updateDoc(group(d), { teams: {}, 정산방식: '', teamsBy: 'bob', teamsAt: serverTimestamp() }));
    await assertFails(updateDoc(group(d), { next: null }));
  });
  test('나갈 때 보기 전용 목록에서도 빠짐 · 내보낼 때도', async () => {
    await assertFails(updateDoc(group(db('bob')), { memberUids: arrayRemove('bob') }));
    await assertSucceeds(updateDoc(group(db('bob')), { memberUids: arrayRemove('bob'), viewers: arrayRemove('bob') }));
    await asAdmin(d => updateDoc(group(d), { memberUids: ['alice', 'bob', 'dave'], viewers: ['bob'] }));
    await assertFails(updateDoc(group(db('dave')), { memberUids: arrayRemove('bob') }));
    await assertSucceeds(updateDoc(group(db('dave')), { memberUids: arrayRemove('bob'), viewers: arrayRemove('bob') }));
  });
  test('주인을 보기 전용 멤버에게 넘기면 그 사람은 보기 전용에서 빠짐', async () => {
    await assertFails(updateDoc(group(db('alice')), { owner: 'bob', admins: ['dave', 'alice'] }));
    await assertFails(updateDoc(group(db('alice')), { owner: 'bob', admins: ['dave', 'alice'], viewers: ['dave'] }));
    await assertSucceeds(updateDoc(group(db('alice')), { owner: 'bob', admins: ['dave', 'alice'], viewers: arrayRemove('bob') }));
  });
});

describe('기능마다 관리자만 (perms)', () => {
  test('주인 · 관리자가 정하고 멤버는 못 바꿈 · 모양 (아는 키 · all | admin)', async () => {
    await assertSucceeds(updateDoc(group(db('alice')), { 'perms.plan': 'admin' }));
    await assertSucceeds(updateDoc(group(db('dave')), { 'perms.invite': 'admin', 'perms.info': 'all' }));
    await assertFails(updateDoc(group(db('bob')), { 'perms.plan': 'all' }));
    await assertFails(updateDoc(group(db('alice')), { 'perms.notice': 'all' }));
    await assertFails(updateDoc(group(db('alice')), { 'perms.plan': 'nobody' }));
    await assertFails(updateDoc(group(db('alice')), { perms: 'admin' }));
  });
  test('일정 관리자만: 멤버는 일정을 못 만들고 고치고 지움 · 다음 일정 요약도 · 관리자 · 주인은 됨', async () => {
    await asAdmin(d => updateDoc(group(d), { perms: { plan: 'admin' } }));
    await assertFails(setDoc(row(db('bob'), 'p2'), st('bob', { tab: '일정', 제목: 'x' })));
    await assertFails(updateDoc(row(db('bob'), 'plan1'), st('bob', { 제목: 'y' })));
    await assertFails(deleteDoc(row(db('bob'), 'plan1')));
    await assertFails(updateDoc(group(db('bob')), { next: null }));
    await assertSucceeds(setDoc(row(db('dave'), 'p3'), st('dave', { tab: '일정', 제목: 'x' })));
    await assertSucceeds(updateDoc(row(db('alice'), 'plan1'), st('alice', { 제목: 'y' })));
    await assertSucceeds(setDoc(row(db('bob'), 'c1'), st('bob', { tab: '비용', 항목: 'x', 금액: 1, 통화: '원' }))); // 다른 기능은 그대로
  });
  test('정산 관리자만: 비용 · 정산 팀 · 환율은 멤버가 못 바꿈, 송금 표시는 그대로', async () => {
    await asAdmin(d => updateDoc(group(d), { perms: { money: 'admin' }, admins: [] }));
    await assertFails(setDoc(row(db('bob'), 'c2'), st('bob', { tab: '비용', 항목: 'x', 금액: 1, 통화: '원' })));
    await assertFails(updateDoc(group(db('bob')), { teams: {}, 정산방식: '', teamsBy: 'bob', teamsAt: serverTimestamp() }));
    await assertFails(updateDoc(group(db('bob')), { 외화: 'EUR' }));
    await assertSucceeds(setDoc(row(db('bob'), 'xm'), st('bob', { tab: '송금', 보낸쪽: 'Bob', 받는쪽: 'Alice', 금액: 5, 통화: '원', 표시: '보냄' })));
    await assertSucceeds(setDoc(row(db('alice'), 'c3'), st('alice', { tab: '비용', 항목: 'x', 금액: 1, 통화: '원' })));
  });
  test('모임 정보 관리자만: 멤버는 이름 · 메모를 못 바꾸지만 내 이름 · 새 소식은 됨', async () => {
    await asAdmin(d => updateDoc(group(d), { perms: { info: 'admin' } }));
    await assertFails(updateDoc(group(db('bob')), { 이름: 'x' }));
    await assertFails(updateDoc(group(db('bob')), { 메모: 'x' }));
    await assertSucceeds(updateDoc(group(db('bob')), new FieldPath('people', 'bob'), { name: 'Bob', photo: 'https://x.example/b' }));
    await assertSucceeds(updateDoc(group(db('bob')), { 'activity.plan': serverTimestamp() }));
    await assertSucceeds(updateDoc(group(db('dave')), { 이름: 'x' }));
  });
  test('피드 · 투표 관리자만: 글 · 댓글 · 사진 · 토픽 · 투표 만들기는 못 함, 표 넣기 · 좋아요는 됨', async () => {
    await asAdmin(async d => {
      await updateDoc(group(d), { perms: { feed: 'admin', poll: 'admin' } });
      await setDoc(row(d, 'pollB'), { tab: '투표', uid: 'bob', 질문: 'q', 종류: '선택', 선택지: ['A', 'B'], 복수: '', 마감: '', 진행: '열림', 표: {} });
    });
    await assertFails(setDoc(row(db('bob'), 'f1'), st('bob', { tab: '피드', uid: 'bob', 본문: 'x', 좋아요: [] })));
    await assertFails(setDoc(row(db('bob'), 'f2'), st('bob', { tab: '댓글', uid: 'bob', 글id: 'postA', 내용: 'x' })));
    await assertFails(upPhoto(db('bob'), 'f3', { post: 'postB', uid: 'bob', data: bytes(5) }));
    await assertFails(updateDoc(group(db('bob')), { 토픽: '바다' }));
    await assertFails(setDoc(row(db('bob'), 'f4'), st('bob', { tab: '투표', uid: 'bob', 질문: 'q', 종류: '선택', 선택지: ['A'], 표: {} })));
    await assertFails(updateDoc(row(db('bob'), 'pollB'), st('bob', { 진행: '닫힘' })));                    // 내가 만든 투표도 닫기는 관리자만
    await assertSucceeds(updateDoc(row(db('bob'), 'pollB'), { '표.bob': ['B'] }));
    await assertSucceeds(updateDoc(row(db('bob'), 'postA'), { 좋아요: arrayUnion('bob') }));
    await assertSucceeds(upPhoto(db('dave'), 'f5', { post: 'postB', uid: 'dave', data: bytes(5) }));
  });
  test('초대 관리자만: 멤버 · 보기 전용은 친구에게 초대를 못 보냄, 관리자는 됨', async () => {
    const inv = who => ({ groupName: '세부', kind: 'trip', fromUid: who, fromName: who, code: CODE, at: serverTimestamp() });
    await asAdmin(async d => {
      for (const who of ['bob', 'dave']) await setDoc(uref(d, 'erin', 'friends', who), { name: who, photo: '', at: Timestamp.now() });
    });
    await assertSucceeds(setDoc(uref(db('bob'), 'erin', 'inbox', G), inv('bob')));
    await asAdmin(d => updateDoc(group(d), { perms: { invite: 'admin' } }));
    await assertFails(setDoc(uref(db('bob'), 'erin', 'inbox', G), inv('bob')));
    await assertSucceeds(setDoc(uref(db('dave'), 'erin', 'inbox', G), inv('dave')));
    await asAdmin(d => updateDoc(group(d), { perms: {}, viewers: ['bob'] }));
    await assertFails(setDoc(uref(db('bob'), 'erin', 'inbox', G), inv('bob')));
  });
});

describe('들어올 때의 역할 (joinRole) · 승인할 때 고르기', () => {
  const joinB = (who, change) => {
    const d = db(who);
    const b = writeBatch(d);
    b.set(join(d, who), { code: CODE, at: 'now' });
    b.update(group(d), change);
    return b.commit();
  };
  test('보기만이면 초대 링크로 들어올 때 viewers 에도 나를 넣어야 함', async () => {
    await assertSucceeds(updateDoc(group(db('dave')), { joinRole: 'viewer' }));
    await assertFails(joinB('carol', { memberUids: arrayUnion('carol') }));
    await assertSucceeds(joinB('carol', { memberUids: arrayUnion('carol'), viewers: arrayUnion('carol') }));
  });
  test('함께 고치기(기본)면 viewers 에 나를 넣지 못함 · 남을 넣지 못함 · 모르는 역할은 거부', async () => {
    await assertFails(joinB('carol', { memberUids: arrayUnion('carol'), viewers: arrayUnion('carol') }));
    await assertFails(joinB('carol', { memberUids: arrayUnion('carol'), viewers: arrayUnion('bob') }));
    await assertFails(updateDoc(group(db('alice')), { joinRole: 'admin' }));
    await assertFails(updateDoc(group(db('bob')), { joinRole: 'viewer' }));
  });
  test('비밀번호로 들어올 때도 같음', async () => {
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'password' }, passHash: HASH, joinRole: 'viewer' }));
    await listAlice('carol');
    await assertSucceeds(setDoc(join(db('carol'), 'carol'), { pass: HASH, passAt: serverTimestamp() }, { merge: true }));
    await assertFails(updateDoc(group(db('carol')), { memberUids: arrayUnion('carol') }));
    await assertSucceeds(updateDoc(group(db('carol')), { memberUids: arrayUnion('carol'), viewers: arrayUnion('carol') }));
  });
  test('승인: 수락하는 사람이 함께 고치기 · 보기만을 고름 (다른 사람을 보기 전용으로 바꾸지는 못함)', async () => {
    await asAdmin(d => updateDoc(group(d), { joinMode: { friends: 'approval' } }));
    for (const who of ['carol', 'erin']) { await listAlice(who); await assertSucceeds(setDoc(doc(db(who), 'groups', G, 'requests', who), me2(who))); }
    const ok = (by, who, extra = {}) => { const d = db(by); const b = writeBatch(d); b.update(group(d), { memberUids: arrayUnion(who), ...extra }); b.delete(doc(d, 'groups', G, 'requests', who)); return b.commit(); };
    await assertFails(ok('dave', 'carol', { viewers: arrayUnion('carol', 'bob') }));
    await assertSucceeds(ok('dave', 'carol', { viewers: arrayUnion('carol') }));
    await assertSucceeds(ok('alice', 'erin'));
    const g = (await aget(d => group(d))).data();
    if (g.viewers.join() !== 'carol' || !g.memberUids.includes('erin')) throw new Error(JSON.stringify(g.viewers));
  });
});

describe('다시 못 들어오게 (banned)', () => {
  test('주인 · 관리자는 내보내면서 막음 · 풀기 · 멤버는 못 함 · 멤버를 막지는 못함 · 50명까지', async () => {
    await assertSucceeds(updateDoc(group(db('dave')), { memberUids: arrayRemove('bob'), banned: arrayUnion('bob') }));
    await assertFails(updateDoc(group(db('alice')), { banned: arrayUnion('dave') }));             // 지금 멤버
    await assertSucceeds(updateDoc(group(db('alice')), { banned: arrayRemove('bob') }));
    await assertSucceeds(updateDoc(group(db('dave')), { banned: arrayUnion('zed') }));
    await asAdmin(d => updateDoc(group(d), { memberUids: ['alice', 'bob', 'dave'] }));
    await assertFails(updateDoc(group(db('bob')), { banned: [] }));
    await assertFails(updateDoc(group(db('alice')), { banned: Array.from({ length: 51 }, (_, i) => `x${i}`) }));
    await assertFails(updateDoc(group(db('alice')), { banned: 'zed' }));
  });
  test('막힌 사람은 초대 링크 · 비밀번호 · 승인 요청 · 받은 초대 어느 길로도 못 들어옴', async () => {
    await listAlice('carol');
    await asAdmin(async d => {
      await updateDoc(group(d), { banned: ['carol'], joinMode: { friends: 'password' }, passHash: HASH });
      await setDoc(uref(d, 'carol', 'friends', 'alice'), { name: 'Alice', photo: '', at: Timestamp.now() });
    });
    const d = db('carol');
    const b = writeBatch(d);
    b.set(join(d, 'carol'), { code: CODE, at: 'now' });
    b.update(group(d), { memberUids: arrayUnion('carol') });
    await assertFails(b.commit());
    await assertFails(setDoc(join(d, 'carol'), { pass: HASH, passAt: serverTimestamp() }));
    await asAdmin(x => setDoc(join(x, 'carol'), { pass: HASH, passAt: Timestamp.fromMillis(nowMs() - 60000) }));
    await assertFails(updateDoc(group(d), { memberUids: arrayUnion('carol') }));
    await asAdmin(x => updateDoc(group(x), { joinMode: { friends: 'approval' } }));
    await assertFails(setDoc(doc(d, 'groups', G, 'requests', 'carol'), me2('carol')));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', G), { groupName: '세부', kind: 'trip', fromUid: 'alice', fromName: 'Alice', code: CODE, at: serverTimestamp() }));
    await asAdmin(x => setDoc(doc(x, 'groups', G, 'requests', 'carol'), { name: 'carol', photo: '', at: Timestamp.now() }));
    const a = db('alice');
    const b2 = writeBatch(a);
    b2.update(group(a), { memberUids: arrayUnion('carol') });
    b2.delete(doc(a, 'groups', G, 'requests', 'carol'));
    await assertFails(b2.commit());
  });
});

describe('초대 링크 기한 (inviteExp)', () => {
  const joinB = who => { const d = db(who); const b = writeBatch(d); b.set(join(d, who), { code: CODE, at: 'now' }); b.update(group(d), { memberUids: arrayUnion(who) }); return b.commit(); };
  test('기한 전에는 들어오고, 지나면 거부 · 0 이면 계속', async () => {
    await assertSucceeds(updateDoc(group(db('dave')), { inviteExp: nowMs() + 7 * 864e5 }));
    await assertSucceeds(joinB('carol'));
    await asAdmin(d => updateDoc(group(d), { inviteExp: nowMs() - 1000 }));
    await assertFails(joinB('erin'));
    await assertSucceeds(updateDoc(group(db('alice')), { inviteExp: 0 }));
    await assertSucceeds(joinB('erin'));
  });
  test('기한이 지난 초대 코드로는 친구 초대도 거부 · 멤버는 기한을 못 바꿈 · 글자 · 음수는 거부', async () => {
    await asAdmin(async d => {
      await updateDoc(group(d), { inviteExp: nowMs() - 1000 });
      await setDoc(uref(d, 'erin', 'friends', 'bob'), { name: 'bob', photo: '', at: Timestamp.now() });
    });
    await assertFails(setDoc(uref(db('bob'), 'erin', 'inbox', G), { groupName: '세부', kind: 'trip', fromUid: 'bob', fromName: 'Bob', code: CODE, at: serverTimestamp() }));
    await assertFails(updateDoc(group(db('bob')), { inviteExp: 0 }));
    await assertFails(updateDoc(group(db('alice')), { inviteExp: '7d' }));
    await assertFails(updateDoc(group(db('alice')), { inviteExp: -5 }));
  });
  // 규칙의 diff 는 정수와 같은 수의 실수를 같은 값으로 봐서, 멤버 누구나 저장 형식만 바꿀 수 있음 (increment(-0) = 실수 0 을 더함).
  //   기한을 is int 로 보면 그 뒤로 멤버 · 권한 칸이 바뀌는 쓰기(들어오기 · 내보내기 · 나가기 · 권한 바꾸기)가 주인이 기한을 다시 정할 때까지 모두 막힘
  test('기한이 실수로 바뀌어 있어도 들어오기 · 권한 바꾸기 · 내보내기 · 나가기가 막히지 않음. 값은 못 바꾸고 지난 기한 · 음수 · NaN 은 그대로 거부', async () => {
    await asAdmin(d => updateDoc(group(d), { inviteExp: nowMs() + 7 * 864e5, viewers: ['bob'] }));
    await assertSucceeds(updateDoc(group(db('bob')), { inviteExp: increment(-0) })); // 보기 전용 멤버가 형식만
    await assertFails(updateDoc(group(db('bob')), { inviteExp: increment(1) })); // 값은 못 바꿈
    await assertSucceeds(joinB('carol'));
    await assertSucceeds(updateDoc(group(db('dave')), { 'perms.plan': 'admin' }));
    const d = db('dave'), b = writeBatch(d);
    b.update(group(d), { memberUids: arrayRemove('carol'), inviteCode: CODE2 }); b.delete(join(d, 'carol'));
    await assertSucceeds(b.commit());
    await assertSucceeds(updateDoc(group(db('bob')), { memberUids: arrayRemove('bob'), viewers: arrayRemove('bob') }));
    for (const v of [-5.5, NaN]) await assertFails(updateDoc(group(db('alice')), { inviteExp: v }));
    await asAdmin(async x => { await updateDoc(group(x), { inviteExp: nowMs() - 1000, inviteCode: CODE }); await updateDoc(group(x), { inviteExp: increment(-0) }); });
    await assertFails(joinB('erin')); // 실수여도 지난 기한은 지난 기한
  });
});

describe('관리자 그만두기 · 주인이 나가기 (넘긴 뒤)', () => {
  test('관리자는 관리자 목록에서 자기만 빼고, 남은 못 뺌 · 멤버는 못 함', async () => {
    await asAdmin(d => updateDoc(group(d), { admins: ['dave', 'bob'] }));
    await assertFails(updateDoc(group(db('dave')), { admins: arrayRemove('bob') }));
    await assertFails(updateDoc(group(db('dave')), { admins: ['bob', 'carol'] }));
    await assertSucceeds(updateDoc(group(db('dave')), { admins: arrayRemove('dave') }));
    await assertFails(updateDoc(group(db('dave')), { inviteCode: CODE2 }));
    await asAdmin(d => updateDoc(group(d), { admins: [] }));
    await assertFails(updateDoc(group(db('bob')), { admins: ['bob'] }));
  });
  test('주인은 먼저 넘기고(쓰기 1) 나감(쓰기 2)', async () => {
    await assertFails(updateDoc(group(db('alice')), { memberUids: arrayRemove('alice') }));
    await assertSucceeds(updateDoc(group(db('alice')), { owner: 'bob', admins: ['dave', 'alice'] }));
    await assertSucceeds(updateDoc(group(db('alice')), { memberUids: arrayRemove('alice'), admins: arrayRemove('alice'), 'pn.alice': deleteField() }));
  });
});

describe('꽉 찬 모임 문서 (30명 · 권한 칸 모두)에서도 식 개수 한도 안', () => {
  const uids = ['alice', 'bob', 'dave', ...Array.from({ length: 27 }, (_, i) => `m${i}`)];
  const teams = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`t${i}`, { name: `팀${i}`, members: Array.from({ length: 5 }, (_, j) => `M${i * 5 + j}`), o: i }]));
  beforeEach(async () => {
    await asAdmin(d => setDoc(group(d), {
      이름: '세부', kind: 'trip', modules: MODS, 멤버: 'Alice, Bob, Dave', owner: 'alice', admins: ['dave'], memberUids: uids, inviteCode: CODE,
      // 사진은 가장 큰 모양(올린 사진 data URL 6,000자) × 30명 ≈ 180KB
      people: Object.fromEntries(uids.map(u => [u, { name: u.toUpperCase(), photo: `data:image/webp;base64,${'A'.repeat(5977)}` }])),
      pn: Object.fromEntries(uids.map(u => [u, u.toUpperCase()])),
      bar: ['money'], joinMode: { friends: 'password' }, passHash: 'a'.repeat(64), passV: 2, next: { date: '2027-01-01', time: '10:00', title: 'x' },
      외화: 'USD', 환율: 1300, 환율자동: true, 환율시각: 1796860952000, teams, 정산방식: '팀',
      activity: Object.fromEntries(['notice', 'poll', 'rsvp', 'plan', 'book', 'feed', 'money', 'prep', 'share', 'dues'].map(k => [k, Timestamp.fromMillis(nowMs() - 864e5)])),
      viewers: uids.slice(10, 20), perms: { plan: 'all', book: 'all', money: 'all', prep: 'admin', feed: 'all', share: 'all', poll: 'all', info: 'all', invite: 'admin' },
      joinRole: 'viewer', banned: Array.from({ length: 50 }, (_, i) => `x${i}`), inviteExp: nowMs() + 864e5, photoCount: 120, photoLast: 'p1',
    }));
  });
  test('관리자: 팀 · 환율 · 새 소식 한 번에 · 권한 칸 · 내보내며 막기', async () => {
    await assertSucceeds(updateDoc(group(db('dave')), { teams: { ...teams, t5: { name: '새 팀', members: ['M1'], o: 5 } }, 정산방식: '사람', teamsBy: 'dave', teamsAt: serverTimestamp(), 외화: 'EUR', 환율: 1500.5, 환율자동: false, 환율시각: '', 'activity.money': serverTimestamp() }));
    await assertSucceeds(updateDoc(group(db('dave')), { 'perms.plan': 'admin', 'perms.money': 'admin', joinRole: 'member', inviteExp: 0, viewers: uids.slice(10, 25) }));
    await assertSucceeds(updateDoc(group(db('dave')), new FieldPath('memberUids'), uids.filter(u => u !== 'm0'), new FieldPath('banned'), arrayRemove('x0'), new FieldPath('pn', 'm0'), deleteField()));
    await assertSucceeds(updateDoc(group(db('dave')), new FieldPath('banned'), arrayUnion('m0')));
  });
  test('주인 · 멤버 · 보기 전용: 이름 바꾸기(pn) · 정보 · 사진 · 나가기', async () => {
    await assertSucceeds(updateDoc(group(db('alice')), new FieldPath('people', 'alice'), { name: '앨리스', photo: '' }, new FieldPath('pn', 'alice'), '앨리스'));
    await assertSucceeds(updateDoc(group(db('bob')), new FieldPath('people', 'bob'), { name: '밥', photo: '' }, new FieldPath('pn', 'bob'), '밥', new FieldPath('activity', 'plan'), serverTimestamp()));
    await assertFails(updateDoc(group(db('bob')), new FieldPath('people', 'bob'), { name: 'M5', photo: '' }, new FieldPath('pn', 'bob'), 'M5'));
    await assertSucceeds(updateDoc(group(db('bob')), { 이름: '세부 2', 메모: 'm', 'activity.plan': serverTimestamp() }));
    await assertSucceeds(upPhoto(db('bob'), 'pf', { post: 'postB', uid: 'bob', data: bytes(5) }));
    // 첨부 한 장 (파일 + 장수 + 행의 첨부 목록): 멤버는 됨, 보기 전용은 거부
    const att = (who, id) => { const d = db(who), b = writeBatch(d); b.set(photo(d, id), { data: bytes(5), bytes: 5, mime: 'image/jpeg', w: 1, h: 1, post: 'plan1', 행id: 'plan1', 탭: '일정', 종류: 'image', 이름: 'a.jpg', uid: who, at: 'x' });
      b.update(group(d), { photoCount: increment(1), photoLast: id }); b.update(row(d, 'plan1'), new FieldPath('첨부'), arrayUnion({ id, 종류: 'image', 이름: 'a.jpg', b: 5, w: 1, h: 1, uid: who }), new FieldPath('수정자'), who, new FieldPath('수정시각'), serverTimestamp()); return b.commit(); };
    await assertSucceeds(att('bob', 'pa1'));
    await assertSucceeds(att('dave', 'pa2'));
    await assertFails(att('m10', 'pa3'));
    await assertSucceeds(updateDoc(group(db('m10')), new FieldPath('people', 'm10'), { name: '보기', photo: '' }, new FieldPath('pn', 'm10'), '보기'));
    await assertSucceeds(updateDoc(group(db('bob')), new FieldPath('people', 'bob'), { name: '밥', photo: `data:image/jpeg;base64,${'B'.repeat(5976)}` }, new FieldPath('activity', 'plan'), serverTimestamp()));
    await assertSucceeds(updateDoc(group(db('dave')), new FieldPath('people', 'dave'), { name: 'DAVE', photo: 'av:5' }));
    await assertSucceeds(updateDoc(group(db('m11')), { memberUids: arrayRemove('m11'), viewers: arrayRemove('m11'), 'pn.m11': deleteField() }));
  });
  test('행: 이름으로 송금 표시 (30명) · 팀 송금 · 보기 전용의 표 넣기 · 일정 만들기', async () => {
    await asAdmin(d => setDoc(row(d, 'pollF'), { tab: '투표', uid: 'alice', 질문: 'q', 종류: '선택', 선택지: ['A', 'B'], 복수: '', 마감: '', 진행: '열림', 표: {} }));
    await assertSucceeds(setDoc(row(db('bob'), 'xf30'), st('bob', { tab: '송금', 보낸쪽: 'BOB', 받는쪽: 'ALICE', 금액: 5, 통화: '원', 표시: '보냄' })));
    await assertSucceeds(updateDoc(row(db('bob'), 'xf30'), st('bob', { 표시: '받음', 금액: 6 })));
    await assertSucceeds(updateDoc(row(db('m10'), 'pollF'), { '표.m10': ['A'] }));
    await assertSucceeds(setDoc(row(db('bob'), 'pl30'), st('bob', { tab: '일정', 제목: 'x', 메모: 'm'.repeat(4000), 위치: { lat: 10, lng: 120, 이름: 'x', 주소: 'y' } })));
    await assertFails(setDoc(row(db('bob'), 'pr30'), st('bob', { tab: '준비', 할일: 'x' })));
  });
});

describe('각자 챙길 것 (준비의 각자 · 체크.<uid> 자기 칸만)', () => {
  const each = extra => st('bob', { tab: '준비', 할일: '여권', 담당: '', 상태: '미완', 기한: '', 메모: '', 그룹: '', 각자: '예', ...extra });
  beforeEach(async () => { await asAdmin(d => setDoc(row(d, 'e1'), { tab: '준비', 할일: '여권', 각자: '예', 체크: {} })); });
  test('멤버는 각자 항목을 만들고 고침 · 모양(각자 = 예 · 체크는 빈 채로 만듦)', async () => {
    await assertSucceeds(setDoc(row(db('bob'), 'e2'), each()));
    await assertSucceeds(setDoc(row(db('bob'), 'e3'), each({ 각자: '' })));
    await assertSucceeds(updateDoc(row(db('alice'), 'e1'), st('alice', { 할일: '여권 챙기기' })));
    await assertFails(setDoc(row(db('bob'), 'e4'), each({ 각자: '네' })));
    await assertFails(setDoc(row(db('bob'), 'e4'), each({ 각자: true })));
    await assertFails(setDoc(row(db('bob'), 'e4'), each({ 체크: { bob: true } })));
    await assertFails(setDoc(row(db('carol'), 'e4'), st('carol', { tab: '준비', 할일: 'x', 각자: '예' })));
  });
  test('체크는 자기 칸만 true 로 넣고 빼기 (고친 사람 없이) · 남의 칸 · 다른 값 · 각자가 아닌 행 · 비멤버는 거부', async () => {
    await assertSucceeds(updateDoc(row(db('bob'), 'e1'), new FieldPath('체크', 'bob'), true));
    await assertSucceeds(updateDoc(row(db('alice'), 'e1'), new FieldPath('체크', 'alice'), true));
    await assertFails(updateDoc(row(db('bob'), 'e1'), new FieldPath('체크', 'alice'), deleteField()));
    await assertFails(updateDoc(row(db('bob'), 'e1'), new FieldPath('체크', 'dave'), true));
    await assertFails(updateDoc(row(db('bob'), 'e1'), new FieldPath('체크', 'bob'), false));
    await assertFails(updateDoc(row(db('bob'), 'e1'), new FieldPath('체크', 'bob'), '예'));
    await assertSucceeds(updateDoc(row(db('bob'), 'e1'), new FieldPath('체크', 'bob'), deleteField()));
    await assertFails(updateDoc(row(db('carol'), 'e1'), new FieldPath('체크', 'carol'), true));
    await asAdmin(d => setDoc(row(d, 'e5'), { tab: '준비', 할일: '숙소 예약', 각자: '' }));
    await assertFails(updateDoc(row(db('bob'), 'e5'), new FieldPath('체크', 'bob'), true));
    let snap = null; await asAdmin(async d => { snap = await getDoc(row(d, 'e1')); });
    if (JSON.stringify(snap.data().체크) !== JSON.stringify({ alice: true })) throw new Error(`체크가 남의 칸을 지움: ${JSON.stringify(snap.data().체크)}`);
  });
  test('내용 고치기(고친 사람 붙음)로 남의 체크를 바꾸거나 체크에 고친 사람을 붙이면 거부', async () => {
    await asAdmin(d => updateDoc(row(d, 'e1'), { '체크.alice': true }));
    await assertFails(updateDoc(row(db('bob'), 'e1'), st('bob', { 체크: {} })));
    await assertFails(updateDoc(row(db('bob'), 'e1'), st('bob', { '체크.bob': true })));
    await assertSucceeds(updateDoc(row(db('bob'), 'e1'), st('bob', { 기한: '2027-01-10' })));
  });
  test('보기 전용도 자기 체크는 함 (만들기 · 고치기는 못 함)', async () => {
    await asAdmin(d => updateDoc(group(d), { viewers: ['bob'] }));
    await assertSucceeds(updateDoc(row(db('bob'), 'e1'), new FieldPath('체크', 'bob'), true));
    await assertFails(updateDoc(row(db('bob'), 'e1'), st('bob', { 할일: 'y' })));
    await assertFails(setDoc(row(db('bob'), 'e6'), each()));
  });
});

describe('반복 일정 (시리즈 · 반복 · 건너뜀, 회차 id = plan-<시리즈>-<날짜>)', () => {
  const R = { 주기: '주', 요일: 6, n: 0, 끝: '' };
  const pl = (who, extra) => st(who, { tab: '일정', 제목: '정기 모임', 날짜: '2027-01-09', 시간: '19:00', 장소: '', 메모: '', 순서: 1, ...extra });
  test('첫 회차(id = 시리즈 · 규칙) · 뒤 회차(id = plan-시리즈-날짜) · 두 사람이 같은 회차를 채워도 같은 문서', async () => {
    await assertSucceeds(setDoc(row(db('bob'), 's1'), pl('bob', { 시리즈: 's1', 반복: R })));
    await assertSucceeds(setDoc(row(db('bob'), 'plan-s1-2027-01-16'), pl('bob', { 날짜: '2027-01-16', 시리즈: 's1' })));
    await assertSucceeds(setDoc(row(db('alice'), 'plan-s1-2027-01-16'), pl('alice', { 날짜: '2027-01-16', 시리즈: 's1' })));
    await assertSucceeds(setDoc(row(db('bob'), 's2'), pl('bob', { 시리즈: 's2', 반복: { 주기: '월', 요일: 6, n: -1, 끝: '2027-12-31' }, 건너뜀: ['2027-03-27'] })));
    await assertSucceeds(setDoc(row(db('bob'), 's3'), pl('bob', { 시리즈: 's3', 반복: { 주기: '격주', 요일: 0, n: 0, 끝: '' }, 건너뜀: [] })));
  });
  test('id 모양이 다르면 거부 (아무 id · 날짜가 다른 id · 회차의 날짜만 옮기기), 시리즈에서 빼면 옮김', async () => {
    await assertFails(setDoc(row(db('bob'), 'x1'), pl('bob', { 날짜: '2027-01-16', 시리즈: 's1' })));
    await assertFails(setDoc(row(db('bob'), 'plan-s1-2027-01-17'), pl('bob', { 날짜: '2027-01-16', 시리즈: 's1' })));
    await assertSucceeds(setDoc(row(db('bob'), 'plan-s1-2027-01-23'), pl('bob', { 날짜: '2027-01-23', 시리즈: 's1' })));
    await assertFails(updateDoc(row(db('bob'), 'plan-s1-2027-01-23'), st('bob', { 날짜: '2027-01-24' })));
    await assertSucceeds(updateDoc(row(db('bob'), 'plan-s1-2027-01-23'), st('bob', { 날짜: '2027-01-24', 시리즈: '' })));
    await assertSucceeds(setDoc(row(db('bob'), 's4'), pl('bob', { 시리즈: 's4', 반복: R })));
    await assertSucceeds(updateDoc(row(db('bob'), 's4'), st('bob', { 날짜: '2027-01-10', 반복: { ...R, 요일: 0 } }))); // 첫 회차(id = 시리즈)는 날짜를 바꿔도 됨
  });
  test('반복 · 건너뜀 모양 · 일정이 아닌 표 · 비멤버 · 보기 전용은 거부', async () => {
    await assertFails(setDoc(row(db('bob'), 'b1'), pl('bob', { 시리즈: 'b1', 반복: { ...R, 주기: '일' } })));
    await assertFails(setDoc(row(db('bob'), 'b1'), pl('bob', { 시리즈: 'b1', 반복: { ...R, 요일: 7 } })));
    await assertFails(setDoc(row(db('bob'), 'b1'), pl('bob', { 시리즈: 'b1', 반복: { ...R, n: 5 } })));
    await assertFails(setDoc(row(db('bob'), 'b1'), pl('bob', { 시리즈: 'b1', 반복: { ...R, 끝: '내년' } })));
    await assertFails(setDoc(row(db('bob'), 'b1'), pl('bob', { 시리즈: 'b1', 반복: { ...R, 몇번: 3 } })));
    await assertFails(setDoc(row(db('bob'), 'b1'), pl('bob', { 시리즈: 'b1', 반복: '매주' })));
    await assertFails(setDoc(row(db('bob'), 'b1'), pl('bob', { 시리즈: 'b1', 반복: R, 건너뜀: '2027-01-16' })));
    await assertFails(setDoc(row(db('bob'), 'b1'), pl('bob', { 시리즈: 'b1', 반복: R, 건너뜀: Array.from({ length: 61 }, (_, i) => `2027-02-${String(i % 28 + 1).padStart(2, '0')}`) })));
    await assertFails(setDoc(row(db('bob'), 'b1'), pl('bob', { 시리즈: 5, 반복: R })));
    await assertFails(setDoc(row(db('bob'), 'b2'), st('bob', { tab: '준비', 할일: 'x', 시리즈: 'b2' })));
    await assertFails(setDoc(row(db('bob'), 'b2'), st('bob', { tab: '준비', 할일: 'x', 반복: R })));
    await assertFails(setDoc(row(db('carol'), 'b3'), pl('carol', { 시리즈: 'b3', 반복: R })));
    await asAdmin(d => updateDoc(group(d), { viewers: ['bob'] }));
    await assertFails(setDoc(row(db('bob'), 'b4'), pl('bob', { 시리즈: 'b4', 반복: R })));
  });
  test('건너뜀 넣기 · 끝나는 날 · 반복 끄기 · 정의 옮기기는 됨, 꽉 찬 일정 행도 식 한도 안', async () => {
    await assertSucceeds(setDoc(row(db('bob'), 'k1'), pl('bob', { 시리즈: 'k1', 반복: R })));
    await assertSucceeds(setDoc(row(db('bob'), 'plan-k1-2027-01-16'), pl('bob', { 날짜: '2027-01-16', 시리즈: 'k1' })));
    await assertSucceeds(updateDoc(row(db('alice'), 'k1'), st('alice', { 건너뜀: ['2027-01-23'] })));
    await assertSucceeds(updateDoc(row(db('alice'), 'k1'), st('alice', { 반복: { ...R, 끝: '2027-01-30' } })));
    await assertSucceeds(updateDoc(row(db('bob'), 'plan-k1-2027-01-16'), st('bob', { 반복: R, 건너뜀: ['2027-01-23'] })));
    await assertSucceeds(updateDoc(row(db('bob'), 'k1'), st('bob', { 반복: '', 시리즈: '', 건너뜀: '' })));
    const full = pl('bob', { 날짜: '2027-02-06', 시리즈: 'k9', 반복: { 주기: '월', 요일: 6, n: 1, 끝: '2027-12-31' }, 건너뜀: Array.from({ length: 60 }, (_, i) => `2027-03-${String(i % 28 + 1).padStart(2, '0')}`),
      위치: { lat: 37.5, lng: 127, placeId: 'p'.repeat(300), at: 1 }, 메모: 'm'.repeat(4900), 보류: '', 분류: '식사' });
    await assertSucceeds(setDoc(row(db('bob'), 'k9'), full));
    await assertSucceeds(updateDoc(row(db('dave'), 'k9'), st('dave', { 메모: 'x' })));
  });
});

describe('여행에서도 투표 · 공지 · 공유함 (같은 규칙)', () => {
  test('여행(kind trip)의 멤버도 투표 만들기 · 자기 표, 공유함 추가, 공지는 주인 · 관리자만', async () => {
    await assertSucceeds(setDoc(row(db('bob'), 'tp1'), st('bob', { tab: '투표', uid: 'bob', 질문: '저녁', 종류: '선택', 선택지: ['A', 'B'], 복수: '', 마감: '', 진행: '열림', 표: {} })));
    await assertSucceeds(updateDoc(row(db('alice'), 'tp1'), { '표.alice': ['A'] }));
    await assertFails(updateDoc(row(db('alice'), 'tp1'), { '표.bob': ['B'] }));
    await assertSucceeds(setDoc(row(db('bob'), 'ts1'), st('bob', { tab: '공유', uid: 'bob', 종류: '링크', 제목: '예약', 링크: 'https://example.com/a' })));
    await assertFails(setDoc(row(db('bob'), 'tn1'), st('bob', { tab: '공지', uid: 'bob', 제목: 'x', 본문: '', 읽음: {} })));
    await assertSucceeds(setDoc(row(db('dave'), 'tn1'), st('dave', { tab: '공지', uid: 'dave', 제목: 'x', 본문: '', 읽음: {} })));
    await assertSucceeds(updateDoc(group(db('alice')), { modules: ['plan', 'book', 'feed', 'money', 'prep', 'notice', 'poll', 'share'], 'activity.poll': serverTimestamp() }));
  });
});

describe('첨부 (일정 · 숙소 · 항공 · 투어의 사진 · PDF = photos 문서 + 행의 첨부 목록)', () => {
  const meta = (id, who, extra = {}) => ({ id, 종류: 'image', 이름: 'a.jpg', b: 10, w: 1, h: 1, uid: who, ...extra });
  const file = (who, rowId, extra = {}) => ({ data: bytes(10), bytes: 10, mime: 'image/jpeg', w: 1, h: 1, post: rowId, 행id: rowId, 탭: '일정', 종류: 'image', 이름: 'a.jpg', uid: who, at: 'x', ...extra });
  // 화면이 하는 것: 파일 문서 + 모임 장수 +1 + 행의 첨부 arrayUnion (고친 사람 · 시각) 을 batch 하나로
  const upAtt = (d, who, id, rowId, extra = {}) => {
    const b = writeBatch(d);
    b.set(photo(d, id), file(who, rowId, extra));
    b.update(group(d), { photoCount: increment(1), photoLast: id });
    b.update(row(d, rowId), new FieldPath('첨부'), arrayUnion(meta(id, who, { 종류: extra.종류 || 'image' })), new FieldPath('수정자'), who, new FieldPath('수정시각'), serverTimestamp());
    return b.commit();
  };
  const pdf = n => ({ 종류: 'pdf', mime: 'application/pdf', 이름: '바우처.pdf', data: bytes(n), bytes: n });
  beforeEach(async () => { await asAdmin(d => setDoc(row(d, 'st1'), { tab: '숙소', 숙소명: '호텔' })); });
  test('멤버는 일정 · 숙소에 사진과 PDF(700KB 까지)를 올림: 행의 첨부 목록 · 모임 장수가 같이', async () => {
    await assertSucceeds(upAtt(db('bob'), 'bob', 'at1', 'plan1'));
    await assertSucceeds(upAtt(db('bob'), 'bob', 'at2', 'st1', { 탭: '숙소', ...pdf(716800) }));
    await assertSucceeds(upAtt(db('bob'), 'bob', 'at3', 'st1', { 탭: '숙소', data: bytes(300000), bytes: 300000 }));
    let g = null, r = null; await asAdmin(async d => { g = (await getDoc(group(d))).data(); r = (await getDoc(row(d, 'st1'))).data(); });
    if (g.photoCount !== 7 || r.첨부.length !== 2 || r.첨부[0].종류 !== 'pdf') throw new Error(`장수 ${g.photoCount} · 첨부 ${JSON.stringify(r.첨부)}`);
    await assertSucceeds(getDoc(photo(db('alice'), 'at2')));
    await assertFails(getDoc(photo(db('carol'), 'at2')));
  });
  test('크기 · 종류 · 이름 · 탭 · 행id · 모르는 칸이 틀리면 거부', async () => {
    await assertFails(upAtt(db('bob'), 'bob', 'b1', 'st1', { 탭: '숙소', ...pdf(716801) }));
    await assertFails(upAtt(db('bob'), 'bob', 'b1', 'plan1', { data: bytes(300001), bytes: 300001 }));
    await assertFails(upAtt(db('bob'), 'bob', 'b1', 'plan1', { ...pdf(100), mime: 'image/jpeg' }));
    await assertFails(upAtt(db('bob'), 'bob', 'b1', 'plan1', { mime: 'text/html' }));
    await assertFails(upAtt(db('bob'), 'bob', 'b1', 'plan1', { 종류: 'zip' }));
    await assertFails(upAtt(db('bob'), 'bob', 'b1', 'plan1', { 이름: '' }));
    await assertFails(upAtt(db('bob'), 'bob', 'b1', 'plan1', { 이름: 'x'.repeat(101) }));
    await assertFails(upAtt(db('bob'), 'bob', 'b1', 'plan1', { 탭: '비용' }));
    await assertFails(upAtt(db('bob'), 'bob', 'b1', 'plan1', { 행id: 'st1' }));
    await assertFails(upAtt(db('bob'), 'bob', 'b1', 'plan1', { 몰래: 1 }));
    await assertFails(upAtt(db('bob'), 'alice', 'b1', 'plan1')); // 남의 uid
    await assertSucceeds(upAtt(db('bob'), 'bob', 'b1', 'plan1', { 이름: 'x'.repeat(100) }));
  });
  test('권한: 보기 전용 · 예약이 관리자만(perms.book)이면 멤버는 예약에 못 올림(일정은 됨) · 관리자는 됨 · 비멤버는 거부', async () => {
    await asAdmin(d => updateDoc(group(d), { 'perms.book': 'admin' }));
    await assertFails(upAtt(db('bob'), 'bob', 'c1', 'st1', { 탭: '숙소' }));
    await assertSucceeds(upAtt(db('bob'), 'bob', 'c2', 'plan1'));
    await assertSucceeds(upAtt(db('dave'), 'dave', 'c3', 'st1', { 탭: '숙소' }));
    await assertFails(upAtt(db('carol'), 'carol', 'c4', 'plan1'));
    await asAdmin(d => updateDoc(group(d), { viewers: ['bob'] }));
    await assertFails(upAtt(db('bob'), 'bob', 'c5', 'plan1'));
    // 파일 문서만 (행에 더하지 않고) 올려도 보기 전용은 거부
    await assertFails((() => { const d = db('bob'), x = writeBatch(d); x.set(photo(d, 'c6'), file('bob', 'plan1')); x.update(group(d), { photoCount: increment(1), photoLast: 'c6' }); return x.commit(); })());
  });
  test('행의 첨부 목록: 10개까지, 일정 · 숙소 · 항공 · 투어에만 (빈 목록은 어디나)', async () => {
    const list = n => Array.from({ length: n }, (_, i) => meta(`m${i}`, 'bob'));
    await assertSucceeds(updateDoc(row(db('bob'), 'st1'), st('bob', { 첨부: list(10) })));
    await assertFails(updateDoc(row(db('bob'), 'st1'), st('bob', { 첨부: list(11) })));
    await assertFails(updateDoc(row(db('bob'), 'st1'), st('bob', { 첨부: 'a.jpg' })));
    await assertFails(setDoc(row(db('bob'), 'todo9'), st('bob', { tab: '준비', 할일: 'x', 첨부: list(1) })));
    await assertFails(setDoc(row(db('bob'), 'cost9'), st('bob', { tab: '비용', 항목: 'x', 금액: 1, 통화: '원', 첨부: list(1) })));
    await assertSucceeds(setDoc(row(db('bob'), 'todo9'), st('bob', { tab: '준비', 할일: 'x', 첨부: [] })));
    await assertSucceeds(setDoc(row(db('bob'), 'air9'), st('bob', { tab: '항공', 구간: '가는 편', 첨부: list(2) })));
    await assertSucceeds(setDoc(row(db('bob'), 'tour9'), st('bob', { tab: '투어', 투어명: 'x', 첨부: list(2) })));
  });
  test('지우기: 행이 남아 있으면 올린 사람 · 주인 · 관리자만, 행을 지우고 나면 누구나 (장수도 하나씩 내림)', async () => {
    await assertSucceeds(upAtt(db('alice'), 'alice', 'd1', 'plan1'));
    await assertSucceeds(upAtt(db('alice'), 'alice', 'd2', 'st1', { 탭: '숙소' }));
    await assertSucceeds(upAtt(db('bob'), 'bob', 'd3', 'st1', { 탭: '숙소' }));
    await assertFails(dropPhoto(db('bob'), 'd1'));          // 남의 첨부 (행이 남아 있음)
    await assertSucceeds(dropPhoto(db('bob'), 'd3'));       // 내가 올린 것
    await assertSucceeds(dropPhoto(db('dave'), 'd2'));      // 관리자
    await assertSucceeds(deleteDoc(row(db('bob'), 'plan1'))); // 행을 지운 뒤에는
    await assertSucceeds(dropPhoto(db('bob'), 'd1'));       // 그 행의 첨부를 누구나
    let g = null; await asAdmin(async d => { g = (await getDoc(group(d))).data(); });
    if (g.photoCount !== 4) throw new Error(`장수 ${g.photoCount}`);
  });
  test('꽉 찬 첨부 목록 · 긴 메모의 예약 행에도 한 장 더 올리기 (식 한도 안)', async () => {
    await asAdmin(d => setDoc(row(d, 'st2'), { tab: '숙소', 숙소명: '호텔', 메모: 'm'.repeat(4900), 금액: 300000, 통화: '원', 지불: '완료', 결제자: 'Bob', 위치: { lat: 10, lng: 120, placeId: 'p'.repeat(300), at: 1 },
      첨부: Array.from({ length: 9 }, (_, i) => meta(`f${i}`, 'bob', { 이름: 'n'.repeat(100) })) }));
    await assertSucceeds(upAtt(db('bob'), 'bob', 'f9', 'st2', { 탭: '숙소', ...pdf(700000), 이름: 'n'.repeat(100) }));
    await assertFails(upAtt(db('bob'), 'bob', 'f10', 'st2', { 탭: '숙소' })); // 11번째
  });
});

// ───── 그룹 (화면 말 ‘그룹’ = circles) 1단계: 그룹과 사람 ─────
// alice = 그룹장(모임 주인), dave = 부그룹장(모임 관리자), bob = 그룹 멤버 · 모임 멤버, erin = 그룹 멤버지만 모임 밖, carol = 그룹 밖
describe('그룹 (circles)', () => {
  const C = 'circle-abcdefghijkl-0123', C2 = 'circle-zyxwvutsrqpo-9876';
  const KEY = 'link-code-abcdefghijkl-01', KEY2 = 'link-code-zyxwvutsrqpo-02';
  const min = 6e4, ago = ms => Timestamp.fromMillis(nowMs() - ms);
  const cir = (d, id = C) => doc(d, 'circles', id);
  const sub = (d, ...p) => doc(d, 'circles', C, ...p);
  const ib = (d, u, id = `c-${C}`) => doc(d, 'users', u, 'inbox', id);
  const base = (extra = {}) => ({ name: '등산 모임', memo: '', owner: 'alice', admins: ['dave'], memberUids: ['alice', 'dave', 'bob', 'erin'], banned: [], at: ago(90 * min), ...extra });
  const fresh = (who, extra = {}) => ({ name: '새 그룹', memo: '', owner: who, admins: [], memberUids: [who], banned: [], at: serverTimestamp(), ...extra });
  const batch = (d, fn) => { const b = writeBatch(d); fn(b); return b.commit(); };
  const seed = fn => asAdmin(fn);
  const put = extra => seed(d => setDoc(cir(d), base(extra)));
  const read = async () => { let g = null; await asAdmin(async d => { g = (await getDoc(cir(d))).data(); }); return g; };
  const now = () => ({ at: serverTimestamp() });
  const askDoc = (extra = {}) => ({ name: '캐럴', photo: '', at: serverTimestamp(), ...extra });
  const ask = (who, extra) => setDoc(sub(db(who), 'requests', who), askDoc(extra));
  // 화면이 하는 쓰기들. 하나씩 어긋나게 하려고 선택 칸을 받음
  const accept = (by, x, { keep = false, more = {} } = {}) => { const d = db(by); return batch(d, b => { b.update(cir(d), { memberUids: arrayUnion(x), ...more }); if (!keep) b.delete(sub(d, 'requests', x)); }); };
  const kick = (by, x, { cut = true, admin = false, ban = false, link = false, more = {} } = {}) => { const d = db(by); return batch(d, b => {
    b.update(cir(d), { memberUids: arrayRemove(x), ...(admin ? { admins: arrayRemove(x) } : {}), ...(ban ? { banned: arrayUnion(x) } : {}), ...more });
    if (cut) b.set(sub(d, 'cuts', x), now()); if (link) b.delete(sub(d, 'secret', 'invite')); }); };
  const leave = (who, opt = {}) => kick(who, who, opt);
  const invDoc = (from, extra = {}) => ({ type: 'circleInvite', circle: C, circleName: '등산 모임', fromUid: from, fromName: from, at: serverTimestamp(), ...extra });
  const invite = (from, to, extra) => setDoc(ib(db(from), to), invDoc(from, extra));
  const enterInvite = (who, { keep = false, noAsk = true, more = {} } = {}) => { const d = db(who); return batch(d, b => { b.update(cir(d), { memberUids: arrayUnion(who), ...more }); if (!keep) b.delete(ib(d, who)); if (noAsk) b.delete(sub(d, 'requests', who)); }); };
  const enterLink = (who, code = KEY, { noAsk = true } = {}) => { const d = db(who); return batch(d, b => { b.set(sub(d, 'joins', who), { code, at: serverTimestamp() }); b.update(cir(d), { memberUids: arrayUnion(who) }); if (noAsk) b.delete(sub(d, 'requests', who)); }); };
  const seedInvite = (who, from = 'dave', at = ago(min)) => seed(d => setDoc(ib(d, who), invDoc(from, { at })));
  const seedLink = (extra = {}) => seed(d => setDoc(sub(d, 'secret', 'invite'), { code: KEY, exp: 0, at: ago(min), ...extra }));
  const seedAsk = who => seed(d => setDoc(sub(d, 'requests', who), askDoc({ at: ago(min) })));
  const befriend = (owner, f) => seed(d => setDoc(uref(d, owner, 'friends', f), { name: f, photo: '', at: ago(min) })); // owner 의 친구 목록에 f

  beforeEach(() => put());

  describe('읽기', () => {
    test('멤버는 get · 내 그룹 목록 list', async () => {
      for (const who of ['alice', 'dave', 'bob', 'erin']) await assertSucceeds(getDoc(cir(db(who))));
      const mine = await assertSucceeds(getDocs(query(collection(db('erin'), 'circles'), where('memberUids', 'array-contains', 'erin'))));
      if (mine.size !== 1) throw new Error(`목록 ${mine.size}`);
    });
    test('남의 그룹: 그룹 밖 · 모임만 같은 사람 · 로그인 안 함은 문서도 아래 문서도 목록도 못 읽음', async () => {
      await seedAsk('zoe'); await seedLink();
      await seed(async d => { await setDoc(sub(d, 'joins', 'zoe'), { code: KEY, at: ago(min) }); await setDoc(sub(d, 'cuts', 'zoe'), { at: ago(min) }); });
      for (const who of ['carol', null]) {
        const d = db(who);
        await assertFails(getDoc(cir(d)));
        await assertFails(getDocs(collection(d, 'circles')));
        await assertFails(getDocs(query(collection(d, 'circles'), where('memberUids', 'array-contains', 'alice'))));
        await assertFails(getDocs(query(collection(d, 'circles'), where('owner', '==', 'alice'))));
        for (const p of [['requests', 'zoe'], ['joins', 'zoe'], ['cuts', 'zoe'], ['secret', 'invite']]) { await assertFails(getDoc(sub(d, ...p))); await assertFails(getDocs(collection(d, 'circles', C, p[0]))); }
        for (const c of ['circles', 'requests', 'joins', 'cuts', 'secret']) await assertFails(getDocs(collectionGroup(d, c)));
      }
    });
    test('보통 멤버: 링크의 비밀 · 남의 신청 · 남의 코드 · 남의 끊은 때는 못 읽음, 운영진은 읽음 (개수 세기도)', async () => {
      await seedAsk('zoe'); await seedLink();
      await seed(async d => { await setDoc(sub(d, 'joins', 'zoe'), { code: KEY, at: ago(min) }); await setDoc(sub(d, 'cuts', 'zoe'), { at: ago(min) }); });
      for (const p of [['requests', 'zoe'], ['joins', 'zoe'], ['cuts', 'zoe'], ['secret', 'invite']]) {
        await assertFails(getDoc(sub(db('bob'), ...p))); await assertFails(getDocs(collection(db('bob'), 'circles', C, p[0])));
        for (const who of ['alice', 'dave']) await assertSucceeds(getDoc(sub(db(who), ...p)));
      }
      for (const c of ['requests', 'joins', 'cuts']) await assertSucceeds(getDocs(collection(db('dave'), 'circles', C, c)));
      const n = await assertSucceeds(getCountFromServer(collection(db('dave'), 'circles', C, 'requests')));
      if (n.data().count !== 1) throw new Error(`신청 수 ${n.data().count}`);
      await assertFails(getCountFromServer(collection(db('bob'), 'circles', C, 'requests')));
      await assertFails(getDocs(collection(db('dave'), 'circles', C, 'secret'))); // 비밀은 목록이 없음
      // 본인 것은 본인이: 신청이 없어졌는지(거절) 확인하는 길 포함
      await assertSucceeds(getDoc(sub(db('zoe'), 'requests', 'zoe')));
      await assertSucceeds(getDoc(sub(db('carol'), 'requests', 'carol'))); // 없는 문서
      await assertSucceeds(getDoc(sub(db('zoe'), 'joins', 'zoe')));
      await assertSucceeds(getDoc(sub(db('zoe'), 'cuts', 'zoe')));
    });
    test('그룹 역할은 모임의 권한이 아님: 모임 밖의 그룹장 · 멤버는 모임도 행도 사진도 못 봄', async () => {
      await seed(d => setDoc(cir(d), base({ owner: 'erin', admins: ['alice'] })));
      await assertFails(getDoc(group(db('erin')))); await assertFails(getDoc(row(db('erin'), 'postA'))); await assertFails(getDoc(photo(db('erin'), 'phA')));
      await assertFails(getDocs(collection(db('erin'), 'groups', G, 'rows'))); await assertFails(updateDoc(group(db('erin')), { 이름: 'x' }));
    });
  });

  describe('만들기', () => {
    test('나만 멤버인 그룹 · 이름 40자 · 메모 500자', async () => {
      await assertSucceeds(setDoc(cir(db('carol'), C2), fresh('carol')));
      await assertSucceeds(setDoc(cir(db('carol'), `${C2}-b`), fresh('carol', { name: '가'.repeat(40), memo: '나'.repeat(500) })));
    });
    test('남을 넣은 채 · 남의 이름으로 · 부그룹장이나 막은 사람을 넣은 채 · 옛 시각 · 로그인 안 함 거부', async () => {
      const no = (extra, who = 'carol') => assertFails(setDoc(cir(db(who), C2), fresh('carol', extra)));
      await no({ memberUids: ['carol', 'bob'] }); await no({ memberUids: [] }); await no({ owner: 'bob' }); await no({ owner: 'bob', memberUids: ['bob'] });
      await no({ admins: ['carol'] }); await no({ admins: ['bob'] }); await no({ banned: ['bob'] }); await no({ at: madeUp() }); await no({ at: 'x' });
      await no({}, 'bob'); await no({}, null);
    });
    test('모양: 빈 이름 · 41자 · 메모 501자 · 글자가 아님 · 칸이 빠지거나 더 있음 · 짧거나 이상한 id 거부', async () => {
      const no = (extra, id = C2) => assertFails(setDoc(cir(db('carol'), id), fresh('carol', extra)));
      await no({ name: '' }); await no({ name: '가'.repeat(41) }); await no({ name: 5 }); await no({ memo: '나'.repeat(501) }); await no({ memo: ['x'] }); await no({ memberUids: 'carol' });
      await no({ extra: 1 }); await no({ gone: false }); await no({}, 'short'); await no({}, `${C2}.x`);
      for (const k of ['name', 'memo', 'owner', 'admins', 'memberUids', 'banned', 'at']) { const v = fresh('carol'); delete v[k]; await assertFails(setDoc(cir(db('carol'), C2), v)); }
    });
    test('이미 있는 그룹의 id 로는 다시 만들지 못함 (남도, 멤버도)', async () => {
      await assertFails(setDoc(cir(db('carol')), fresh('carol'))); await assertFails(setDoc(cir(db('bob')), fresh('bob')));
    });
  });

  describe('정보 · 막기 · 부그룹장', () => {
    test('이름 · 메모는 운영진만, 크기 안에서', async () => {
      for (const who of ['alice', 'dave']) await assertSucceeds(updateDoc(cir(db(who)), { name: `${who} 모임`, memo: '토요일' }));
      for (const who of ['bob', 'carol', null]) { await assertFails(updateDoc(cir(db(who)), { name: 'x' })); await assertFails(updateDoc(cir(db(who)), { memo: 'x' })); }
      for (const bad of [{ name: '' }, { name: '가'.repeat(41) }, { memo: '나'.repeat(501) }, { name: 1 }, { memo: deleteField() }, { note: 'x' }, { gone: true }, { at: serverTimestamp() }]) await assertFails(updateDoc(cir(db('alice')), bad));
    });
    test('갈래를 섞어 쓰지 못함: 정보에 부그룹장 · 막기 · 멤버를 끼우기', async () => {
      await assertFails(updateDoc(cir(db('dave')), { name: 'x', banned: ['zoe'] }));
      await assertFails(updateDoc(cir(db('alice')), { name: 'x', admins: ['dave', 'bob'] }));
      await seedAsk('carol');
      await assertFails(accept('alice', 'carol', { more: { name: 'x' } })); await assertFails(accept('alice', 'carol', { more: { admins: ['dave', 'carol'] } }));
      await assertSucceeds(accept('alice', 'carol'));
      await assertFails(kick('alice', 'carol', { more: { name: 'x' } }));
    });
    test('막기 · 풀기는 운영진만, 멤버는 그대로 둔 채 막을 수 없음, 50명까지', async () => {
      await assertSucceeds(updateDoc(cir(db('dave')), { banned: arrayUnion('zoe') }));
      await assertSucceeds(updateDoc(cir(db('alice')), { banned: arrayRemove('zoe') }));
      await assertFails(updateDoc(cir(db('bob')), { banned: arrayUnion('zoe') })); await assertFails(updateDoc(cir(db('carol')), { banned: arrayUnion('zoe') }));
      await assertFails(updateDoc(cir(db('dave')), { banned: arrayUnion('bob') })); await assertFails(updateDoc(cir(db('dave')), { banned: arrayUnion('alice') }));
      await put({ banned: Array.from({ length: 49 }, (_, i) => `x${i}`) }); await assertSucceeds(updateDoc(cir(db('dave')), { banned: arrayUnion('x49') }));
      await assertFails(updateDoc(cir(db('dave')), { banned: arrayUnion('x50') }));
      await assertFails(updateDoc(cir(db('dave')), { banned: ['x'.repeat(7000)] })); await assertFails(updateDoc(cir(db('dave')), { banned: 'zoe' }));
    });
    test('막기는 한 번에 한 명 끝에: 글자가 아닌 값 · 빈 글자 · 긴 글자 · 겹친 사람 · 여럿 · 앞에 끼우기 거부, 풀기는 남는 사람과 차례 그대로', async () => {
      const ban = v => updateDoc(cir(db('dave')), { banned: v });
      for (const bad of [5, null, true, 1.5, '', 'x'.repeat(129), { a: 1 }]) await assertFails(ban([bad]));
      await assertFails(ban(['zoe', 'zoe'])); await assertFails(ban(['zoe', 7])); await assertFails(ban(['zoe', 'yan']));
      await assertSucceeds(ban(['x'.repeat(128)])); await assertSucceeds(ban([]));
      await assertSucceeds(ban(['zoe'])); await assertFails(ban(['zoe', 'zoe'])); await assertFails(ban(['yan', 'zoe'])); await assertFails(ban(['yan'])); await assertFails(ban(['zoe', 5]));
      await assertSucceeds(ban(arrayUnion('yan'))); await assertSucceeds(ban(arrayUnion('wes')));
      await assertFails(ban(['zoe', 'zoe'])); await assertFails(ban(['wes', 'yan', 'zoe'])); await assertFails(ban(['wes', 'zoe'])); await assertFails(ban(['zoe', 'xen']));
      await assertSucceeds(ban(arrayRemove('yan'))); await assertSucceeds(ban(arrayRemove('zoe', 'wes')));
    });
    test('부그룹장 목록에 같은 사람을 겹쳐 넣지 못함 (정하기 · 넘기기)', async () => {
      await assertFails(updateDoc(cir(db('alice')), { admins: ['dave', 'dave'] })); await assertFails(updateDoc(cir(db('alice')), { admins: ['dave', 'bob', 'bob'] }));
      await assertFails(updateDoc(cir(db('alice')), { owner: 'bob', admins: ['dave', 'alice', 'alice'] })); await assertFails(updateDoc(cir(db('alice')), { owner: 'bob', admins: ['dave', 'dave', 'alice'] }));
      await assertSucceeds(updateDoc(cir(db('alice')), { admins: ['dave', 'bob'] })); await assertSucceeds(updateDoc(cir(db('alice')), { owner: 'bob', admins: ['alice', 'dave'] }));
    });
    test('부그룹장 정하기는 그룹장만: 스스로 올리기 · 부그룹장이 남을 올리거나 내리기 거부', async () => {
      await assertSucceeds(updateDoc(cir(db('alice')), { admins: arrayUnion('bob') })); await assertSucceeds(updateDoc(cir(db('alice')), { admins: arrayRemove('bob') }));
      await assertFails(updateDoc(cir(db('bob')), { admins: arrayUnion('bob') })); await assertFails(updateDoc(cir(db('carol')), { admins: arrayUnion('carol') }));
      await assertFails(updateDoc(cir(db('dave')), { admins: arrayUnion('bob') })); await assertFails(updateDoc(cir(db('dave')), { admins: arrayRemove('dave') }));
      for (const who of ['bob', 'dave', 'carol']) { await assertFails(updateDoc(cir(db(who)), { owner: who })); await assertFails(updateDoc(cir(db(who)), { owner: who, admins: ['alice'] })); }
      await assertFails(updateDoc(cir(db('alice')), { admins: arrayUnion('carol') })); // 멤버가 아님
      await assertFails(updateDoc(cir(db('alice')), { admins: arrayUnion('alice') })); // 그룹장 자신
    });
    test('부그룹장은 10명까지', async () => {
      const m = Array.from({ length: 12 }, (_, i) => `m${i}`);
      await put({ memberUids: ['alice', ...m], admins: [] });
      await assertSucceeds(updateDoc(cir(db('alice')), { admins: m.slice(0, 10) })); await assertFails(updateDoc(cir(db('alice')), { admins: m.slice(0, 11) }));
    });
    test('부그룹장을 내리려면 바로 들어오는 링크도 같이 없어야 함 (올리기는 그대로)', async () => {
      await seedLink();
      await assertSucceeds(updateDoc(cir(db('alice')), { admins: arrayUnion('bob') }));
      await assertFails(updateDoc(cir(db('alice')), { admins: arrayRemove('bob') }));
      await assertFails(updateDoc(cir(db('alice')), { admins: ['bob', 'erin'] })); // 올리면서 내리기
      const d = db('alice'); await assertSucceeds(batch(d, b => { b.update(cir(d), { admins: arrayRemove('bob') }); b.delete(sub(d, 'secret', 'invite')); }));
    });
  });

  describe('넘기기 · 이어받기 · 그룹장 없는 그룹', () => {
    test('그룹장은 멤버에게 넘기고 부그룹장이 됨', async () => {
      await assertSucceeds(updateDoc(cir(db('alice')), { owner: 'bob', admins: ['dave', 'alice'] }));
      await assertFails(updateDoc(cir(db('alice')), { owner: 'alice', admins: ['dave', 'bob'] })); // 이제 그룹장이 아님
      await assertSucceeds(updateDoc(cir(db('bob')), { owner: 'dave', admins: ['alice', 'bob'] })); // 부그룹장에게 넘기면 목록에서 빠짐
    });
    test('멤버가 아닌 사람 · 부그룹장이 되지 않고 · 다른 부그룹장을 빼면서 · 그룹장 칸을 비우면서 넘기기 거부', async () => {
      await assertFails(updateDoc(cir(db('alice')), { owner: 'carol', admins: ['dave', 'alice'] })); await assertFails(updateDoc(cir(db('alice')), { owner: 'bob' }));
      await assertFails(updateDoc(cir(db('alice')), { owner: 'bob', admins: ['alice'] })); await assertFails(updateDoc(cir(db('alice')), { owner: 'bob', admins: ['dave', 'alice', 'erin'] }));
      await assertFails(updateDoc(cir(db('alice')), { owner: '', admins: ['dave', 'alice'] })); await assertFails(updateDoc(cir(db('alice')), { owner: deleteField() }));
      await assertFails(updateDoc(cir(db('alice')), { owner: 'bob', admins: ['dave', 'alice'], name: 'x' }));
    });
    test('그룹장은 나가지도 내보내지지도 못함 → 그룹장 없는 그룹이 안 생김', async () => {
      await assertFails(leave('alice')); await assertFails(kick('dave', 'alice')); await assertFails(kick('dave', 'alice', { more: { owner: 'dave', admins: [] } }));
      await assertSucceeds(updateDoc(cir(db('alice')), { owner: 'dave', admins: ['alice'] })); await assertSucceeds(leave('alice', { admin: true })); // 넘긴 뒤에는 나감
      const g = await read(); if (g.owner !== 'dave' || g.memberUids.includes('alice') || g.admins.length) throw new Error(JSON.stringify(g));
    });
    test('이어받기: 그룹장의 profiles 와 users 가 둘 다 없을 때만, 부그룹장만', async () => {
      const take = who => updateDoc(cir(db(who)), { owner: who, admins: arrayRemove(who) });
      const set = (p, u) => seed(async d => { await (p ? setDoc(doc(d, 'profiles', 'alice'), { name: 'Alice' }) : deleteDoc(doc(d, 'profiles', 'alice'))); await (u ? setDoc(doc(d, 'users', 'alice'), { name: 'Alice' }) : deleteDoc(doc(d, 'users', 'alice'))); });
      await set(true, true); await assertFails(take('dave')); await set(false, true); await assertFails(take('dave')); await set(true, false); await assertFails(take('dave'));
      await set(false, false); await assertFails(take('bob')); await assertFails(take('carol'));
      await assertFails(updateDoc(cir(db('dave')), { owner: 'bob', admins: [] })); // 남에게 넘기며 이어받기
      await assertFails(updateDoc(cir(db('dave')), { owner: 'dave', admins: ['alice'] })); // 예전 그룹장은 보통 멤버로
      await assertSucceeds(take('dave'));
      const g = await read(); if (g.owner !== 'dave' || !g.memberUids.includes('alice')) throw new Error(JSON.stringify(g));
    });
  });

  describe('내보내기 · 나가기', () => {
    test('운영진은 보통 멤버를 내보냄 (막기까지), 부그룹장은 그룹장만 내보냄', async () => {
      await assertSucceeds(kick('dave', 'bob')); await assertSucceeds(kick('alice', 'erin', { ban: true }));
      await put({ admins: ['dave', 'bob'] });
      await assertFails(kick('dave', 'bob', { admin: true })); await assertSucceeds(kick('alice', 'bob', { admin: true }));
    });
    test('내보내거나 나가면서 부그룹장 목록을 바꾸지 못함 (남을 올리기 · 다른 부그룹장 빼기)', async () => {
      await put({ admins: ['dave', 'erin'] });
      for (const admins of [['dave', 'erin', 'zoe'], ['dave'], ['erin', 'dave'], []]) { await assertFails(kick('dave', 'bob', { more: { admins } })); await assertFails(leave('bob', { more: { admins } })); }
      await assertFails(leave('dave', { more: { admins: ['erin', 'bob'] } })); await assertFails(leave('dave', { more: { admins: [] } }));
      await assertSucceeds(leave('dave', { admin: true })); await assertSucceeds(leave('bob'));
    });
    test('보통 멤버 · 그룹 밖 사람은 아무도 못 내보냄', async () => {
      for (const who of ['bob', 'carol']) for (const x of ['alice', 'dave', 'erin']) await assertFails(kick(who, x, { admin: x === 'dave' }));
    });
    test('cuts 없이 · 옛 시각의 cuts · 두 명 한꺼번에 · 부그룹장 목록에 남긴 채 · 다른 사람을 막으며 · 바꿔 넣으며 내보내기 거부', async () => {
      await assertFails(kick('alice', 'bob', { cut: false }));
      const d = db('alice');
      await assertFails(batch(d, b => { b.update(cir(d), { memberUids: arrayRemove('bob') }); b.set(sub(d, 'cuts', 'bob'), { at: madeUp() }); }));
      await assertFails(batch(d, b => { b.update(cir(d), { memberUids: arrayRemove('bob', 'erin') }); b.set(sub(d, 'cuts', 'bob'), now()); b.set(sub(d, 'cuts', 'erin'), now()); }));
      await assertFails(kick('alice', 'dave')); // admins 에 남음
      await assertFails(kick('alice', 'bob', { more: { banned: ['zoe'] } })); await assertFails(kick('alice', 'bob', { more: { banned: ['bob', 'zoe'] } }));
      await assertFails(kick('alice', 'bob', { more: { memberUids: ['alice', 'dave', 'erin', 'carol'] } })); await assertFails(kick('alice', 'bob', { more: { memberUids: ['erin', 'dave', 'alice'] } }));
      await put({ banned: ['zoe'] }); await assertFails(kick('alice', 'bob', { more: { banned: ['bob'] } })); // 막은 사람을 몰래 풀며
      await put(); await assertSucceeds(kick('alice', 'bob'));
    });
    test('부그룹장이 빠질 때는 링크도 같이 없어야 함 (내보내기 · 나가기), 보통 멤버는 링크를 두고도 됨', async () => {
      await seedLink();
      await assertFails(kick('alice', 'dave', { admin: true })); await assertFails(leave('dave', { admin: true }));
      await assertSucceeds(leave('bob')); await assertSucceeds(kick('dave', 'erin'));
      await assertSucceeds(leave('dave', { admin: true, link: true }));
      await put(); await seedLink(); await assertSucceeds(kick('alice', 'dave', { admin: true, link: true }));
    });
    test('나가기: 나만, cuts 와 함께, 신청이 남지 않게', async () => {
      await assertFails(leave('bob', { cut: false })); await assertFails(leave('dave')); // admins 에 남음
      await assertFails(leave('bob', { more: { name: 'x' } })); await assertFails(leave('bob', { ban: true })); await assertFails(leave('carol'));
      await seedAsk('bob'); await assertFails(leave('bob')); await seed(d => deleteDoc(sub(d, 'requests', 'bob')));
      await assertSucceeds(leave('bob')); await assertFails(getDoc(cir(db('bob'))));
    });
    test('나간 뒤에도 모임의 자격은 그대로', async () => {
      await assertSucceeds(leave('bob')); await assertSucceeds(getDoc(group(db('bob')))); await assertSucceeds(setDoc(row(db('bob'), 'plan9'), st('bob', { tab: '일정', 제목: 'x' })));
    });
    test('cuts 는 빠지는 batch 에서만 씀: 따로 쓰기 · 고치기 거부, 지우기는 그룹장만', async () => {
      for (const who of ['alice', 'dave', 'bob', 'carol']) for (const x of ['bob', 'carol']) await assertFails(setDoc(sub(db(who), 'cuts', x), now()));
      const d = db('alice'); await assertFails(batch(d, b => { b.update(cir(d), { memberUids: arrayRemove('bob') }); b.set(sub(d, 'cuts', 'bob'), now()); b.set(sub(d, 'cuts', 'erin'), now()); })); // 남는 사람의 cuts
      await assertFails(batch(d, b => { b.update(cir(d), { memberUids: arrayRemove('bob') }); b.set(sub(d, 'cuts', 'bob'), { ...now(), by: 'alice' }); }));
      await assertSucceeds(kick('alice', 'bob'));
      await assertFails(setDoc(sub(db('dave'), 'cuts', 'bob'), now())); await assertFails(updateDoc(sub(db('bob'), 'cuts', 'bob'), { at: ago(99 * min) }));
      for (const who of ['bob', 'dave', 'carol']) await assertFails(deleteDoc(sub(db(who), 'cuts', 'bob')));
      await assertSucceeds(deleteDoc(sub(db('alice'), 'cuts', 'bob')));
    });
  });

  describe('참가 신청 → 수락', () => {
    test('그룹 밖 사람은 자기 신청 하나를 보내고 취소함, 운영진은 거절(지우기)', async () => {
      await assertSucceeds(ask('carol', { by: 'bob', photo: 'av:2' })); await assertFails(ask('carol')); // 고치기 없음
      await assertFails(updateDoc(sub(db('dave'), 'requests', 'carol'), { by: 'alice' })); await assertFails(deleteDoc(sub(db('bob'), 'requests', 'carol')));
      await assertSucceeds(deleteDoc(sub(db('carol'), 'requests', 'carol'))); await assertSucceeds(ask('carol')); await assertSucceeds(deleteDoc(sub(db('dave'), 'requests', 'carol')));
    });
    test('신청 위조 거부: 남의 이름으로 · 멤버가 · 막힌 사람이 · 글자가 아닌 by · 모임 id 칸 · 모양 · 옛 시각 · 없는 그룹', async () => {
      await assertFails(setDoc(sub(db('carol'), 'requests', 'zoe'), askDoc())); await assertFails(setDoc(sub(db('dave'), 'requests', 'carol'), askDoc())); await assertFails(setDoc(sub(db(null), 'requests', 'zoe'), askDoc()));
      await assertFails(ask('bob'));
      for (const bad of [{ by: 5 }, { by: ['bob'] }, { by: 'x'.repeat(129) }, { by: '' }, { meet: G }, { name: '' }, { name: '가'.repeat(21) }, { photo: 'http://x.y/z' }, { photo: 'data:image/svg+xml;base64,AAAA' }, { at: madeUp() }]) await assertFails(ask('carol', bad));
      await assertFails(setDoc(sub(db('carol'), 'requests', 'carol'), { name: '캐럴' }));
      await assertFails(setDoc(doc(db('carol'), 'circles', C2, 'requests', 'carol'), askDoc()));
      // by 는 글자 모양만 봄: 멤버가 아닌 uid 를 적어도 똑같이 받아서, 누가 이 그룹 멤버인지 떠보는 데 쓸 수 없음 (멤버인지는 운영진 화면이 견줌)
      for (const by of ['bob', 'zoe', 'carol', 'x'.repeat(128)]) { await assertSucceeds(ask('carol', { by })); await assertSucceeds(deleteDoc(sub(db('carol'), 'requests', 'carol'))); }
      await put({ banned: ['carol'] }); await assertFails(ask('carol')); await put(); await assertSucceeds(ask('carol'));
    });
    test('수락: 신청이 있는 한 명을 더하고 신청을 지움 (운영진만)', async () => {
      await seedAsk('carol'); for (const who of ['bob', 'carol', 'zoe']) await assertFails(accept(who, 'carol'));
      await assertFails(accept('dave', 'carol', { keep: true })); await assertFails(accept('dave', 'zoe')); // 신청을 남긴 채 · 신청 없는 사람
      await assertSucceeds(accept('dave', 'carol')); await assertSucceeds(getDoc(cir(db('carol'))));
      await assertSucceeds(kick('dave', 'carol')); await assertFails(accept('dave', 'carol')); // 쓴 신청은 다시 못 씀
      await assertSucceeds(ask('carol')); await assertSucceeds(accept('alice', 'carol')); // 나간 사람도 새로 신청하면 됨
    });
    test('두 명 한꺼번에 · 앞에 끼우기 · 막힌 사람 · 신청과 같은 batch 의 수락 거부', async () => {
      await seedAsk('carol'); await seedAsk('zoe'); const d = db('dave');
      await assertFails(batch(d, b => { b.update(cir(d), { memberUids: arrayUnion('carol', 'zoe') }); b.delete(sub(d, 'requests', 'carol')); b.delete(sub(d, 'requests', 'zoe')); }));
      await assertFails(accept('dave', 'carol', { more: { memberUids: ['carol', 'alice', 'dave', 'bob', 'erin'] } })); await assertFails(accept('dave', 'carol', { more: { memberUids: ['alice', 'dave', 'bob', 'carol'] } })); // 바꿔치기
      await put({ banned: ['carol'] }); await assertFails(accept('dave', 'carol')); await assertSucceeds(accept('dave', 'zoe'));
    });
    test('50명까지: 49명이면 신청도 수락도 됨, 50명이면 신청 · 수락 · 초대로 들어오기 · 링크 모두 거부', async () => {
      const m = Array.from({ length: 47 }, (_, i) => `m${i}`);
      await put({ memberUids: ['alice', 'dave', ...m] }); await assertSucceeds(ask('carol')); await assertSucceeds(accept('dave', 'carol'));
      await seedAsk('zoe'); await seedInvite('zoe'); await seedLink();
      await assertFails(ask('yan')); await assertFails(accept('dave', 'zoe')); await assertFails(enterInvite('zoe')); await assertFails(enterLink('zoe'));
      await assertSucceeds(kick('dave', 'm0')); await assertSucceeds(enterInvite('zoe'));
    });
  });

  describe('직접 초대 (inbox/c-<cid>)', () => {
    beforeEach(async () => { await befriend('carol', 'alice'); await befriend('carol', 'dave'); await befriend('carol', 'bob'); });
    test('운영진이 친구를 초대 → 받은 사람이 누르면 들어옴', async () => {
      await assertSucceeds(invite('dave', 'carol')); await assertSucceeds(invite('alice', 'carol')); // 다시 보내기
      await assertSucceeds(getDoc(ib(db('carol'), 'carol'))); await assertFails(getDoc(ib(db('alice'), 'carol')));
      await assertSucceeds(enterInvite('carol')); await assertSucceeds(getDoc(cir(db('carol'))));
    });
    test('보통 멤버 · 그룹 밖 사람 · 남인 척 · 틀린 이름 · 다른 id · 멤버나 막힌 사람에게 · 모양 거부', async () => {
      await assertFails(invite('bob', 'carol')); await befriend('carol', 'zoe'); await assertFails(invite('zoe', 'carol'));
      for (const bad of [{ fromUid: 'alice' }, { circleName: '다른 이름' }, { fromName: '' }, { at: madeUp() }, { circle: C2 }, { code: KEY }, { viaGroup: 5 }, { type: 'invite' }]) await assertFails(invite('dave', 'carol', bad));
      await assertFails(setDoc(ib(db('dave'), 'carol', G), invDoc('dave'))); await assertFails(setDoc(ib(db('dave'), 'carol', `c-${C2}`), invDoc('dave')));
      await befriend('erin', 'dave'); await assertFails(invite('dave', 'erin')); await assertFails(invite('dave', 'dave'));
      await put({ banned: ['carol'] }); await assertFails(invite('dave', 'carol')); await put(); await assertSucceeds(invite('dave', 'carol'));
    });
    test('친구가 아니어도 같은 모임(viaGroup)이면 됨: 한쪽이 모임 밖 · 없는 모임 · 지어낸 아래쪽 문서 거부', async () => {
      await assertFails(invite('dave', 'zoe')); await assertFails(invite('dave', 'zoe', { viaGroup: G })); await assertFails(invite('dave', 'zoe', { viaGroup: 'no-such' }));
      await seed(async d => { await updateDoc(group(d), { memberUids: arrayUnion('zoe') }); await setDoc(doc(d, 'groups', 'g-out'), { memberUids: ['zoe', 'alice'] }); });
      await assertFails(invite('dave', 'zoe', { viaGroup: 'g-out' })); // 보내는 사람이 그 모임에 없음
      await assertFails(invite('dave', 'zoe')); await assertSucceeds(invite('dave', 'zoe', { viaGroup: G })); await assertSucceeds(enterInvite('zoe'));
      await seed(d => setDoc(row(d, 'fake'), { tab: '일정', memberUids: ['dave', 'yan'] })); // 행에는 아무 칸이나 적을 수 있음
      await assertFails(invite('dave', 'yan', { viaGroup: `${G}/rows/fake` }));
    });
    test('받는 사람이 나를 막았으면 거부 (친구여도), 막기는 나만 보고 씀', async () => {
      const block = (d, u, x) => uref(d, u, 'blocks', x);
      await assertSucceeds(setDoc(block(db('carol'), 'carol', 'dave'), now())); await assertFails(invite('dave', 'carol')); await assertSucceeds(invite('alice', 'carol'));
      await assertSucceeds(getDocs(collection(db('carol'), 'users', 'carol', 'blocks'))); await assertFails(getDoc(block(db('dave'), 'carol', 'dave'))); await assertFails(deleteDoc(block(db('dave'), 'carol', 'dave')));
      await assertFails(setDoc(block(db('dave'), 'carol', 'alice'), now())); await assertFails(setDoc(block(db('carol'), 'carol', 'zoe'), { at: 1 })); await assertFails(setDoc(block(db('carol'), 'carol', 'zoe'), { ...now(), why: 'x' })); await assertFails(setDoc(block(db('carol'), 'carol', 'carol'), now()));
      await assertSucceeds(deleteDoc(block(db('carol'), 'carol', 'dave'))); await assertSucceeds(invite('dave', 'carol'));
    });
    test('초대 없이 · 알림이나 신청을 남긴 채 · 남을 데리고 · 역할을 올리며 들어오기 거부', async () => {
      await assertFails(enterInvite('carol')); await seedInvite('carol');
      await assertFails(enterInvite('carol', { keep: true })); await seedAsk('carol'); await assertFails(enterInvite('carol', { noAsk: false }));
      await assertFails(enterInvite('carol', { more: { admins: ['dave', 'carol'] } })); await assertFails(enterInvite('carol', { more: { owner: 'carol' } })); await assertFails(enterInvite('carol', { more: { memberUids: arrayUnion('carol', 'zoe') } })); await assertFails(enterInvite('carol', { more: { name: 'x' } }));
      await assertFails(enterInvite('zoe')); // 남의 초대
      await assertSucceeds(enterInvite('carol'));
    });
    test('초대나 링크가 있어도 자기 대신 남을 넣지 못함', async () => {
      const swap = (who, x, link) => { const d = db(who); return batch(d, b => { b.update(cir(d), { memberUids: arrayUnion(x) }); b.delete(sub(d, 'requests', who)); if (link) b.set(sub(d, 'joins', who), { code: KEY, at: serverTimestamp() }); else b.delete(ib(d, who)); }); };
      await seedInvite('carol'); await seedLink();
      await assertFails(swap('carol', 'zoe', false)); await assertFails(swap('carol', 'zoe', true));
      await assertFails(updateDoc(cir(db('carol')), { memberUids: arrayUnion('zoe') }));
      await assertSucceeds(swap('carol', 'carol', false)); await assertSucceeds(swap('zoe', 'zoe', true));
    });
    test('초대가 아닌 알림 · 다른 그룹의 초대로는 못 들어옴', async () => {
      await seed(d => setDoc(ib(d, 'carol'), invDoc('dave', { at: ago(min), type: 'x' }))); await assertFails(enterInvite('carol'));
      await seed(d => setDoc(ib(d, 'carol'), invDoc('dave', { at: ago(min), circle: C2 }))); await assertFails(enterInvite('carol'));
      // c- 로 시작하는 모임을 만들어 초대 자리를 덮는 것도 안 됨
      await seed(d => setDoc(doc(d, 'groups', `c-${C}`), { 이름: 'x', kind: 'trip', owner: 'bob', memberUids: ['bob'], inviteCode: CODE }));
      await assertFails(setDoc(ib(db('bob'), 'carol'), { groupName: 'x', kind: 'trip', fromUid: 'bob', fromName: 'bob', code: CODE, at: serverTimestamp() }));
    });
    test('쓴 초대는 다시 못 씀, 빠진 사람은 예전 초대로 못 돌아옴, 새 초대로는 됨', async () => {
      await seedInvite('carol'); await assertSucceeds(enterInvite('carol')); await assertSucceeds(kick('dave', 'carol')); await assertFails(enterInvite('carol'));
      await seedInvite('carol', 'dave', ago(min)); await assertFails(enterInvite('carol')); // 끊기 전에 보낸 초대가 남아 있던 셈
      await assertSucceeds(invite('dave', 'carol')); await assertSucceeds(enterInvite('carol'));
      await assertSucceeds(leave('carol')); await seedInvite('carol'); await assertFails(enterInvite('carol')); // 스스로 나간 사람도
    });
    test('물러나거나 나간 부그룹장의 초대는 무효, 다른 사람을 내보낸 뒤에도 남은 초대는 됨, 미리 막힌 사람은 거부', async () => {
      await seedInvite('carol', 'dave'); await assertSucceeds(updateDoc(cir(db('alice')), { admins: arrayRemove('dave') })); await assertFails(enterInvite('carol'));
      await seedInvite('carol', 'alice'); await assertSucceeds(kick('alice', 'bob')); await assertSucceeds(updateDoc(cir(db('alice')), { banned: arrayUnion('carol') })); await assertFails(enterInvite('carol'));
      await assertSucceeds(updateDoc(cir(db('alice')), { banned: arrayRemove('carol') })); await assertSucceeds(enterInvite('carol'));
    });
    test('보낸 사람과 받은 사람만 초대를 지움', async () => {
      await seedInvite('carol', 'dave'); await assertFails(deleteDoc(ib(db('bob'), 'carol'))); await assertSucceeds(deleteDoc(ib(db('dave'), 'carol')));
      await seedInvite('carol', 'dave'); await assertSucceeds(deleteDoc(ib(db('carol'), 'carol')));
    });
  });

  describe('바로 들어오는 링크 (secret/invite · joins)', () => {
    const inv = d => sub(d, 'secret', 'invite'), key = (extra = {}) => ({ code: KEY, exp: 0, at: serverTimestamp(), ...extra });
    test('운영진만 켜고 바꾸고 끔, 모양', async () => {
      for (const who of ['bob', 'carol', null]) { await assertFails(setDoc(inv(db(who)), key())); }
      await assertSucceeds(setDoc(inv(db('dave')), key())); await assertSucceeds(setDoc(inv(db('alice')), key({ code: KEY2, exp: nowMs() + 864e5 })));
      for (const bad of [{ code: 'short' }, { code: 'x'.repeat(65) }, { code: 5 }, { exp: -1 }, { exp: 'x' }, { at: madeUp() }, { by: 'x' }]) await assertFails(setDoc(inv(db('dave')), key(bad)));
      await assertFails(setDoc(sub(db('dave'), 'secret', 'other'), key()));
      for (const who of ['bob', 'carol']) { await assertFails(deleteDoc(inv(db(who)))); await assertFails(updateDoc(inv(db(who)), { exp: 0 })); }
      await assertSucceeds(deleteDoc(inv(db('dave'))));
    });
    test('기한만 바꾸면 만든 때(at)는 그대로여야 함 (내보낸 사람의 옛 코드가 되살아나지 않게)', async () => {
      await seedLink(); await assertFails(updateDoc(inv(db('dave')), { exp: nowMs() + 864e5, at: serverTimestamp() })); await assertSucceeds(updateDoc(inv(db('dave')), { exp: nowMs() + 864e5 }));
      await assertFails(updateDoc(inv(db('dave')), { code: KEY2 })); await assertSucceeds(updateDoc(inv(db('dave')), { code: KEY2, at: serverTimestamp() }));
    });
    test('코드가 맞으면 들어옴: 틀린 코드 · 꺼진 링크 · 기한 지남 · 막힌 사람 · 신청을 남긴 채 거부', async () => {
      await assertFails(enterLink('carol')); await seedLink(); await assertFails(enterLink('carol', KEY2));
      await seedLink({ exp: nowMs() - min }); await assertFails(enterLink('carol')); await seedLink({ exp: nowMs() + 864e5 });
      await seedAsk('carol'); await assertFails(enterLink('carol', KEY, { noAsk: false }));
      await put({ banned: ['carol'] }); await assertFails(enterLink('carol')); await put();
      await assertFails(updateDoc(cir(db('carol')), { memberUids: arrayUnion('carol') })); // 코드 없이
      await assertSucceeds(enterLink('carol'));
    });
    test('빠진 사람은 예전 링크로 못 돌아옴, 새 코드로는 됨, 처음 온 사람은 예전 링크 그대로 됨', async () => {
      await seedLink(); await assertSucceeds(enterLink('carol')); await assertSucceeds(kick('dave', 'carol')); await assertFails(enterLink('carol'));
      await assertFails(updateDoc(cir(db('carol')), { memberUids: arrayUnion('carol') })); // 남아 있는 joins 로
      await assertSucceeds(enterLink('zoe')); await assertSucceeds(setDoc(inv(db('dave')), key({ code: KEY2 }))); await assertSucceeds(enterLink('carol', KEY2));
    });
    test('joins 는 살아 있는 그룹에만: 없는 그룹 · 껍데기 아래에는 못 씀 (껍데기에 남은 내 것은 지움)', async () => {
      const v = { code: KEY, at: serverTimestamp() }, j = (id, who = 'carol') => doc(db(who), 'circles', id, 'joins', who);
      await assertFails(setDoc(j(C2), v)); await assertSucceeds(setDoc(j(C), v));
      await seed(d => setDoc(cir(d), { gone: true, memberUids: [], at: ago(min) }));
      await assertFails(setDoc(j(C), v)); await assertFails(setDoc(j(C, 'zoe'), v)); await assertSucceeds(deleteDoc(j(C)));
    });
    test('joins 는 본인 것만 쓰고, 본인 · 운영진이 지움', async () => {
      const j = (d, u) => sub(d, 'joins', u), v = { code: KEY, at: serverTimestamp() };
      await assertSucceeds(setDoc(j(db('carol'), 'carol'), v)); await assertFails(setDoc(j(db('carol'), 'zoe'), v)); await assertFails(setDoc(j(db('dave'), 'zoe'), v));
      for (const bad of [{ code: 'x' }, { code: 'x'.repeat(65) }, { at: 'x' }, { name: 'x' }]) await assertFails(setDoc(j(db('carol'), 'carol'), { ...v, ...bad }));
      await assertFails(deleteDoc(j(db('bob'), 'carol'))); await assertSucceeds(deleteDoc(j(db('carol'), 'carol')));
      await assertSucceeds(setDoc(j(db('carol'), 'carol'), v)); await assertSucceeds(deleteDoc(j(db('dave'), 'carol')));
    });
  });

  describe('그룹 지우기 (껍데기) · 탈퇴', () => {
    const shell = async who => setDoc(cir(db(who)), { gone: true, memberUids: [], at: (await read()).at });
    test('그룹장만, 세 칸만 남김. 문서 지우기는 아무도 못 함', async () => {
      const at = (await read()).at;
      for (const who of ['dave', 'bob', 'carol']) await assertFails(shell(who));
      for (const bad of [{ gone: false }, { gone: 'x' }, { memberUids: ['alice'] }, { name: 'x' }, { owner: 'alice' }, { at: serverTimestamp() }]) await assertFails(setDoc(cir(db('alice')), { gone: true, memberUids: [], at, ...bad }));
      for (const who of ['alice', 'dave', 'bob', 'carol']) await assertFails(deleteDoc(cir(db(who))));
      await assertSucceeds(shell('alice')); await assertFails(deleteDoc(cir(db('alice'))));
      await put(); // 다른 모양: 나머지 칸을 지우는 고치기 (at 은 안 건드림)
      await assertSucceeds(updateDoc(cir(db('alice')), { gone: true, memberUids: [], ...Object.fromEntries(['name', 'memo', 'owner', 'admins', 'banned'].map(k => [k, deleteField()])) }));
    });
    test('껍데기는 로그인한 누구나 get 만, 그 뒤 고치기 · 되살리기 · 다시 만들기 · 신청 · 초대 · 링크 모두 거부', async () => {
      await seedInvite('carol'); await seedAsk('zoe'); await befriend('carol', 'alice');
      await assertSucceeds(shell('alice')); await seedLink(); // 링크가 남아 있더라도 못 들어옴
      for (const who of ['alice', 'carol']) { const s = await assertSucceeds(getDoc(cir(db(who)))); if (Object.keys(s.data()).sort().join() !== 'at,gone,memberUids') throw new Error('껍데기에 남은 칸'); }
      await assertFails(getDoc(cir(db(null)))); await assertFails(getDocs(query(collection(db('carol'), 'circles'), where('gone', '==', true)))); await assertFails(getDocs(collection(db('carol'), 'circles')));
      for (const who of ['alice', 'dave', 'carol']) { await assertFails(setDoc(cir(db(who)), fresh(who))); await assertFails(updateDoc(cir(db(who)), { name: 'x' })); await assertFails(updateDoc(cir(db(who)), { gone: deleteField() })); await assertFails(updateDoc(cir(db(who)), { memberUids: [who] })); }
      await assertFails(ask('yan')); await assertFails(enterInvite('carol')); await assertFails(enterLink('carol')); await assertFails(invite('alice', 'carol')); await assertFails(getDocs(collection(db('alice'), 'circles', C, 'requests')));
      await assertSucceeds(deleteDoc(sub(db('zoe'), 'requests', 'zoe'))); // 남은 내 신청은 내가 지움
    });
    test('지우기의 정리: 그룹장이 신청 · 링크 · joins · cuts 를 지운 뒤 껍데기로', async () => {
      await seedAsk('zoe'); await seedLink(); await assertSucceeds(kick('alice', 'bob')); await seed(d => setDoc(sub(d, 'joins', 'zoe'), { code: KEY, at: ago(min) }));
      const d = db('alice');
      for (const c of ['requests', 'joins', 'cuts']) for (const x of (await assertSucceeds(getDocs(collection(d, 'circles', C, c)))).docs) await assertSucceeds(deleteDoc(x.ref));
      await assertSucceeds(deleteDoc(sub(d, 'secret', 'invite'))); await assertSucceeds(shell('alice'));
    });
    test('링크를 남긴 채 껍데기로 못 바꿈 (같은 batch 에서 지우면 됨)', async () => {
      await seedLink(); const at = (await read()).at, d = db('alice');
      await assertFails(shell('alice'));
      await assertSucceeds(batch(d, b => { b.delete(sub(d, 'secret', 'invite')); b.set(cir(d), { gone: true, memberUids: [], at }); }));
    });
    test('껍데기에 남은 내 끊은 때 · 신청 · joins 는 본인만 지움 (살아 있는 그룹의 cuts 는 본인도 못 지움)', async () => {
      await seedAsk('zoe'); await seed(async d => { for (const u of ['zoe', 'yan']) await setDoc(sub(d, 'cuts', u), { at: ago(min) }); await setDoc(sub(d, 'joins', 'zoe'), { code: KEY, at: ago(min) }); });
      await assertFails(deleteDoc(sub(db('zoe'), 'cuts', 'zoe')));
      await assertSucceeds(shell('alice'));
      for (const c of ['cuts', 'requests', 'joins']) { for (const who of ['alice', 'bob', null]) await assertFails(deleteDoc(sub(db(who), c, 'zoe'))); await assertSucceeds(deleteDoc(sub(db('zoe'), c, 'zoe'))); }
      await assertFails(deleteDoc(sub(db('zoe'), 'cuts', 'yan')));
    });
    test('탈퇴하는 멤버: 나가고, 보낸 신청 · joins · blocks 를 스스로 지움', async () => {
      await seed(async d => { await setDoc(sub(d, 'joins', 'erin'), { code: KEY, at: ago(min) }); await setDoc(doc(d, 'circles', C2), base({ owner: 'zoe', admins: [], memberUids: ['zoe'] })); await setDoc(doc(d, 'circles', C2, 'requests', 'erin'), askDoc()); await setDoc(uref(d, 'erin', 'blocks', 'zoe'), { at: ago(min) }); });
      await assertSucceeds(leave('erin')); for (const r of [sub(db('erin'), 'joins', 'erin'), doc(db('erin'), 'circles', C2, 'requests', 'erin'), uref(db('erin'), 'erin', 'blocks', 'zoe')]) await assertSucceeds(deleteDoc(r));
      await assertSucceeds(setDoc(uref(db('bob'), 'bob'), { circleReqs: { [C2]: { by: 'zoe', at: serverTimestamp(), meets: { [G]: 'code' } } }, circleSeen: { [C]: 1 } }, { merge: true }));
      await assertFails(getDoc(uref(db('alice'), 'bob')));
    });
  });

  test('꽉 찬 그룹(50명 · 부그룹장 10명 · 막은 사람 49명)에서도 식 한도 안: 정보 · 막기 · 내보내며 막기 · 넘기기 · 부그룹장이 나가기 · 들어오기 셋', async () => {
    const m = Array.from({ length: 48 }, (_, i) => `m${i}`), admins = ['dave', ...m.slice(0, 9)], banned = Array.from({ length: 49 }, (_, i) => `banned-user-${i}`);
    const full = (extra = {}) => put({ name: '가'.repeat(40), memo: '나'.repeat(500), memberUids: ['alice', 'dave', ...m], admins, banned, ...extra });
    const d = db('dave');
    await full(); await assertSucceeds(updateDoc(cir(d), { name: 'x', memo: 'y' })); await assertSucceeds(updateDoc(cir(d), { banned: arrayUnion('zoe') }));
    await full(); await assertSucceeds(kick('dave', 'm47', { ban: true })); await full(); await seedLink(); await assertSucceeds(kick('alice', 'm3', { admin: true, ban: true, link: true }));
    await full(); await assertSucceeds(updateDoc(cir(db('alice')), { owner: 'm0', admins: ['dave', ...m.slice(1, 9), 'alice'] }));
    await full(); await assertFails(updateDoc(cir(db('alice')), { owner: 'm20', admins: [...admins, 'alice'] })); // 부그룹장이 꽉 찼으면 보통 멤버에게는 못 넘김 (11명)
    await full(); await seedLink(); await assertSucceeds(leave('dave', { admin: true, link: true }));
    const old = who => seed(x => setDoc(sub(x, 'cuts', who), { at: ago(60 * min) })), room = { memberUids: ['alice', 'dave', ...m.slice(0, 47)] };
    await full(room); await old('carol'); await seedAsk('carol'); await assertSucceeds(accept('dave', 'carol'));
    await full(room); await seedAsk('carol'); await seedInvite('carol'); await assertSucceeds(enterInvite('carol'));
    await full(room); await seedAsk('carol'); await seedLink({ exp: nowMs() + 864e5 }); await assertSucceeds(enterLink('carol'));
  });

  describe('같은 그룹 사람에게 모임 초대 (inbox/<모임>, via)', () => {
    const inv = (from, extra = {}) => ({ groupName: '세부', kind: 'trip', fromUid: from, fromName: from, code: CODE, at: serverTimestamp(), ...extra });
    const send = (from, to, extra) => setDoc(ib(db(from), to, G), inv(from, extra));
    test('친구가 아니어도 둘 다 멤버인 그룹을 적으면 됨 → 예전처럼 초대 코드로 들어옴', async () => {
      await assertFails(send('bob', 'erin')); await assertSucceeds(send('bob', 'erin', { via: C })); await assertSucceeds(send('bob', 'erin', { via: C, circle: '', circleName: '' }));
      const d = db('erin'); await assertSucceeds(batch(d, b => { b.set(join(d, 'erin'), { code: CODE, at: 'x' }); b.update(group(d), { memberUids: arrayUnion('erin') }); }));
    });
    test('한쪽이 그룹 밖 · 없는 그룹 · 껍데기 · 지어낸 문서 · 나를 막은 사람 · 모임 문서와 다른 circle 칸 거부', async () => {
      await assertFails(send('bob', 'carol', { via: C })); await assertFails(send('bob', 'erin', { via: C2 })); await assertFails(send('bob', 'erin', { via: 5 })); await assertFails(send('erin', 'bob', { via: C })); // erin 은 모임 멤버가 아님
      await seed(d => setDoc(cir(d, C2), base({ memberUids: ['alice', 'dave', 'erin'] }))); await assertFails(send('bob', 'erin', { via: C2 })); // 보내는 사람이 그룹 밖
      await seed(d => setDoc(doc(d, 'circles', C, 'x', 'y'), { memberUids: ['bob', 'erin'] })); await assertFails(send('bob', 'erin', { via: `${C}/x/y` }));
      await assertFails(send('bob', 'erin', { via: C, circle: C })); await assertFails(send('bob', 'erin', { via: C, circleName: '등산 모임' })); await assertFails(send('bob', 'erin', { via: C, code: CODE2 }));
      await seed(d => setDoc(uref(d, 'erin', 'blocks', 'bob'), { at: ago(min) })); await assertFails(send('bob', 'erin', { via: C })); await assertSucceeds(send('alice', 'erin', { via: C }));
      await assertSucceeds(updateDoc(cir(db('alice')), { name: 'x' })); await assertSucceeds(setDoc(cir(db('alice')), { gone: true, memberUids: [], at: (await read()).at })); await assertFails(send('alice', 'erin', { via: C }));
    });
    test('친구에게는 예전 앱 모양 그대로 됨 (via 가 이상하면 친구여도 거부), 초대 권한도 그대로', async () => {
      await befriend('carol', 'bob'); await assertSucceeds(send('bob', 'carol')); await assertFails(send('bob', 'carol', { via: 'x'.repeat(200) })); await assertFails(send('bob', 'carol', { via: ['x'] }));
      await seed(d => updateDoc(group(d), { 'perms.invite': 'admin' })); await assertFails(send('bob', 'erin', { via: C })); await assertSucceeds(send('dave', 'erin', { via: C }));
    });
  });

  describe('그룹 없는 모임에는 넣지 못하는 그룹 칸 일곱 · 아직 안 여는 피드 글의 폭과 뒤 단계의 문서', () => {
    const KEYS = { circle: C, circleNo: 1, circleName: '등산 모임', circleAsk: C, circleOpen: 'card', circleMax: 10, circleUntil: 1 };
    const newGroup = (who, extra = {}) => ({ 이름: '새 모임', kind: 'meetup', modules: ['plan'], owner: who, admins: [], memberUids: [who], inviteCode: CODE2, people: { [who]: { name: who, photo: '' } }, pn: { [who]: who }, ...extra });
    test('모임 만들기: 한 칸씩 · 빈 값 · 일곱 칸 모두는 못 넣음, 없으면 예전 그대로 됨', async () => {
      await assertSucceeds(setDoc(group(db('alice'), 'n0'), newGroup('alice')));
      for (const [k, v] of Object.entries(KEYS)) { await assertFails(setDoc(group(db('alice'), 'n1'), newGroup('alice', { [k]: v }))); await assertFails(setDoc(group(db('alice'), 'n1'), newGroup('alice', { [k]: '' }))); }
      await assertFails(setDoc(group(db('alice'), 'n1'), newGroup('alice', KEYS)));
    });
    test('그룹 없는 모임: 주인 · 관리자 · 멤버의 고치기에 못 넣음: 혼자서도, 다른 칸 · 새 소식 · 사진 장수에 섞어서도', async () => {
      for (const who of ['alice', 'dave', 'bob']) {
        for (const [k, v] of Object.entries(KEYS)) { await assertFails(updateDoc(group(db(who)), { [k]: v })); await assertFails(updateDoc(group(db(who)), { [k]: v, 이름: '세부 2', 'activity.plan': serverTimestamp() })); await assertFails(updateDoc(group(db(who)), { [k]: v, 'activity.plan': serverTimestamp() })); }
        await assertFails(updateDoc(group(db(who)), { circle: '' }));
        await assertSucceeds(updateDoc(group(db(who)), { 이름: `${who} 여행`, 'activity.plan': serverTimestamp() }));
        await assertFails(updateDoc(group(db(who)), new FieldPath('people', who), { name: who, photo: '' }, new FieldPath('pn', who), who, new FieldPath('circle'), C));
      }
      await assertFails(updateDoc(group(db('alice')), { joinMode: { friends: 'password' }, passHash: 'a'.repeat(64), circle: C }));
      const d = db('bob'); await assertFails(batch(d, b => { b.set(photo(d, 'pz'), { post: 'postB', uid: 'bob', data: bytes(5) }); b.update(group(d), { photoCount: increment(1), photoLast: 'pz', circleNo: 1 }); }));
    });
    test('들어오기 셋 · 나가기 · 넘기기 · 관리자 그만두기에 못 섞음', async () => {
      const more = [{ circle: C }, { circleNo: 1 }, { circleOpen: 'ask' }];
      const code = (extra = {}) => { const d = db('erin'); return batch(d, b => { b.set(join(d, 'erin'), { code: CODE, at: 'x' }, { merge: true }); b.update(group(d), { memberUids: arrayUnion('erin'), ...extra }); }); };
      for (const x of more) await assertFails(code(x)); await assertSucceeds(code());
      for (const x of more) { await assertFails(updateDoc(group(db('erin')), { memberUids: arrayRemove('erin'), ...x })); await assertFails(updateDoc(group(db('dave')), { admins: arrayRemove('dave'), ...x })); await assertFails(updateDoc(group(db('alice')), { owner: 'dave', admins: ['alice'], ...x })); }
      await assertSucceeds(updateDoc(group(db('erin')), { memberUids: arrayRemove('erin') }));
      await seed(async d => { await updateDoc(group(d), { joinMode: { friends: 'password' }, passHash: 'a'.repeat(64) }); await setDoc(join(d, 'carol'), { pass: 'a'.repeat(64), passAt: ago(min) }); await setDoc(uref(d, 'alice', 'friends', 'carol'), { name: 'C', at: ago(min) }); });
      for (const x of more) await assertFails(updateDoc(group(db('carol')), { memberUids: arrayUnion('carol'), ...x })); await assertSucceeds(updateDoc(group(db('carol')), { memberUids: arrayUnion('carol') }));
      await seed(async d => { await updateDoc(group(d), { joinMode: { friends: 'approval' } }); await setDoc(doc(d, 'groups', G, 'requests', 'zoe'), { name: 'Z', at: ago(min) }); });
      for (const x of more) await assertFails(updateDoc(group(db('dave')), { memberUids: arrayUnion('zoe'), ...x })); await assertSucceeds(updateDoc(group(db('dave')), { memberUids: arrayUnion('zoe') }));
    });
    test('피드 글: 폭 · 폭번을 넣어 만들거나 고치지 못함 (글쓴이도), 예전 앱의 글쓰기 · 고치기 · 좋아요는 그대로', async () => {
      const post = (extra = {}) => st('bob', { tab: '피드', uid: 'bob', 작성자: 'Bob', 본문: 'x', 토픽: '', 좋아요: [], ...extra });
      await assertSucceeds(setDoc(row(db('bob'), 'w0'), post())); await assertSucceeds(setDoc(row(db('bob'), 'w1'), post({ 폭: '' })));
      for (const x of [{ 폭: C }, { 폭: C, 폭번: 1 }, { 폭번: 1 }, { 폭: '', 폭번: 0 }, { 폭: 5 }]) { await assertFails(setDoc(row(db('bob'), 'w2'), post(x))); await assertFails(updateDoc(row(db('bob'), 'postB'), st('bob', { 본문: 'y', ...x }))); await assertFails(updateDoc(row(db('bob'), 'postB'), x)); }
      await assertFails(updateDoc(row(db('alice'), 'postB'), st('alice', { 토픽: 't', 폭: C }))); await assertFails(updateDoc(row(db('alice'), 'postB'), { 좋아요: arrayUnion('alice'), 폭: C }));
      await assertSucceeds(updateDoc(row(db('bob'), 'postB'), st('bob', { 본문: 'y', 토픽: 't' }))); await assertSucceeds(updateDoc(row(db('alice'), 'postB'), { 좋아요: arrayUnion('alice') }));
      await seed(d => updateDoc(row(d, 'postB'), { 폭: C, 폭번: 1 })); // 값이 있더라도 그룹 사람에게 열리지 않음
      await assertFails(getDoc(row(db('erin'), 'postB'))); await assertFails(getDoc(photo(db('erin'), 'phB'))); await assertSucceeds(getDocs(collection(db('bob'), 'groups', G, 'rows')));
    });
    // 폭 칸은 피드에서만 막음(다른 표의 식 수를 늘리지 않으려고) → 6단계의 읽기 규칙은 꼭 tab == '피드' 를 같이 봐야 함(설계의 openNow). 이 테스트가 그때도 지킴
    test('폭이 든 일정 · 댓글 · 비용은 피드로 바꿀 수 없고, 그룹 사람에게 열리지 않음', async () => {
      await seed(async d => { await updateDoc(row(d, 'plan1'), { 폭: C, 폭번: 1, uid: 'bob' }); await updateDoc(row(d, 'cmtB-on-A'), { 폭: C, 폭번: 1 }); await setDoc(row(d, 'pay1'), { tab: '비용', 항목: 'x', 폭: C, 폭번: 1, uid: 'bob' });
        await setDoc(photo(d, 'pw'), { post: 'plan1', uid: 'bob', 폭: C, 폭번: 1, data: bytes(5) }); });
      for (const id of ['plan1', 'cmtB-on-A', 'pay1']) { await assertFails(updateDoc(row(db('bob'), id), st('bob', { tab: '피드', 본문: 'x', 좋아요: [] }))); await assertFails(getDoc(row(db('erin'), id))); }
      await assertFails(getDoc(photo(db('erin'), 'pw')));
    });
    test('정해지지 않은 아래 문서는 그룹장도 읽지도 쓰지도 못함', async () => {
      for (const p of [['etc', 'x']]) { await assertFails(setDoc(sub(db('alice'), ...p), { a: 1 })); await assertFails(getDoc(sub(db('alice'), ...p))); await assertFails(getDocs(collection(db('alice'), 'circles', C, p[0]))); }
    });
  });

  // ───── 2단계: 그룹 안의 모임 (모임 문서의 circle · circleNo · circleName) ─────
  // 모임 G = alice(주인) · dave(관리자) · bob. erin = 그룹 멤버지만 모임 밖, carol = 그룹 밖
  describe('2단계: 그룹 안의 모임', () => {
    const NAME = '등산 모임', INC = { circle: C, circleNo: 1, circleName: NAME }, OFF = { circle: '', circleName: '' };
    const inC = (extra = {}) => seed(d => updateDoc(group(d), { ...INC, ...extra }));
    const readG = async (id = G) => { let g = null; await seed(async d => { g = (await getDoc(group(d, id))).data(); }); return g; };
    const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}`); };
    const shellNow = () => seed(d => setDoc(cir(d), { gone: true, memberUids: [], at: ago(min) }));
    const newMeet = (who, extra = {}) => ({ 이름: '새 모임', kind: 'meetup', modules: ['plan'], owner: who, admins: [], memberUids: [who], inviteCode: CODE2, people: { [who]: { name: who, photo: '' } }, pn: { [who]: who }, ...extra });
    const make = (who, extra = INC, id = `n-${who}`) => setDoc(group(db(who), id), newMeet(who, extra));
    const upd = (who, x) => updateDoc(group(db(who)), x);
    const swap = (x, k, v) => { const o = { ...x }; if (v === undefined) delete o[k]; else o[k] = v; return o; };
    const HASH2 = 'a'.repeat(64);
    // 들어오는 길 셋. viewer = 보기만으로 들어오는 모양(들어오는 앱이 두 번째로 보내는 것)
    const plus = (who, viewer) => ({ memberUids: arrayUnion(who), ...(viewer ? { viewers: arrayUnion(who) } : {}) });
    const noteCode = (who, code = CODE) => setDoc(join(db(who), who), { code, at: 'x' }, { merge: true });
    const goCode = (who, { viewer = false, code = CODE } = {}) => { const d = db(who); return batch(d, b => { b.set(join(d, who), { code, at: 'x' }, { merge: true }); b.update(group(d), plus(who, viewer)); }); };
    const goOnly = (who, viewer) => upd(who, plus(who, viewer));                                     // 모임 문서만 (코드 · 시도는 먼저 적어 둠)
    const tryPass = who => setDoc(join(db(who), who), { pass: HASH2, passAt: serverTimestamp() }, { merge: true });
    const askMeet = who => setDoc(doc(db(who), 'groups', G, 'requests', who), me2(who));
    const seedAskMeet = who => seed(d => setDoc(doc(d, 'groups', G, 'requests', who), { name: who, photo: '', at: ago(min) }));
    const takeMeet = (by, who, { keep = false, viewer = false } = {}) => { const d = db(by); return batch(d, b => { b.update(group(d), plus(who, viewer)); if (!keep) b.delete(doc(d, 'groups', G, 'requests', who)); }); };
    const passMode = (extra = {}) => ({ joinMode: { friends: 'password' }, passHash: HASH2, passV: 2, ...extra });
    const askMode = (extra = {}) => ({ joinMode: { friends: 'approval' }, ...extra });
    const outOfG = who => seed(async d => { await updateDoc(group(d), { memberUids: arrayRemove(who), viewers: arrayRemove(who) }); });

    describe('만들기', () => {
      test('그룹의 멤버면 누구나, 네 종류 모두 (보통 멤버 · 모임 밖의 멤버 · 운영진)', async () => {
        for (const who of ['bob', 'erin', 'dave', 'alice']) await assertSucceeds(make(who));
        for (const kind of ['trip', 'meetup', 'event', 'daily']) await assertSucceeds(make('bob', { ...INC, kind }, `k-${kind}`));
        same((({ circle, circleNo, circleName }) => ({ circle, circleNo, circleName }))(await readG('n-bob')), INC, '그룹 칸');
        // 답을 못 받아 똑같은 것을 한 번 더 보내도 됨 (이미 있으면 바뀐 칸이 없는 고치기)
        await assertSucceeds(make('bob'));
      });
      test('탭바 · 다음 일정 · 권한 칸 · 친구 공개까지 채운 만들기도 식 한도 안', async () => {
        await assertSucceeds(make('bob', { ...INC, kind: 'trip', modules: MODS, 멤버: 'Bob', 메모: 'm'.repeat(5000), bar: ['plan', 'money', 'feed', 'prep'], next: { date: '2027-01-01', time: '10:00', title: 'x' }, 지역: '해외', 외화: 'USD', 환율: 1300, 환율자동: true, 환율시각: 1796860952000,
          viewers: [], perms: { plan: 'admin', book: 'all', money: 'all', prep: 'admin', feed: 'all', share: 'all', poll: 'all', info: 'all', invite: 'admin' }, joinRole: 'viewer', banned: [], inviteExp: 0, photoCount: 0, ...passMode(), people: { bob: { name: 'Bob', photo: `data:image/webp;base64,${'A'.repeat(5977)}` } }, pn: { bob: 'Bob' } }));
      });
      test('그룹 밖 · 내보낸 사람 · 다른 그룹에만 든 사람 · 로그인 안 함 · 껍데기 · 없는 그룹 거부', async () => {
        await assertFails(make('carol')); await assertFails(setDoc(group(db(null), 'n-x'), newMeet('bob', INC)));
        await seed(d => setDoc(cir(d, C2), base({ name: '남의 그룹', owner: 'zoe', admins: [], memberUids: ['zoe', 'carol'] })));
        await assertFails(make('carol')); await assertFails(make('bob', { circle: C2, circleNo: 1, circleName: '남의 그룹' })); // 남의 그룹 안에
        await assertSucceeds(make('carol', { circle: C2, circleNo: 1, circleName: '남의 그룹' }));
        await assertSucceeds(kick('dave', 'bob')); await assertFails(make('bob'));
        await assertFails(make('erin', { ...INC, circle: 'circle-no-such-group-0000' }));
        await shellNow(); for (const who of ['alice', 'erin']) { await assertFails(make(who)); await assertFails(make(who, swap(INC, 'circleName', ''))); }
      });
      test('이름은 그룹의 지금 이름이어야 함 (지어낸 이름 · 예전 이름 · 빈 이름 · 글자 아님 거부)', async () => {
        for (const v of ['지어낸 이름', '', `${NAME} `, 5, null, undefined]) await assertFails(make('bob', swap(INC, 'circleName', v)));
        await assertSucceeds(updateDoc(cir(db('alice')), { name: '새 등산' }));
        await assertFails(make('bob')); await assertSucceeds(make('bob', { ...INC, circleName: '새 등산' }));
      });
      test('circleNo 는 정수 1 만', async () => {
        for (const v of [0, 2, -1, '1', 1.5, true, null, '', undefined]) await assertFails(make('bob', swap(INC, 'circleNo', v)));
      });
      test('한두 칸만 · 빈 그룹 칸 · 뒤 단계의 네 칸(빈 값도) · 이상한 id 거부', async () => {
        for (const x of [{ circle: C }, { circleNo: 1 }, { circleName: NAME }, { circle: C, circleNo: 1 }, { circle: C, circleName: NAME }, { circleNo: 1, circleName: NAME },
          { circle: '' }, { circle: '', circleName: '' }, { circle: '', circleNo: 0, circleName: '' }, { circle: '', circleNo: 1, circleName: '' }, { circle: null, circleNo: 1, circleName: NAME }]) await assertFails(make('bob', x));
        for (const [k, vs] of Object.entries({ circleAsk: [C, '', null], circleOpen: ['card', 'ask', ''], circleMax: [10, 0, ''], circleUntil: [1, 0, ''] })) for (const v of vs) await assertFails(make('bob', { ...INC, [k]: v }));
        // 빗금으로 아래쪽 문서를 가리키거나, 앱이 만들 수 없는 짧은 id (그런 문서가 있더라도)
        await seed(async d => { await setDoc(doc(d, 'circles', C, 'x', 'y'), base()); await setDoc(cir(d, 'short'), base()); });
        await assertFails(make('bob', { ...INC, circle: `${C}/x/y` })); await assertFails(make('bob', { ...INC, circle: 'short' })); await assertFails(make('bob', { ...INC, circle: [C] }));
      });
      test('그룹에 만들면서 남을 멤버로 넣거나, 남을 주인으로 하거나, 그룹 만들기와 한 batch 로 묶을 수 없음', async () => {
        await assertFails(make('bob', { ...INC, memberUids: ['bob', 'erin'] })); await assertFails(make('bob', { ...INC, owner: 'erin', memberUids: ['erin'] }));
        const d = db('carol'), it = { circle: C2, circleNo: 1, circleName: '새 그룹' };
        await assertFails(batch(d, b => { b.set(cir(d, C2), fresh('carol')); b.set(group(d, 'n-c'), newMeet('carol', it)); }));
        await assertSucceeds(setDoc(cir(d, C2), fresh('carol'))); await assertSucceeds(make('carol', it));
      });
      test('만들 때의 이름 칸(people · pn)은 내 것만, 모양이 맞고 둘이 같은 이름이어야 함 (그룹 안에서도, 그룹 없이도)', async () => {
        for (const on of [INC, {}]) {
          for (const x of [{ people: { bob: { name: '', photo: '' } }, pn: {} }, { people: { bob: { name: 'bob', photo: 'x' } } }, { people: { bob: { name: 'bob', photo: '', admin: true } } }, { people: { bob: 'bob' }, pn: {} },
            { people: { bob: { name: 'bob', photo: '' }, erin: { name: 'erin', photo: '' } } }, { pn: { bob: 'bob', erin: 'erin' } }, { pn: { erin: 'erin' } }, { pn: { bob: '앨리스' } }, { people: {}, pn: { bob: 'bob' } }]) await assertFails(make('bob', { ...on, ...x }));
          await assertSucceeds(make('bob', { ...on, pn: {} }, on.circle ? 'a1' : 'a2')); await assertSucceeds(make('bob', { ...on, people: {}, pn: {} }, on.circle ? 'b1' : 'b2'));
        }
      });
      test('그룹 없는 모임은 예전 앱 모양 그대로 만들어짐 (그룹 밖 사람도)', async () => {
        for (const who of ['bob', 'carol']) await assertSucceeds(make(who, {}, `plain-${who}`));
      });
    });

    describe('그룹에서 빼기', () => {
      test('모임 주인 · 관리자 · 그룹의 운영진(모임 밖이어도)은 됨. circleNo 는 남고 다른 칸은 그대로', async () => {
        await put({ admins: ['dave', 'erin'] }); const before = await readG();
        for (const who of ['alice', 'dave', 'erin']) { await inC(); await assertSucceeds(upd(who, OFF)); const g = await readG(); same([g.circle, g.circleName, g.circleNo], ['', '', 1], '뺀 뒤'); same(g.memberUids, before.memberUids, '멤버'); }
        await put({ owner: 'erin', admins: [] }); await inC(); await assertSucceeds(upd('erin', OFF)); // 모임 밖의 그룹장
        await assertFails(getDoc(group(db('erin')))); // 뺄 수 있어도 모임을 읽지는 못함
      });
      test('그룹에서 나간 모임 주인도 자기 모임을 뺌', async () => {
        await put({ owner: 'dave', admins: [], memberUids: ['dave', 'bob', 'erin'] }); await inC(); await assertSucceeds(upd('alice', OFF));
      });
      test('보통 모임 멤버 · 그룹의 보통 멤버 · 그룹 밖 · 물러난 부그룹장 · 다른 그룹의 그룹장 · 로그인 안 함 거부', async () => {
        await inC(); await seed(d => setDoc(cir(d, C2), base({ owner: 'carol', admins: [], memberUids: ['carol'] })));
        for (const who of ['bob', 'erin', 'carol', 'zoe', null]) await assertFails(upd(who, OFF));
        await put({ admins: ['dave', 'erin'] }); await assertSucceeds(updateDoc(cir(db('alice')), { admins: ['dave'] })); await assertFails(upd('erin', OFF));
      });
      test('다른 칸을 섞으면 거부 (주인도, 모임 밖 운영진도)', async () => {
        await put({ admins: ['dave', 'erin'] }); await inC();
        const mix = [{ joinMode: { friends: 'password' } }, { joinMode: { friends: 'off' } }, { passHash: HASH2 }, { 이름: '훔친 이름' }, { memberUids: arrayUnion('erin') }, { memberUids: arrayRemove('bob') }, { inviteCode: CODE2 }, { 'activity.plan': serverTimestamp() },
          { circleNo: 2 }, { circleNo: deleteField() }, { kind: 'meetup' }, { admins: arrayUnion('erin') }, { circleAsk: '' }, { circleOpen: '' }, { circleMax: 0 }, { circleUntil: 0 }, { banned: ['bob'] }, { 아무칸: 1 }];
        for (const who of ['alice', 'dave', 'erin']) for (const x of mix) await assertFails(upd(who, { ...OFF, ...x }));
        same((await readG()).circle, C, '그대로');
      });
      test('두 칸을 함께 빈 글자로만: 한 칸만 비우기 · 칸 지우기 · 다른 값 거부', async () => {
        for (const who of ['alice', 'dave']) await assertFails(upd(who, OFF)); // 그룹 칸이 없던 모임에 빈 칸을 만드는 것도
        await inC();
        for (const who of ['alice', 'dave']) for (const x of [{ circle: '' }, { circleName: '' }, { circle: deleteField(), circleName: deleteField() }, { circle: '', circleName: deleteField() }, { circle: deleteField(), circleName: '' },
          { circle: null, circleName: '' }, { circle: '', circleName: '남은 이름' }, { circle: 0, circleName: '' }, { circle: C, circleName: '' }]) await assertFails(upd(who, x));
      });
      test('다른 그룹으로 바로 바꾸기는 안 됨 (두 그룹의 그룹장이어도). 뺀 모임을 다시 넣기는 네 칸이 맞을 때만', async () => {
        await inC(); await seed(d => setDoc(cir(d, C2), base({ name: '둘째', memberUids: ['alice', 'dave'] })));
        for (const who of ['alice', 'dave']) for (const x of [{ circle: C2 }, { circle: C2, circleName: '둘째' }, { circle: C2, circleName: '둘째', circleNo: 2 }]) await assertFails(upd(who, x));
        await assertSucceeds(upd('alice', OFF));
        for (const x of [INC, { circle: C }, { circle: C, circleName: NAME }, { circleName: NAME }, { circle: C2, circleName: '둘째', circleNo: 2 }, { circleNo: 2 }]) await assertFails(upd('alice', x)); // C2 는 모임 멤버 bob 이 그 그룹에 없어서
        await assertSucceeds(upd('alice', { circle: C, circleName: NAME, circleNo: 2 })); // 3단계가 연 것. 맨 끝에 (앞에 두면 위의 한 칸짜리가 바뀐 것 없는 쓰기가 됨)
      });
    });

    describe('그룹 이름 맞추기', () => {
      test('그룹 이름이 바뀐 뒤 모임의 주인 · 관리자가 지금 이름으로. 보통 멤버 · 모임 밖 운영진 · 그룹 밖은 거부', async () => {
        await put({ admins: ['dave', 'erin'], name: '새 등산' });
        for (const who of ['bob', 'erin', 'carol']) { await inC(); await assertFails(upd(who, { circleName: '새 등산' })); }
        for (const who of ['alice', 'dave']) { await inC(); await assertSucceeds(upd(who, { circleName: '새 등산' })); same((await readG()).circleName, '새 등산', '이름'); }
      });
      test('틀린 이름 · 빈 이름 · 칸 지우기 · 새 소식을 섞음 · 그룹에서 나간 관리자 · 껍데기 · 그룹 없는 모임 거부', async () => {
        await put({ name: '새 등산' }); await inC();
        for (const x of [{ circleName: '지어냄' }, { circleName: '' }, { circleName: deleteField() }, { circleName: '새 등산', 'activity.plan': serverTimestamp() }, { circleName: '새 등산', 이름: 'x' }, { circleName: '새 등산', circleNo: 2 }]) await assertFails(upd('alice', x));
        await put({ name: '새 등산', admins: [], memberUids: ['alice', 'bob', 'erin'] }); await assertFails(upd('dave', { circleName: '새 등산' })); await assertSucceeds(upd('alice', { circleName: '새 등산' }));
        await inC(); await shellNow(); await assertFails(upd('alice', { circleName: '새 등산' }));
        await put({ name: '새 등산' }); await inC(OFF); await assertFails(upd('alice', { circleName: '새 등산' }));
      });
      test('그룹 이름 바꾸기와 한 batch 로 묶으면 통째로 거부, 바꾼 답을 받은 뒤 따로 보내면 됨 (그룹장이면서 모임 주인)', async () => {
        await inC(); const d = db('alice');
        await assertFails(batch(d, b => { b.update(cir(d), { name: '새 등산' }); b.update(group(d), { circleName: '새 등산' }); }));
        same([(await read()).name, (await readG()).circleName], [NAME, NAME], '둘 다 그대로');
        await assertSucceeds(updateDoc(cir(d), { name: '새 등산' })); await assertSucceeds(upd('alice', { circleName: '새 등산' }));
      });
      test('circleNo 가 실수 1.0 으로 저장돼 있어도 (규칙의 diff 는 1 과 1.0 을 못 가름) 이름 맞추기 · 들어오기 · 빼기가 그대로', async () => {
        await put({ name: '새 등산' }); await inC(); await seed(d => updateDoc(group(d), { circleNo: increment(-0) }));
        await assertSucceeds(upd('dave', { circleName: '새 등산' })); await assertFails(goCode('carol')); await assertSucceeds(goCode('erin'));
        for (const x of [{ circleNo: 2 }, { circleNo: increment(1) }, { circleNo: 1.5 }]) await assertFails(upd('alice', x));
        await assertSucceeds(upd('dave', OFF)); same((await readG()).circleNo, 1, '번호');
      });
      test('circleNo 만 바꾸기 · circleAsk · 뒤 단계의 세 칸은 그룹에 든 모임에서 주인 · 관리자 · 멤버 모두 못 함', async () => {
        await inC();
        for (const who of ['alice', 'dave', 'bob']) for (const x of [{ circleNo: 2 }, { circleNo: deleteField() }, { circleNo: '1' }, { circleAsk: C }, { circleAsk: '' }, { circleOpen: 'card' }, { circleMax: 5 }, { circleUntil: nowMs() + 864e5 }, { kind: 'event' }]) await assertFails(upd(who, x));
      });
    });

    describe('들어오기: 그 그룹의 멤버만', () => {
      beforeEach(async () => { await befriend('alice', 'erin'); await befriend('alice', 'carol'); });
      test('초대 코드: 그룹 멤버는 됨, 그룹 밖은 거부 (함께 고치기 · 보기만 모양 둘 다). 코드 없이는 그룹 멤버도 거부', async () => {
        await inC(); await assertFails(goOnly('erin')); await assertFails(goCode('erin', { code: CODE2 }));
        for (const viewer of [false, true]) { await inC({ joinRole: viewer ? 'viewer' : 'member' }); await assertFails(goCode('carol', { viewer })); await assertSucceeds(goCode('erin', { viewer })); await outOfG('erin'); }
        await assertFails(getDoc(group(db('carol')))); await assertFails(getDoc(row(db('carol'), 'plan1')));
      });
      test('비밀번호: 그룹 멤버는 됨, 그룹 밖은 시도는 적히고 들어오기만 거부', async () => {
        for (const viewer of [false, true]) {
          await inC(passMode({ joinRole: viewer ? 'viewer' : 'member' })); await seed(async d => { for (const u of ['erin', 'carol']) await deleteDoc(join(d, u)); });
          await assertSucceeds(tryPass('carol')); await assertFails(goOnly('carol', viewer)); await assertSucceeds(tryPass('erin')); await assertSucceeds(goOnly('erin', viewer)); await outOfG('erin');
        }
      });
      test('승인 요청: 그룹 멤버만 만들고, 껍데기면 그룹 밖도 됨', async () => {
        await inC(askMode()); await assertFails(askMeet('carol')); await assertSucceeds(askMeet('erin')); await shellNow(); await assertSucceeds(askMeet('carol'));
      });
      test('승인 수락: 새 사람이 지금 그룹의 멤버여야 하고 (요청한 뒤 빠졌으면 거부), 요청을 같은 batch 에서 지워야 함', async () => {
        await inC(askMode()); await seedAskMeet('erin'); await seedAskMeet('carol');
        for (const by of ['alice', 'dave']) for (const viewer of [false, true]) {
          await assertFails(takeMeet(by, 'carol', { viewer })); await assertFails(takeMeet(by, 'erin', { viewer, keep: true }));
          await assertSucceeds(takeMeet(by, 'erin', { viewer })); await outOfG('erin'); await seedAskMeet('erin');
        }
        await assertSucceeds(kick('dave', 'erin')); await assertFails(takeMeet('dave', 'erin')); await assertFails(takeMeet('alice', 'erin'));
      });
      test('요청한 사람이 스스로 · 보통 멤버 · 다른 요청자가 수락 거부 (모임 문서만 고쳐도, 요청을 같이 지워도)', async () => {
        await inC(askMode()); await seedAskMeet('erin'); await seedAskMeet('carol');
        for (const who of ['erin', 'bob', 'carol']) for (const viewer of [false, true]) { await assertFails(upd(who, plus('erin', viewer))); await assertFails(takeMeet(who, 'erin', { viewer })); }
        // 요청이 이미 없어진 것으로 보이게 해도 (자기 요청 지우기는 스스로 할 수 있음)
        await assertSucceeds(deleteDoc(doc(db('erin'), 'groups', G, 'requests', 'erin'))); await assertFails(upd('erin', plus('erin'))); await assertFails(upd('dave', plus('erin')));
      });
      test('그룹 없는 모임의 수락은 예전 그대로 (요청을 안 지워도 됨, 그룹과 상관없는 사람)', async () => {
        await seed(d => updateDoc(group(d), askMode())); await seedAskMeet('carol'); await assertSucceeds(takeMeet('dave', 'carol', { keep: true }));
      });
      test('수락에 다른 칸을 섞기 · 있던 멤버를 바꿔치기 · 두 명 · 31번째 · 막힌 사람 거부 (그룹에 든 모임도, 없는 모임도)', async () => {
        const many = Array.from({ length: 27 }, (_, i) => `m${i}`), mem = ['alice', 'bob', 'dave'];
        const mixed = (by, x) => { const d = db(by); return batch(d, b => { b.update(group(d), x); b.delete(doc(d, 'groups', G, 'requests', 'erin')); }); };
        for (const on of [INC, OFF]) {
          await inC(askMode(on)); await seedAskMeet('erin');
          for (const x of [{ owner: 'dave' }, { owner: 'dave', admins: ['alice'] }, { admins: arrayUnion('erin') }, { joinMode: { friends: 'off' } }, { inviteCode: CODE2 }, { 이름: 'x' }, { circleNo: 2 }, { banned: ['bob'] }]) await assertFails(mixed('dave', { ...plus('erin'), ...x }));
          for (const by of ['alice', 'dave']) for (const m2 of [['alice', 'zoe', 'dave', 'erin'], ['bob', 'alice', 'dave', 'erin'], [...mem, 'erin', 'zoe'], ['erin', ...mem]]) await assertFails(mixed(by, { memberUids: m2 }));
          await inC({ ...on, memberUids: [...mem, ...many] }); await assertFails(takeMeet('dave', 'erin')); await inC({ ...on, memberUids: [...mem, ...many.slice(1)] }); await assertSucceeds(takeMeet('dave', 'erin'));
          await inC({ ...on, memberUids: mem, banned: ['erin'] }); await seedAskMeet('erin'); await assertFails(takeMeet('dave', 'erin')); await inC({ banned: [] });
        }
      });
      test('껍데기를 가리키는 모임에는 그룹 밖 사람도 세 길 모두로 들어옴', async () => {
        await shellNow(); await inC(); await assertSucceeds(goCode('carol')); await outOfG('carol');
        await inC(passMode()); await assertSucceeds(tryPass('carol')); await assertSucceeds(goOnly('carol')); await outOfG('carol');
        await inC(askMode()); await seedAskMeet('carol'); await assertFails(takeMeet('dave', 'carol', { keep: true })); await assertSucceeds(takeMeet('dave', 'carol'));
      });
      test('모임을 뺀 뒤에는 그룹 밖 사람도 세 길 모두로 들어옴', async () => {
        await inC(); await assertFails(goCode('carol')); await assertSucceeds(upd('dave', OFF)); await assertSucceeds(goCode('carol')); await outOfG('carol');
        await inC(passMode(OFF)); await assertSucceeds(tryPass('carol')); await assertSucceeds(goOnly('carol')); await outOfG('carol');
        await inC(askMode(OFF)); await assertSucceeds(askMeet('carol')); await assertSucceeds(takeMeet('dave', 'carol'));
      });
      test('그룹 문서가 아예 없으면 아무도 못 들어오고, 모임 관리자가 빼서 풂', async () => {
        await inC({ circle: 'circle-no-such-group-0000' }); await assertFails(goCode('erin')); await assertFails(upd('bob', OFF)); await assertSucceeds(upd('dave', OFF)); await assertSucceeds(goCode('erin'));
      });
      test('그룹 멤버여도 모임에서 막힌 사람 · 기한 지난 코드 · 꽉 찬 모임 · 다른 칸을 섞은 들어오기 거부', async () => {
        await inC({ banned: ['erin'] }); await assertFails(goCode('erin')); await inC({ banned: [], inviteExp: nowMs() - min }); await assertFails(goCode('erin'));
        await inC({ inviteExp: 0 }); for (const x of [OFF, { circleNo: 2 }, { 이름: 'x' }]) { const d = db('erin'); await assertFails(batch(d, b => { b.set(join(d, 'erin'), { code: CODE, at: 'x' }); b.update(group(d), { ...plus('erin'), ...x }); })); }
        await inC({ memberUids: ['alice', 'bob', 'dave', ...Array.from({ length: 27 }, (_, i) => `m${i}`)] }); await assertFails(goCode('erin'));
      });
      test('그룹을 나가면서 같은 batch 로 모임에 들어올 수 없음 (들어온 뒤에 나가는 것은 됨)', async () => {
        await inC(); const d = db('erin');
        const both = b => { b.update(cir(d), { memberUids: arrayRemove('erin') }); b.set(sub(d, 'cuts', 'erin'), now()); };
        await assertFails(batch(d, b => { both(b); b.set(join(d, 'erin'), { code: CODE, at: 'x' }); b.update(group(d), plus('erin')); }));
        await assertSucceeds(goCode('erin')); await assertSucceeds(batch(d, both)); await assertSucceeds(getDoc(group(d)));
      });
    });

    describe('그룹 밖 사람: 미리 적기 → 그룹에 수락 → 조용한 가입', () => {
      const uDoc = (who, how) => ({ circleReqs: { [C]: { by: 'bob', name: NAME, at: serverTimestamp(), meets: { [G]: how } } } });
      const early = (who, { noAsk = false, how = 'code' } = {}) => { const d = db(who); return batch(d, b => { if (how === 'code') b.set(join(d, who), { code: CODE, at: 'x' }, { merge: true }); if (!noAsk) b.set(sub(d, 'requests', who), askDoc({ by: 'bob' })); b.set(uref(d, who), uDoc(who, how), { merge: true }); }); };
      test('코드 + 그룹 신청 + 내 계정이 한 batch 로 됨. 신청이 이미 있으면 통째로 거절되고, 신청을 뺀 묶음은 됨', async () => {
        await inC(); await assertSucceeds(early('carol')); await assertFails(early('carol')); await assertSucceeds(early('carol', { noAsk: true }));
        await assertFails(goOnly('carol')); // 아직 그룹 밖
      });
      test('먼저 따로 적어 둔 코드만으로, 그룹에 든 뒤 memberUids 만 고쳐 들어옴 (두 기기가 한 번 더 보내도 됨)', async () => {
        await inC(); await assertSucceeds(early('carol')); await assertSucceeds(accept('dave', 'carol'));
        await assertSucceeds(goOnly('carol')); await assertSucceeds(goOnly('carol')); await assertSucceeds(goCode('carol'));
        same((await readG()).memberUids, ['alice', 'bob', 'dave', 'carol'], '한 번만');
        await assertSucceeds(getDoc(group(db('carol'))));
      });
      test('보기만으로 들어오는 모임: 첫 모양은 거절, 보기만 모양은 됨 · 이미 든 사람이 보기만 모양을 다시 보내도 됨', async () => {
        await inC({ joinRole: 'viewer' }); await assertSucceeds(early('carol')); await assertSucceeds(accept('dave', 'carol'));
        await assertFails(goOnly('carol')); await assertSucceeds(goOnly('carol', true)); await assertSucceeds(goOnly('carol', true)); same((await readG()).viewers, ['carol'], '보기만');
        await seed(d => updateDoc(group(d), { viewers: [] })); await assertFails(goOnly('carol', true)); // 그새 함께 고치기가 된 사람이 스스로 보기만으로 바꾸지는 못함
      });
      test('적어 둔 뒤에 초대 코드가 바뀌었거나 기한이 지났으면 거부, 새 코드를 다시 적으면 됨', async () => {
        await inC(); await assertSucceeds(noteCode('carol')); await assertSucceeds(ask('carol')); await assertSucceeds(accept('dave', 'carol'));
        await seed(d => updateDoc(group(d), { inviteExp: nowMs() - min })); await assertFails(goOnly('carol'));
        await seed(d => updateDoc(group(d), { inviteExp: 0, inviteCode: CODE2 })); await assertFails(goOnly('carol')); await assertSucceeds(goCode('carol', { code: CODE2 }));
      });
      test('먼저 낸 비밀번호 시도로도 됨 (시도 기록은 코드 적기에 안 지워짐). 시도를 들어오기와 한 batch 로 보내면 거부', async () => {
        await inC(passMode()); await befriend('alice', 'carol'); await befriend('alice', 'erin');
        await assertSucceeds(tryPass('carol')); await assertSucceeds(early('carol', { how: 'pass' })); await assertSucceeds(noteCode('carol', 'x')); await assertSucceeds(accept('dave', 'carol')); await assertSucceeds(goOnly('carol'));
        const d = db('erin'); await assertFails(batch(d, b => { b.set(join(d, 'erin'), { pass: HASH2, passAt: serverTimestamp() }); b.update(group(d), plus('erin')); }));
      });
      test('승인제: 그룹에 든 다음에 요청하고, 관리자가 수락', async () => {
        await inC(askMode()); await befriend('alice', 'carol'); await assertFails(askMeet('carol')); await assertSucceeds(early('carol', { how: 'ask' })); await assertSucceeds(accept('dave', 'carol'));
        await assertSucceeds(askMeet('carol')); await assertSucceeds(takeMeet('dave', 'carol'));
      });
      test('받은 그룹 초대로 들어가는 묶음에 모임 코드를 더해도 되고, 이어서 모임에 들어감. 그룹과 모임을 한 batch 로 들어오는 것도 됨', async () => {
        await inC(); await seedInvite('carol'); const d = db('carol');
        await assertSucceeds(batch(d, b => { b.update(cir(d), { memberUids: arrayUnion('carol') }); b.delete(ib(d, 'carol')); b.delete(sub(d, 'requests', 'carol')); b.set(join(d, 'carol'), { code: CODE, at: 'x' }, { merge: true }); b.set(uref(d, 'carol'), uDoc('carol', 'code'), { merge: true }); }));
        await assertSucceeds(goOnly('carol'));
        await seedInvite('zoe'); const z = db('zoe');
        await assertSucceeds(batch(z, b => { b.update(cir(z), { memberUids: arrayUnion('zoe') }); b.delete(ib(z, 'zoe')); b.delete(sub(z, 'requests', 'zoe')); b.set(join(z, 'zoe'), { code: CODE, at: 'x' }); b.update(group(z), plus('zoe')); }));
      });
      test('그만두기: 적어 둔 코드는 바로 지워짐. 비밀번호를 시도한 지 30초 안에는 못 지움', async () => {
        await inC(passMode()); await befriend('alice', 'carol'); await assertSucceeds(noteCode('carol')); await assertSucceeds(deleteDoc(join(db('carol'), 'carol'))); await assertSucceeds(deleteDoc(join(db('carol'), 'carol')));
        await assertSucceeds(tryPass('carol')); await assertFails(deleteDoc(join(db('carol'), 'carol')));
      });
    });

    test('그룹 멤버라는 것만으로는 모임도 행도 사진도 초대 코드도 못 봄 · 못 고침, 그룹에서 빠진 모임 멤버는 그대로 씀', async () => {
      await put({ admins: ['dave', 'erin'] }); await inC(); const e = db('erin');
      await assertFails(getDoc(group(e))); await assertFails(getDoc(row(e, 'plan1'))); await assertFails(getDocs(collection(e, 'groups', G, 'rows'))); await assertFails(getDoc(photo(e, 'phA')));
      await assertFails(getDocs(query(collection(e, 'groups'), where('circle', '==', C)))); await assertFails(getDoc(join(e, 'bob'))); await assertFails(getDocs(collection(e, 'groups', G, 'requests')));
      await assertFails(updateDoc(group(e), { 이름: 'x' })); await assertFails(deleteDoc(group(e))); await assertFails(setDoc(row(e, 'zz'), st('erin', { tab: '일정', 제목: 'x' })));
      await assertSucceeds(kick('dave', 'bob')); await assertSucceeds(setDoc(row(db('bob'), 'zz'), st('bob', { tab: '일정', 제목: 'x' }))); await assertSucceeds(getDoc(group(db('bob')))); await assertSucceeds(upd('bob', { 이름: '세부 2', 'activity.plan': serverTimestamp() }));
    });

    describe('초대 알림 · 친구 카드', () => {
      const inv = (from, extra = {}) => ({ groupName: '세부', kind: 'trip', fromUid: from, fromName: from, code: CODE, at: serverTimestamp(), ...extra });
      const send = (from, to, extra) => setDoc(ib(db(from), to, G), inv(from, extra));
      const card = (extra = {}) => ({ name: '세부', kind: 'trip', date: '', next: null, memberCount: 3, mode: 'password', at: serverTimestamp(), ...extra });
      const cardRef = (d, owner = 'alice', gid = G) => uref(d, owner, 'cards', gid);
      const putCard = (extra, who = 'alice') => setDoc(cardRef(db(who), who), card(extra));
      const seedCard = (owner = 'alice') => seed(d => setDoc(cardRef(d, owner), card({ at: ago(min) })));
      test('초대의 그룹 칸은 모임 문서의 값과 같아야 함 (그룹의 새 이름이 아니라). 칸이 없어도 됨(예전 앱)', async () => {
        await inC(); await befriend('carol', 'bob'); const G2 = { circle: C, circleName: NAME };
        await assertSucceeds(send('bob', 'erin', { via: C, ...G2 })); await assertSucceeds(send('bob', 'erin', { via: C })); await assertSucceeds(send('bob', 'carol', G2)); await assertSucceeds(send('bob', 'carol')); // 그룹 밖 친구에게도
        for (const x of [{ circle: C2 }, { circle: '' }, { circleName: '' }, { circleName: '지어냄' }, { circleNo: 1 }]) await assertFails(send('bob', 'erin', { via: C, ...G2, ...x }));
        await assertSucceeds(updateDoc(cir(db('alice')), { name: '새 등산' })); await assertFails(send('bob', 'erin', { via: C, circle: C, circleName: '새 등산' })); await assertSucceeds(send('bob', 'erin', { via: C, ...G2 }));
      });
      test('카드의 circle: 모임과 같으면 됨, 없어도 됨(예전 앱), 다르면 거부. 그룹 없는 모임의 카드에는 못 적음', async () => {
        await seed(d => updateDoc(group(d), passMode())); await assertSucceeds(putCard()); await assertSucceeds(putCard({ circle: '' })); await assertFails(putCard({ circle: C }));
        await inC(); await assertSucceeds(putCard()); await assertSucceeds(putCard({ circle: C })); for (const v of [C2, '', 5, null]) await assertFails(putCard({ circle: v })); await assertFails(putCard({ circleName: NAME }));
        await assertFails(setDoc(cardRef(db('dave'), 'dave'), card({ circle: C }))); await assertFails(setDoc(cardRef(db('dave')), card({ circle: C }))); // 관리자도 카드를 쓰지는 못함
      });
      test('그룹에 든 모임의 카드는 친구 공개가 켜져 있을 때만 (그룹 없는 모임은 예전 그대로)', async () => {
        await assertSucceeds(putCard()); await inC(); await assertFails(putCard()); await assertFails(putCard({ circle: C }));
        await inC({ joinMode: { friends: 'off' } }); await assertFails(putCard({ circle: C })); await inC(askMode()); await assertSucceeds(putCard({ circle: C, mode: 'approval' }));
      });
      test('카드 지우기: 본인 · 모임의 주인과 관리자. 보통 멤버 · 카드를 읽는 친구 · 그룹의 운영진은 거부. 지울 수 있어도 읽지는 못함', async () => {
        await put({ admins: ['dave', 'erin'] }); await inC(); await befriend('alice', 'carol'); await seedCard();
        for (const who of ['bob', 'carol', 'erin', null]) await assertFails(deleteDoc(cardRef(db(who)))); await assertFails(getDoc(cardRef(db('dave')))); await assertFails(getDoc(cardRef(db('erin')))); await assertSucceeds(getDoc(cardRef(db('carol'))));
        await assertSucceeds(deleteDoc(cardRef(db('dave')))); await seedCard(); await assertSucceeds(deleteDoc(cardRef(db('alice')))); await assertSucceeds(deleteDoc(cardRef(db('alice')))); // 없는 카드도
        await seedCard(); await assertSucceeds(upd('alice', { owner: 'bob', admins: ['dave', 'alice'] })); await assertSucceeds(deleteDoc(cardRef(db('bob')))); // 넘겨받은 새 주인이 옛 주인의 카드를
        // 다른 모임의 관리자라는 것으로는 못 지움
        await seed(async d => { await setDoc(group(d, 'g-mine'), newMeet('zoe')); }); await seedCard(); await assertFails(deleteDoc(cardRef(db('zoe'))));
      });
      test('넘기기와 내 카드 지우기를 한 batch 로 (그룹에 든 모임도 아닌 모임도, 카드가 없어도)', async () => {
        const give = () => { const d = db('alice'); return batch(d, b => { b.update(group(d), { owner: 'dave', admins: ['alice'] }); b.delete(cardRef(d)); }); };
        const back = () => seed(d => updateDoc(group(d), { owner: 'alice', admins: ['dave'] }));
        await assertSucceeds(give()); await back(); await seedCard(); await assertSucceeds(give()); await back(); await inC(); await seedCard(); await assertSucceeds(give());
        await assertFails(putCard({ circle: C })); // 이제 주인이 아님
      });
      test('모임을 지운 뒤에도 내 카드는 내가 지움', async () => { await inC(); await seedCard(); await assertSucceeds(deleteDoc(group(db('alice')))); await assertSucceeds(deleteDoc(cardRef(db('alice')))); });
    });

    test('그룹을 지운 바로 뒤: 모임의 주인 · 관리자가 그룹 칸을 비우고, 예전 운영진(모임 밖) · 보통 멤버는 못 비움', async () => {
      await put({ admins: ['dave', 'erin'] }); await inC(); await assertSucceeds(setDoc(cir(db('alice')), { gone: true, memberUids: [], at: (await read()).at }));
      for (const who of ['erin', 'bob', 'carol']) await assertFails(upd(who, OFF));
      await assertSucceeds(getDoc(cir(db('dave')))); await assertSucceeds(upd('dave', OFF)); await inC(); await assertSucceeds(upd('alice', OFF));
    });

    test('예전 앱의 쓰기는 그룹에 든 모임에서도 그대로: 정보 · 새 소식 · 정산 팀 · 친구 공개 · 권한 · 이름 · 사진 · 행 · 내보내기 · 넘기기 · 나가기 · 지우기', async () => {
      await inC();
      await assertSucceeds(upd('bob', { 이름: '세부 3', 메모: 'm', 'activity.plan': serverTimestamp() })); await assertSucceeds(upd('bob', { teams: { t1: { name: '팀', members: ['Bob'], o: 0 } }, 정산방식: '팀', teamsBy: 'bob', teamsAt: serverTimestamp() }));
      await assertSucceeds(upd('bob', { 외화: 'EUR', 환율: 1500, 환율자동: true, 환율시각: 1 })); await assertSucceeds(upd('dave', passMode())); await assertSucceeds(upd('dave', { 'perms.money': 'admin', joinRole: 'viewer', inviteExp: 0 })); await assertSucceeds(upd('dave', { inviteCode: CODE2 })); await assertSucceeds(upd('alice', { modules: arrayUnion('notice') }));
      await assertSucceeds(updateDoc(group(db('bob')), new FieldPath('people', 'bob'), { name: '밥', photo: 'av:1' }, new FieldPath('pn', 'bob'), '밥'));
      await assertSucceeds(upPhoto(db('bob'), 'cp1', { post: 'postB', uid: 'bob', data: bytes(5) })); await assertSucceeds(dropPhoto(db('bob'), 'cp1')); await assertSucceeds(setDoc(row(db('bob'), 'cr1'), st('bob', { tab: '일정', 제목: 'x' }))); await assertSucceeds(updateDoc(row(db('bob'), 'plan1'), st('bob', { 제목: 'y' })));
      await assertSucceeds(upd('dave', { memberUids: arrayRemove('bob'), 'pn.bob': deleteField(), banned: arrayUnion('bob') }));
      await assertSucceeds(upd('alice', { owner: 'dave', admins: ['alice'] })); await assertSucceeds(upd('alice', { memberUids: arrayRemove('alice'), admins: arrayRemove('alice'), 'pn.alice': deleteField(), 'people.alice': deleteField() }));
      same((await readG()).circle, C, '그룹 칸은 그대로'); await assertSucceeds(deleteDoc(group(db('dave'))));
    });

    test('꽉 찬 모임(30명) + 꽉 찬 그룹(50명)에서도 식 한도 안: 한꺼번에 고치기 셋 · 30번째 사람 셋 · 빼기 둘 · 이름 맞추기 · 승인 요청 · 카드', async () => {
      const m = Array.from({ length: 45 }, (_, i) => `m${i}`), BIG = '가'.repeat(40), uids = ['alice', 'bob', 'dave', ...m.slice(0, 27)], PIC = `data:image/webp;base64,${'A'.repeat(5977)}`;
      const teams = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`t${i}`, { name: `팀${i}`, members: Array.from({ length: 5 }, (_, j) => `M${i * 5 + j}`), o: i }]));
      await put({ name: BIG, memo: '나'.repeat(500), memberUids: ['alice', 'dave', 'bob', 'erin', ...m, 'zoe'], admins: ['dave', 'erin', ...m.slice(30, 38)], banned: Array.from({ length: 49 }, (_, i) => `banned-user-${i}`) });
      const full = (extra = {}) => seed(d => setDoc(group(d), { 이름: '세부', kind: 'trip', modules: MODS, 멤버: 'Alice', owner: 'alice', admins: ['dave'], memberUids: uids, inviteCode: CODE, people: Object.fromEntries(uids.map(u => [u, { name: u.toUpperCase(), photo: PIC }])), pn: Object.fromEntries(uids.map(u => [u, u.toUpperCase()])),
        bar: ['money'], ...passMode(), next: { date: '2027-01-01', time: '10:00', title: 'x' }, 외화: 'USD', 환율: 1300, 환율자동: true, 환율시각: 1796860952000, teams, 정산방식: '팀', activity: Object.fromEntries(['notice', 'poll', 'rsvp', 'plan', 'book', 'feed', 'money', 'prep', 'share', 'dues'].map(k => [k, ago(864e5)])),
        viewers: uids.slice(10, 20), perms: { plan: 'all', book: 'all', money: 'all', prep: 'admin', feed: 'all', share: 'all', poll: 'all', info: 'all', invite: 'admin' }, joinRole: 'viewer', banned: Array.from({ length: 50 }, (_, i) => `x${i}`), inviteExp: nowMs() + 864e5, photoCount: 120, photoLast: 'p1', circle: C, circleNo: 1, circleName: BIG, ...extra }));
      await full(); for (const who of ['bob', 'dave', 'alice']) await assertSucceeds(upd(who, { teams: { ...teams, t5: { name: who, members: ['M1'], o: 5 } }, 정산방식: '사람', teamsBy: who, teamsAt: serverTimestamp(), 지역: '', 외화: 'EUR', 환율: 1500.5, 환율자동: false, 환율시각: '', 'activity.money': serverTimestamp() }));
      const room = { memberUids: uids.slice(0, 29) }; await befriend('alice', 'zoe'); await befriend('alice', 'carol');
      await full(room); await assertFails(goCode('carol', { viewer: true })); await assertSucceeds(goCode('zoe', { viewer: true }));
      await full(room); await assertSucceeds(tryPass('carol')); await assertFails(goOnly('carol', true)); await assertSucceeds(tryPass('zoe')); await assertSucceeds(goOnly('zoe', true));
      await full({ ...room, ...askMode() }); await assertSucceeds(askMeet('zoe')); await assertSucceeds(takeMeet('dave', 'zoe', { viewer: true }));
      for (const who of ['dave', 'erin']) { await full(); await assertSucceeds(upd(who, OFF)); } await full({ circleName: '옛 이름' }); await assertSucceeds(upd('dave', { circleName: BIG }));
      await full(); await assertSucceeds(putCardFull()); async function putCardFull() { return setDoc(uref(db('alice'), 'alice', 'cards', G), { name: '세'.repeat(80), kind: 'trip', date: '2027-01-01', next: { date: '2027-01-01', time: '10:00', title: 'x'.repeat(80) }, memberCount: 30, mode: 'password', pv: 2, at: serverTimestamp(), circle: C }); }
    });

    // ───── 3단계: 이미 있는 모임을 그룹에 넣기 (준비 circleAsk → 신청 circles/{C}/asks/{G} → 넣기) ─────
    // 모임 G 의 세 사람(alice · dave · bob)이 모두 그룹 멤버인 데서 시작. alice = 그룹장이면서 모임 주인, dave = 부그룹장이면서 모임 관리자. 모임 밖 운영진은 erin 을 부그룹장으로 올려서(runErin)
    describe('3단계: 이미 있는 모임을 그룹에 넣기', () => {
      const READY = { circleAsk: C, circleName: NAME }, STOP = { circleAsk: '', circleName: '' }, PUT = { circle: C, circleNo: 1, circleName: NAME, circleAsk: '' };
      const NO_CIRCLE = 'circle-no-such-group-0000', NM = { alice: 'Alice', bob: 'Bob', dave: 'Dave' };
      const putRef = (d, id = G, cid = C) => doc(d, 'circles', cid, 'asks', id);
      const prep = (extra = {}) => inOff({ ...READY, ...extra });
      const inOff = (extra = {}) => seed(d => updateDoc(group(d), { circle: deleteField(), circleNo: deleteField(), circleName: deleteField(), circleAsk: deleteField(), ...extra }));
      const putAskOf = (who, more = {}) => ({ name: '세부', kind: 'trip', date: '', count: 3, no: 1, by: who, byName: NM[who] || '', at: serverTimestamp(), ...more });
      const sendPut = (who, more, cid = C) => setDoc(putRef(db(who), G, cid), putAskOf(who, more));
      const START = { 이름: '세부', kind: 'trip', modules: MODS, owner: 'alice', admins: ['dave'], memberUids: ['alice', 'bob', 'dave'], inviteCode: CODE, people: Object.fromEntries(Object.entries(NM).map(([u, name]) => [u, { name, photo: '' }])) }, inBack = () => seed(async d => { await deleteDoc(putRef(d)); await setDoc(group(d), START); });
      const seedPut = (who = 'dave', more = {}) => seed(d => setDoc(putRef(d), putAskOf(who, { at: ago(min), ...more })));
      const noPut = () => seed(d => deleteDoc(putRef(d)));
      const hasPut = async () => { let x = null; await seed(async d => { x = (await getDoc(putRef(d))).exists(); }); return x; };
      // 화면이 보내는 묶음: 모임 고치기 + 신청 지우기 (신청이 없어도 지우기를 같이)
      const withDel = (who, x, cid = C) => { const d = db(who); return batch(d, b => { b.update(group(d), x); b.delete(putRef(d, G, cid)); }); };
      const four = async () => { const g = await readG(); return [g.circle, g.circleNo, g.circleName, g.circleAsk]; };
      const runErin = (extra = {}) => put({ admins: ['dave', 'erin'], ...extra });
      const second = (extra = {}) => seed(d => setDoc(cir(d, C2), base({ name: '둘째', owner: 'alice', admins: ['zoe'], memberUids: ['alice', 'dave', 'bob', 'zoe'], ...extra })));
      const addIn = who => seed(d => updateDoc(group(d), { memberUids: arrayUnion(who) }));
      const outOfC = who => put({ admins: [], memberUids: ['alice', 'dave', 'bob', 'erin'].filter(u => u !== who) });
      // 어느 쓰기에도 섞을 수 없는 칸들
      const MIX = [{ 이름: 'x' }, { 'activity.plan': serverTimestamp() }, { joinMode: { friends: 'off' } }, { passHash: HASH2 }, { memberUids: arrayRemove('bob') }, { memberUids: arrayUnion('erin') }, { inviteCode: CODE2 }, { admins: ['dave', 'bob'] }, { owner: 'dave' }, { viewers: ['bob'] }, { banned: ['zoe'] },
        { kind: 'meetup' }, { circleOpen: 'card' }, { circleOpen: '' }, { circleMax: 10 }, { circleMax: 0 }, { circleUntil: 1 }, { circleUntil: 0 }, { 아무칸: 1 }];

      describe('준비 (circleAsk)', () => {
        test('모임의 주인 · 관리자이면서 그룹의 멤버면 됨 (그룹에서는 보통 멤버여도). 모임의 다른 칸은 그대로', async () => {
          await assertSucceeds(upd('alice', READY)); same(await four(), [undefined, undefined, NAME, C], '준비');
          await put({ admins: [] }); await inOff(); await assertSucceeds(upd('dave', READY)); // 운영진이 아닌 모임 관리자
          await assertSucceeds(upd('dave', READY)); await assertSucceeds(upd('alice', READY)); // 두 사람이 같이 눌러도 됨
          await inOff({ circle: '', circleNo: 1, circleName: '' }); await assertSucceeds(upd('dave', READY)); same(await four(), ['', 1, NAME, C], '뺀 모임의 준비');
        });
        test('모임의 보통 멤버 · 모임 밖 그룹장과 부그룹장 · 그룹 밖 · 그룹 밖인 모임 관리자 · 로그인 안 함 거부', async () => {
          await runErin(); for (const who of ['bob', 'erin', 'carol', null]) await assertFails(upd(who, READY));
          await put({ owner: 'erin', admins: ['bob'] }); for (const who of ['bob', 'erin']) await assertFails(upd(who, READY)); // 그룹에서는 운영진이어도 모임에서는 아님
          await outOfC('dave'); await assertFails(upd('dave', READY)); await assertSucceeds(upd('alice', READY));
        });
        test('이름은 그룹의 지금 이름, 두 칸을 함께. 껍데기 · 없는 그룹 · 이상한 id · 글자 아닌 값 거부', async () => {
          for (const x of [{ circleAsk: C }, { ...READY, circleName: '지어냄' }, { ...READY, circleName: '' }, { ...READY, circleName: 5 }, { circleName: NAME }, { circleAsk: '' }, STOP]) await assertFails(upd('alice', x));
          await seed(async d => { await setDoc(doc(d, 'circles', C, 'x', 'y'), base()); await setDoc(cir(d, 'short'), base()); });
          for (const v of [`${C}/x/y`, 'short', NO_CIRCLE, 5, null, true, [C], { a: C }]) await assertFails(upd('alice', { ...READY, circleAsk: v }));
          await shellNow(); for (const x of [READY, { circleAsk: C, circleName: '' }, { circleAsk: C }]) await assertFails(upd('alice', x));
        });
        test('이미 그룹에 든 모임 · 다른 그룹에 준비 중인 모임은 거부 (먼저 그만둠)', async () => {
          await second(); await inC(); for (const x of [{ circleAsk: C2, circleName: '둘째' }, { circleAsk: C2 }, READY]) await assertFails(upd('alice', x));
          await prep(); await assertFails(upd('alice', { circleAsk: C2, circleName: '둘째' })); await assertSucceeds(withDel('alice', STOP)); await assertSucceeds(upd('alice', { circleAsk: C2, circleName: '둘째' }));
        });
        test('준비 중 그룹 이름이 바뀌면 이름만 다시 (모임 관리자이면서 그룹 멤버). 옛 이름 · 지어낸 이름 · 보통 멤버 · 모임 밖 운영진 거부', async () => {
          await runErin({ name: '새 등산' }); await prep({ circleName: '옛 이름' });
          for (const x of [{ circleName: '지어냄' }, { circleName: '' }, { circleName: deleteField() }]) await assertFails(upd('dave', x));
          for (const who of ['bob', 'erin', 'carol']) await assertFails(upd(who, { circleName: '새 등산' }));
          await assertSucceeds(upd('dave', { circleName: '새 등산' })); same(await four(), [undefined, undefined, '새 등산', C], '이름');
          await outOfC('dave'); await prep({ circleName: '옛 이름' }); await assertFails(upd('dave', { circleName: NAME }));
        });
        test('다른 칸을 섞으면 거부: 정보 · 새 소식 · 친구 공개 · 멤버 · 역할 · 종류 · 번호 · 뒤 단계의 세 칸', async () => {
          for (const who of ['alice', 'dave']) for (const x of [...MIX, { circleNo: 1 }, { circleNo: 0 }, { circle: C }, { circle: '' }]) await assertFails(upd(who, { ...READY, ...x }));
          await prep({ circleName: '옛 이름' }); for (const x of MIX) await assertFails(upd('alice', { circleName: NAME, ...x })); // 이름만 다시 맞추는 길에도
        });
        test('circleAsk 를 가진 모임 만들기는 계속 거부 (그룹 안에서도, 그룹 없이도, 빈 값도)', async () => {
          for (const x of [READY, { circleAsk: C }, { circleAsk: '' }, { ...INC, circleAsk: C }, { ...INC, circleAsk: '' }, PUT]) await assertFails(make('alice', x));
        });
      });

      describe('그만두기 (모임의 관리자) · 거절 (그 그룹의 운영진)', () => {
        test('됨: 주인 · 관리자 · 모임 밖의 부그룹장과 그룹장, 신청이 있을 때도 없을 때도. circleNo 는 그대로', async () => {
          await runErin();
          for (const who of ['alice', 'dave', 'erin']) for (const asked of [true, false]) { await prep({ circle: '', circleNo: 1 }); if (asked) await seedPut(); await assertSucceeds(withDel(who, STOP)); same(await four(), ['', 1, '', ''], '그만둔 뒤'); same(await hasPut(), false, '신청'); }
          await put({ owner: 'erin', admins: [] }); await prep(); await seedPut(); await assertSucceeds(withDel('erin', STOP));
          await prep(); await assertSucceeds(upd('alice', STOP)); // 신청이 원래 없으면 지우기를 안 넣어도 됨
        });
        test('그룹에서 나간 모임 관리자도, 지운 그룹(껍데기)을 가리켜도 관리자는 그만둠. 껍데기의 예전 운영진은 못 함', async () => {
          await outOfC('dave'); await prep(); await seedPut('alice'); await assertSucceeds(withDel('dave', STOP));
          await shellNow(); for (const who of ['alice', 'dave']) { await prep(); await seedPut(); await assertFails(upd(who, STOP)); await assertSucceeds(withDel(who, STOP)); }
          await runErin(); await prep(); await shellNow(); await assertFails(upd('erin', STOP));
        });
        test('그룹 문서가 아예 없어도 모임 관리자는 그만둠', async () => { await prep({ circleAsk: NO_CIRCLE }); await assertFails(upd('bob', STOP)); await assertSucceeds(withDel('alice', STOP, NO_CIRCLE)); });
        test('신청을 남긴 채로는 못 함 (관리자도 운영진도)', async () => {
          await runErin(); await prep(); await seedPut(); for (const who of ['alice', 'dave', 'erin']) await assertFails(upd(who, STOP)); same(await four(), [undefined, undefined, NAME, C], '그대로');
        });
        test('모임의 보통 멤버 · 운영진 아닌 그룹 멤버 · 그룹 밖 · 다른 그룹의 운영진 · 물러난 부그룹장 거부', async () => {
          await second({ owner: 'zoe', admins: ['carol'], memberUids: ['zoe', 'carol', 'alice', 'dave', 'bob'] }); await prep();
          for (const who of ['bob', 'erin', 'carol', 'zoe', null]) await assertFails(upd(who, STOP));
          await seedPut(); for (const who of ['bob', 'erin', 'carol', 'zoe']) await assertFails(withDel(who, STOP));
          await noPut(); await runErin(); await assertSucceeds(updateDoc(cir(db('alice')), { admins: ['dave'] })); await assertFails(upd('erin', STOP));
        });
        test('두 칸을 함께 빈 글자로만, 다른 칸 섞기 거부. 준비가 없거나 이미 든 모임에는 못 씀', async () => {
          await runErin(); await prep();
          for (const who of ['alice', 'erin']) for (const x of [{ circleAsk: '' }, { circleAsk: '', circleName: '남음' }, { circleName: '' }, { circleAsk: deleteField(), circleName: deleteField() }, { circleAsk: deleteField(), circleName: '' }, { circleAsk: '', circleName: deleteField() }, { circleAsk: null, circleName: '' },
            ...MIX.map(m => ({ ...STOP, ...m })), { ...STOP, circleNo: 1 }, { ...STOP, circle: '' }]) await assertFails(upd(who, x));
          await inOff(); for (const who of ['alice', 'erin']) await assertFails(upd(who, STOP)); await inC(); for (const who of ['alice', 'erin']) await assertFails(upd(who, STOP));
        });
      });

      describe('넣기 신청 문서 (circles/{그룹}/asks/{모임})', () => {
        test('전원이 그룹 멤버인 준비된 모임: 모임의 주인 · 관리자가 만들고, 다른 관리자가 같은 모양으로 고침', async () => {
          await prep(); await assertSucceeds(sendPut('dave')); await assertSucceeds(sendPut('dave')); await assertSucceeds(sendPut('alice')); await noPut(); await assertSucceeds(sendPut('alice'));
          await put({ admins: [] }); await assertSucceeds(sendPut('dave')); // 그룹에서는 보통 멤버인 모임 관리자
        });
        test('준비와 신청을 한 묶음으로도 됨. 어느 쪽이 틀리면 둘 다 안 됨', async () => {
          const both = (who, x = READY, more = {}) => { const d = db(who); return batch(d, b => { b.update(group(d), x); b.set(putRef(d), putAskOf(who, more)); }); };
          await assertFails(both('dave', READY, { count: 2 })); await assertFails(both('dave', { ...READY, circleName: 'x' })); same(await four(), [undefined, undefined, undefined, undefined], '그대로');
          await addIn('carol'); await assertFails(both('dave', READY, { count: 4 })); await outOfG('carol');
          await assertSucceeds(both('dave')); same(await hasPut(), true, '신청');
        });
        test('뺀 모임이면 no 는 앞 번호 + 1, 시작일 · 종류 · 이름이 모임 문서의 값 그대로 (번호가 1.0 으로 저장돼 있어도)', async () => {
          await prep({ circle: '', circleNo: 3, 이름: '제주', kind: 'event', 시작일: '2027-01-02' }); const v = { name: '제주', kind: 'event', date: '2027-01-02', no: 4 };
          await assertSucceeds(sendPut('dave', v)); for (const x of [{ no: 1 }, { no: 3 }, { no: 5 }, { date: '' }, { name: '세부' }, { kind: 'trip' }]) await assertFails(sendPut('dave', { ...v, ...x }));
          await seed(d => updateDoc(group(d), { circleNo: increment(-0) })); await assertSucceeds(sendPut('dave', v));
          // 종류 칸이 없는 예전 모임 = trip, 이름이 없으면 빈 글자, 내 이름 칸이 없으면 빈 글자
          await prep({ kind: deleteField(), 이름: deleteField(), 시작일: deleteField(), 'people.dave': deleteField() }); await assertSucceeds(sendPut('dave', { name: '', byName: '' })); for (const x of [{}, { name: '' }, { name: '', byName: '', kind: 'meetup' }]) await assertFails(sendPut('dave', x));
        });
        test('멤버 하나라도 그룹 밖이면 거부, 그 사람이 그룹에 들면 됨', async () => {
          await prep(); await addIn('carol'); await assertFails(sendPut('alice', { count: 4 })); await assertFails(sendPut('alice'));
          await put({ memberUids: ['alice', 'dave', 'bob', 'erin', 'carol'] }); await assertSucceeds(sendPut('alice', { count: 4 }));
          await outOfC('bob'); await assertFails(sendPut('alice', { count: 4 })); // 그룹에서 빠지면 다시
        });
        test('그룹에서 막힌 사람이 모임에 있으면 거부', async () => { await prep(); await addIn('carol'); await put({ banned: ['carol'] }); await assertFails(sendPut('alice', { count: 4 })); await assertFails(upd('alice', PUT)); });
        test('준비 없음 · 다른 그룹에 준비 · 이미 그룹에 듦 · 그만둔 뒤 거부', async () => {
          await assertFails(sendPut('alice')); await inC(); await assertFails(sendPut('alice')); await assertFails(sendPut('alice', { no: 2 }));
          await second(); await prep({ circleAsk: C2, circleName: '둘째' }); await assertFails(sendPut('alice')); await assertSucceeds(sendPut('alice', {}, C2));
          await inC({ circleAsk: C }); await assertFails(sendPut('alice', { no: 2 })); // 규칙으로는 생기지 않는 상태(콘솔)여도
          await prep(); await assertSucceeds(withDel('alice', STOP)); await assertFails(sendPut('alice'));
        });
        test('보통 멤버 · 모임 밖 운영진 · 그룹 밖 관리자 · 그룹 밖 · 로그인 안 함 · 껍데기 · 없는 모임 거부', async () => {
          await runErin(); await prep(); await assertFails(sendPut('bob')); for (const who of ['erin', 'carol']) for (const byName of ['', who]) await assertFails(sendPut(who, { byName })); await assertFails(sendPut(null, { by: 'alice', byName: 'Alice' }));
          await outOfC('dave'); await assertFails(sendPut('dave')); await seed(d => updateDoc(group(d), { memberUids: ['alice', 'bob'] })); await assertFails(sendPut('dave', { count: 2 })); // 멤버 목록에 없는 관리자(콘솔)라도 그룹 밖이면
          await put(); await prep(); await shellNow(); await assertFails(sendPut('alice')); await put(); await assertFails(setDoc(putRef(db('alice'), 'no-such-meet'), putAskOf('alice')));
        });
        test('여덟 칸을 하나씩: 원본과 다른 값 · 빠진 칸 · 모르는 칸 거부 (만들기도 고치기도)', async () => {
          await prep(); const BAD = { name: ['훔친 이름', '', 5, null], kind: ['meetup', '', null], date: ['2027-01-01', null, 5], count: [2, 4, 0, '3', 3.5, null], no: [0, 2, -1, '1', 1.5, null], by: ['alice', 'erin', '', null], byName: ['Alice', '', 'dave', null], at: [ago(min), ago(-min), 'x', 1, null] };
          for (const asked of [false, true]) {
            if (asked) await assertSucceeds(sendPut('dave'));
            for (const [k, vs] of Object.entries(BAD)) { for (const v of vs) await assertFails(sendPut('dave', { [k]: v })); const x = putAskOf('dave'); delete x[k]; await assertFails(setDoc(putRef(db('dave')), x)); }
            for (const x of [{ note: 'x' }, { memberUids: ['alice'] }, { circleOpen: 'card' }]) await assertFails(sendPut('dave', x));
          }
          // 고치기로 저장 형식만 실수로 (3 → 3.0, 1 → 1.0): 화면과 다음 번호가 정수만 믿게
          for (const k of ['count', 'no']) await assertFails(updateDoc(putRef(db('dave')), { [k]: increment(-0), at: serverTimestamp() })); await assertSucceeds(updateDoc(putRef(db('dave')), { at: serverTimestamp() }));
          await tick(); await assertFails(updateDoc(putRef(db('dave')), { name: '세부' })); // 옛 시각 그대로
        });
        test('시작일이 글자가 아니거나 40자를 넘는 모임은 신청을 못 함 (바로 넣기는 됨)', async () => {
          for (const v of [5, [], {}, ['2027-01-01'], 'x'.repeat(41)]) { await prep({ 시작일: v }); await assertFails(sendPut('alice', { date: v })); } await prep({ 시작일: 'x'.repeat(40) }); await assertSucceeds(sendPut('alice', { date: 'x'.repeat(40) }));
          await prep({ 시작일: 5 }); await noPut(); await assertSucceeds(withDel('alice', PUT));
        });
        test('신청이 있는 동안 그룹 밖 사람이 들어온 뒤에는 고치기도 거부', async () => { await prep(); await assertSucceeds(sendPut('dave')); await addIn('carol'); await assertFails(sendPut('dave', { count: 4 })); await assertFails(sendPut('dave')); });
        test('읽기: 운영진은 하나도 목록도, 모임 관리자는 자기 모임 것 하나만. 보통 멤버 · 운영진 아닌 그룹 멤버 · 그룹 밖은 거부', async () => {
          await put({ owner: 'erin', admins: ['zoe'], memberUids: ['alice', 'dave', 'bob', 'erin', 'zoe', 'yan'] }); await prep(); await seedPut();
          const list = who => getDocs(collection(db(who), 'circles', C, 'asks'));
          for (const who of ['erin', 'zoe']) { const x = await assertSucceeds(getDoc(putRef(db(who)))); same(Object.keys(x.data()).sort(), ['at', 'by', 'byName', 'count', 'date', 'kind', 'name', 'no'], '칸'); same((await assertSucceeds(list(who))).size, 1, '목록'); await assertSucceeds(getCountFromServer(collection(db(who), 'circles', C, 'asks'))); await assertFails(getDoc(group(db(who)))); }
          for (const who of ['alice', 'dave']) { await assertSucceeds(getDoc(putRef(db(who)))); await assertFails(list(who)); }
          for (const who of ['bob', 'yan', 'carol', null]) { await assertFails(getDoc(putRef(db(who)))); await assertFails(list(who)); await assertFails(getDocs(collectionGroup(db(who), 'asks'))); }
          await seed(async d => { await setDoc(group(d, 'g-zoe'), newMeet('carol', READY)); await setDoc(putRef(d, 'g-zoe'), putAskOf('alice', { by: 'carol' })); }); await assertFails(getDoc(putRef(db('alice'), 'g-zoe'))); await assertSucceeds(getDoc(putRef(db('carol'), 'g-zoe'))); // 다른 모임의 것
          await noPut(); for (const who of ['erin', 'dave']) await assertSucceeds(getDoc(putRef(db(who)))); // 없는 문서: 거절됐는지 확인하는 길
          await inOff(); for (const who of ['alice', 'dave']) await assertFails(getDoc(putRef(db(who)))); await assertSucceeds(getDoc(putRef(db('erin')))); // 준비 중이 아니면 모임 관리자는 못 읽음
        });
        test('지우기: 운영진 · 모임 관리자 · 올린 본인(물러난 뒤에도)은 됨. 보통 멤버 · 운영진 아닌 그룹 멤버 · 그룹 밖 · 다른 그룹의 운영진은 거부', async () => {
          await runErin(); await prep(); await second({ owner: 'zoe', admins: [], memberUids: ['zoe'] });
          for (const who of ['alice', 'dave', 'erin']) { await seedPut('dave'); await assertSucceeds(deleteDoc(putRef(db(who)))); await assertSucceeds(deleteDoc(putRef(db(who)))); } // 이미 없는 것도
          await put(); await seedPut('dave'); for (const who of ['bob', 'erin', 'carol', 'zoe', null]) await assertFails(deleteDoc(putRef(db(who))));
          await noPut(); for (const who of ['bob', 'erin', 'carol']) await assertFails(deleteDoc(putRef(db(who)))); // 없는 문서를 지우는 것도 아무나는 못 함
          await seedPut('dave'); await seed(d => updateDoc(group(d), { admins: [], memberUids: ['alice', 'bob'] })); await outOfC('dave'); await assertSucceeds(deleteDoc(putRef(db('dave'))));
        });
        test('모임 지우기 + 신청 지우기 한 묶음 (주인). 모임이 먼저 사라진 신청은 운영진과 올린 본인이 지움', async () => {
          await prep(); await seedPut('dave'); const d = db('alice'); await put({ owner: 'erin', admins: [] });
          await assertSucceeds(batch(d, b => { b.delete(putRef(d)); b.delete(group(d)); })); same(await hasPut(), false, '신청');
          for (const who of ['erin', 'dave']) { await seedPut('dave'); await assertFails(deleteDoc(putRef(db('alice')))); await assertSucceeds(deleteDoc(putRef(db(who)))); }
        });
        test('count 는 겹치지 않게 센 수: 멤버 목록에 같은 uid 를 되풀이해 적어 두어도 부풀린 인원으로는 못 올림', async () => {
          await inOff(); for (const [who, extra] of [['alice', Array(28).fill('alice')], ['dave', Array(300).fill('bob')]]) {
            await prep({ memberUids: ['alice', 'bob', 'dave'] }); await noPut(); const list = ['alice', 'bob', 'dave', ...extra]; await assertSucceeds(upd(who, { memberUids: list })); // 규칙은 목록을 집합으로만 봐서 겹쳐 적는 것은 전부터 됨
            for (const n of [list.length, 4, 30, 2]) await assertFails(sendPut(who, { count: n })); await assertSucceeds(sendPut(who, { count: 3 })); await assertFails(sendPut(who, { count: list.length }));
          }
          await runErin(); await assertSucceeds(withDel('erin', PUT)); // 겹쳐 적힌 모임도 넣기는 됨
        });
        test('모임만 지워져 남은 신청: 같은 id 로 새로 만든 모임은 그 신청이 지워질 때까지 준비를 못 함. 새 주인은 남은 신청을 못 읽음', async () => {
          await runErin(); const mk = who => setDoc(group(db(who)), newMeet(who, { 이름: '딴 모임', kind: 'event' })), left = async () => { await prep(); await assertSucceeds(sendPut('dave')); await assertSucceeds(deleteDoc(group(db('alice')))); };
          for (const who of ['bob', 'carol']) { await left(); await assertSucceeds(mk(who)); await assertFails(getDoc(putRef(db(who)))); await assertFails(upd(who, READY)); await assertSucceeds(deleteDoc(putRef(db(who)))); same(await hasPut(), false, '치움'); await seed(d => deleteDoc(group(d))); await inBack(); } // carol 은 그룹 밖
          await left(); await assertSucceeds(mk('bob')); const d = db('bob');
          for (const more of [{}, { name: '세부', kind: 'trip' }]) await assertFails(batch(d, b => { b.update(group(d), READY); b.set(putRef(d), putAskOf('bob', { name: '딴 모임', kind: 'event', count: 1, byName: 'bob', ...more })); }));
          await assertFails(batch(d, b => { b.delete(putRef(d)); b.update(group(d), READY); })); await assertFails(withDel('erin', PUT)); await assertFails(withDel('erin', STOP));
          await assertSucceeds(deleteDoc(putRef(db('erin')))); await assertSucceeds(upd('bob', READY)); await assertSucceeds(sendPut('bob', { name: '딴 모임', kind: 'event', count: 1, byName: 'bob' })); await assertSucceeds(withDel('erin', PUT)); // 운영진이 치운 뒤에는 새 모임의 신청으로
        });
        test('모임을 지우고 같은 id 로 만들며 준비까지 한 묶음에 넣어도 남은 신청에 못 이어 붙임. 준비 중인 모임 문서를 통째로 덮어쓰기도 거부', async () => {
          const d = db('alice'), fresh = newMeet('alice', { 이름: '딴 모임' }); await prep(); await assertSucceeds(sendPut('dave'));
          await assertFails(batch(d, b => { b.delete(group(d)); b.set(group(d), { ...fresh, ...READY }); })); await assertFails(setDoc(group(d), { ...fresh, ...READY }));
          await assertFails(batch(d, b => { b.delete(group(d)); b.set(group(d), fresh); b.update(group(d), READY); })); same((await readG()).이름, '세부', '그대로');
        });
        test('다시 보내기: 준비 중이고 신청이 이미 있어도 준비(와 이름 맞추기)를 또 보내는 것은 됨', async () => {
          await prep(); await assertSucceeds(sendPut('dave')); await assertSucceeds(upd('dave', READY)); const d = db('dave');
          await assertSucceeds(batch(d, b => { b.update(group(d), READY); b.set(putRef(d), putAskOf('dave')); })); await runErin({ name: '새 등산' }); await assertSucceeds(upd('dave', { circleName: '새 등산' }));
        });
        test('지운 그룹(껍데기)의 신청: 모임 관리자와 올린 본인이 지움, 예전 운영진은 못 지우고 못 읽음. 그룹장은 껍데기로 바꾸기 전에 목록으로 지움', async () => {
          await runErin(); await prep(); await seedPut('dave'); for (const x of (await assertSucceeds(getDocs(collection(db('alice'), 'circles', C, 'asks')))).docs) await assertSucceeds(deleteDoc(x.ref));
          await seedPut('dave'); await shellNow(); await assertFails(deleteDoc(putRef(db('erin')))); await assertFails(getDoc(putRef(db('erin')))); await assertFails(getDocs(collection(db('alice'), 'circles', C, 'asks'))); await assertSucceeds(deleteDoc(putRef(db('alice'))));
          await seedPut('bob'); await assertSucceeds(deleteDoc(putRef(db('bob'))));
        });
      });

      describe('넣기', () => {
        test('수락: 모임 밖의 부그룹장 · 그룹장, 모임에 든 운영진. 신청이 같이 없어지고 멤버와 다른 칸은 그대로', async () => {
          await runErin(); const before = await readG();
          for (const who of ['erin', 'alice', 'dave']) { await prep(); await seedPut(); await assertSucceeds(withDel(who, PUT)); same(await four(), [C, 1, NAME, ''], '넣은 뒤'); same(await hasPut(), false, '신청'); same((await readG()).memberUids, before.memberUids, '멤버'); }
          await put({ owner: 'erin', admins: ['bob'] }); for (const who of ['erin', 'bob']) { await prep(); await seedPut(); await assertSucceeds(withDel(who, PUT)); } // bob = 부그룹장이면서 모임의 보통 멤버
          await assertFails(getDoc(group(db('erin')))); // 넣어 주어도 모임을 읽지는 못함
        });
        test('신청 문서 없이 준비만 된 모임도 운영진이 넣음 (지우기를 넣어도 안 넣어도)', async () => { await runErin(); await prep(); await assertSucceeds(withDel('erin', PUT)); await prep(); await assertSucceeds(upd('erin', PUT)); });
        test('바로 넣기: 운영진이면서 모임의 관리자면 준비 없이. circleAsk 는 빼도 빈 글자로 보내도 됨', async () => {
          for (const who of ['alice', 'dave']) for (const x of [PUT, INC]) { await inOff(); await assertSucceeds(withDel(who, x)); same((await four()).slice(0, 3), [C, 1, NAME], '넣은 뒤'); }
          await inOff({ circle: '', circleNo: 0, circleName: '', circleAsk: '' }); await assertSucceeds(upd('alice', PUT));
        });
        test('그룹 이름이 준비한 뒤에 바뀌었으면 새 이름으로 넣음. 옛 이름은 거부', async () => { await runErin({ name: '새 등산' }); await prep(); await seedPut(); await assertFails(withDel('erin', PUT)); await assertSucceeds(withDel('erin', { ...PUT, circleName: '새 등산' })); });
        test('보기 전용 멤버 · 이름만 적힌 멤버가 있어도 됨 (이름뿐인 사람은 규칙이 볼 수 없음)', async () => { await prep({ viewers: ['bob'], 멤버: 'Alice, Bob, Dave, 할머니' }); await assertSucceeds(withDel('dave', PUT)); });
        test('준비가 없는 남의 모임을 운영진이 넣기 거부 (모임의 보통 멤버인 운영진도, 뺀 모임도, 신청 문서를 지어내도)', async () => {
          await runErin({ admins: ['dave', 'erin', 'bob'] }); for (const who of ['erin', 'bob']) for (const x of [PUT, INC]) await assertFails(upd(who, x));
          await seedPut('erin'); await assertFails(withDel('erin', PUT)); await noPut();
          await inOff({ circle: '', circleNo: 1, circleName: '', circleAsk: '' }); for (const who of ['erin', 'bob']) await assertFails(upd(who, { ...PUT, circleNo: 2 })); await assertSucceeds(upd('dave', { ...PUT, circleNo: 2 }));
        });
        test('운영진 아닌 모임 관리자 · 보통 그룹 멤버 · 모임의 보통 멤버 · 그룹 밖 · 다른 그룹의 운영진 · 로그인 안 함 거부 (준비 중에도, 준비 없이도)', async () => {
          await put({ owner: 'yan', admins: [], memberUids: ['alice', 'dave', 'bob', 'erin', 'yan'] }); await second({ owner: 'zoe', admins: [], memberUids: ['zoe', 'alice', 'dave', 'bob', 'erin'] });
          for (const setUp of [inOff, prep]) { await setUp(); for (const who of ['alice', 'dave', 'bob', 'erin', 'carol', 'zoe', null]) await assertFails(upd(who, PUT)); }
          for (const who of ['zoe', 'alice']) await assertFails(upd(who, { ...PUT, circle: C2, circleName: '둘째' })); // C 에 준비 중인 모임을 C2 의 운영진이 자기 그룹으로
          await seedPut(); for (const who of ['alice', 'dave', 'bob', 'erin', 'zoe']) await assertFails(withDel(who, PUT));
          await runErin(); await assertSucceeds(updateDoc(cir(db('alice')), { admins: ['dave'] })); await assertFails(withDel('erin', PUT)); // 물러난 부그룹장
        });
        test('멤버 하나가 그룹 밖이면 거부: 처음부터 · 신청한 뒤에 모임에 들어옴 · 신청한 뒤에 그룹에서 내보내짐 · 그룹에서 나감', async () => {
          await inOff(); await addIn('carol'); await assertFails(upd('alice', PUT)); await prep(); await assertFails(upd('alice', PUT)); await outOfG('carol');
          await runErin(); await assertSucceeds(sendPut('dave')); await assertSucceeds(goCode('carol')); for (const who of ['erin', 'alice']) await assertFails(withDel(who, PUT)); // 준비 중이라 그룹 밖 사람도 초대 링크로 들어옴
          await assertSucceeds(deleteDoc(putRef(db('erin')))); same(await four(), [undefined, undefined, NAME, C], '준비는 그대로'); await outOfG('carol');
          await assertSucceeds(sendPut('dave')); await assertSucceeds(kick('alice', 'bob')); for (const who of ['erin', 'alice']) await assertFails(withDel(who, PUT));
          await runErin(); await assertSucceeds(leave('bob')); await assertFails(withDel('erin', PUT)); await runErin(); await assertSucceeds(withDel('erin', PUT));
        });
        test('번호는 앞 번호 + 1 인 정수만 (처음 1, 뺐다 넣으면 2), 빠지거나 그대로거나 건너뛰거나 되돌리면 거부', async () => {
          await runErin(); const noNo = swap(PUT, 'circleNo', undefined);
          for (const v of [0, 2, -1, '1', 1.5, '', null, true, deleteField()]) { await inOff(); await assertFails(upd('alice', { ...PUT, circleNo: v })); await prep(); await assertFails(upd('erin', { ...PUT, circleNo: v })); } await assertFails(upd('erin', noNo));
          for (const v of [0, 1, 3, -1, '2', 2.5, '', null, deleteField()]) { await inOff({ ...OFF, circleNo: 1 }); await assertFails(upd('alice', { ...PUT, circleNo: v })); await prep({ circle: '', circleNo: 1 }); await assertFails(upd('erin', { ...PUT, circleNo: v })); } await assertFails(upd('erin', noNo));
          await assertSucceeds(upd('erin', { ...PUT, circleNo: 2 })); same(await four(), [C, 2, NAME, ''], '두 번째');
        });
        test('번호가 실수 1.0 으로 저장돼 있어도 정수 2 로 넣음. 그 위의 increment(1) 은 실수 2.0 이라 거부', async () => {
          await runErin(); await prep({ circle: '', circleNo: 1 }); await assertSucceeds(updateDoc(group(db('bob')), { circleNo: increment(-0) })); // 멤버 누구나 저장 형식을 바꿀 수 있음 (diff 가 못 가름)
          for (const v of [increment(1), 1, 3]) await assertFails(upd('erin', { ...PUT, circleNo: v })); await assertSucceeds(withDel('erin', { ...PUT, circleNo: 2 }));
        });
        test('빼고 다시 넣기: 같은 그룹도 다른 그룹도 번호 2. 그 다음은 3', async () => {
          await second(); await assertSucceeds(upd('alice', PUT)); await assertSucceeds(upd('alice', OFF)); await assertSucceeds(upd('alice', { ...PUT, circleNo: 2 })); await assertSucceeds(upd('dave', OFF));
          await assertSucceeds(upd('alice', { circle: C2, circleNo: 3, circleName: '둘째', circleAsk: '' })); same(await four(), [C2, 3, '둘째', ''], '다른 그룹');
        });
        test('신청을 남긴 채 · circleAsk 를 남긴 채 · 틀린 이름 · 이상한 id · 다른 칸을 섞기 거부', async () => {
          await runErin(); await prep(); await seedPut(); for (const who of ['erin', 'alice']) await assertFails(upd(who, PUT)); await inOff(); await assertFails(upd('alice', PUT)); await noPut(); // 준비 없이 바로 넣을 때도 떠도는 신청이 없어야 함
          await prep(); await seed(async d => { await setDoc(doc(d, 'circles', C, 'x', 'y'), base()); await setDoc(cir(d, 'short'), base()); });
          for (const who of ['erin', 'alice']) for (const x of [INC, { ...PUT, circleAsk: C }, { ...PUT, circleAsk: C2 }, { ...PUT, circleName: '지어냄' }, { ...PUT, circleName: '' }, swap(swap(PUT, 'circleName', undefined), 'circleNo', 1.5), ...MIX.map(m => ({ ...PUT, ...m }))]) await assertFails(upd(who, x));
          await inOff(); for (const v of [`${C}/x/y`, 'short', NO_CIRCLE, 5, null, [C], '', deleteField()]) await assertFails(upd('alice', { ...PUT, circle: v }));
          for (const x of [{ circle: C }, { circle: C, circleName: NAME }, { circle: C, circleNo: 1 }, { circleNo: 1 }, { circleNo: 1, circleName: NAME }, { ...PUT, circleAsk: C }, ...MIX.map(m => ({ ...PUT, ...m }))]) await assertFails(upd('alice', x));
          same(await four(), [undefined, undefined, undefined, undefined], '그대로'); await assertSucceeds(upd('alice', PUT));
        });
        test('준비 중이면 circleName 이 이미 맞아 있어 빼고 보내도 됨 (화면은 늘 네 칸)', async () => { await runErin(); await prep(); await assertSucceeds(upd('erin', swap(PUT, 'circleName', undefined))); same(await four(), [C, 1, NAME, ''], '넣은 뒤'); });
        test('다른 그룹에 준비 중인 모임을 바로 넣기 · 그룹에서 그룹으로 바로 옮기기 · 이미 든 모임을 또 넣기 거부 (두 그룹의 그룹장이면서 모임 주인이어도)', async () => {
          await second(); const IN2 = { circle: C2, circleNo: 1, circleName: '둘째', circleAsk: '' };
          await prep(); await assertFails(upd('alice', IN2)); await inC(); for (const x of [{ ...IN2, circleNo: 2 }, IN2, { ...PUT, circleNo: 2 }, { circleNo: 2 }]) await assertFails(upd('alice', x)); await inC({ circleAsk: C2 }); await assertFails(upd('alice', { ...IN2, circleNo: 2 }));
          await inOff(); await assertSucceeds(upd('alice', IN2));
        });
        test('껍데기로는 못 넣음 (예전 그룹장 · 모임 주인이어도). 그만둔 다음에는 다른 그룹에 넣을 수 있음', async () => {
          await second(); await prep(); await shellNow(); for (const x of [PUT, { ...PUT, circleName: '' }, { circle: C, circleNo: 1, circleAsk: '' }]) await assertFails(upd('alice', x)); await inOff(); await assertFails(upd('alice', { ...PUT, circleName: '' }));
          await prep(); await assertSucceeds(withDel('alice', STOP)); await assertSucceeds(upd('alice', { circle: C2, circleNo: 1, circleName: '둘째', circleAsk: '' }));
        });
        test('한 묶음으로 빠져나가지 못함: 그룹에서 내보내기 + 넣기 · 나가기 + 넣기 · 껍데기 만들기 + 넣기 · 이름 바꾸기 + 옛 이름으로 넣기 · 물러나기 + 넣기', async () => {
          await runErin(); const at = (await read()).at; await prep(); const d = db('alice'), e = db('erin');
          await assertFails(batch(d, b => { b.update(cir(d), { memberUids: arrayRemove('bob') }); b.set(sub(d, 'cuts', 'bob'), now()); b.update(group(d), PUT); }));
          await assertFails(batch(d, b => { b.set(cir(d), { gone: true, memberUids: [], at }); b.update(group(d), PUT); }));
          await assertFails(batch(d, b => { b.update(cir(d), { name: '새 등산' }); b.update(group(d), PUT); }));
          await assertFails(batch(e, b => { b.update(cir(e), { memberUids: arrayRemove('erin'), admins: arrayRemove('erin') }); b.set(sub(e, 'cuts', 'erin'), now()); b.update(group(e), PUT); }));
          await outOfC('dave'); await put({ admins: ['erin'], memberUids: ['alice', 'dave', 'bob', 'erin'] }); // 신청도 같은 상태(묶음 뒤)를 봄
          await assertFails(batch(d, b => { b.update(cir(d), { memberUids: arrayRemove('bob') }); b.set(sub(d, 'cuts', 'bob'), now()); b.set(putRef(d), putAskOf('alice')); }));
          same(await four(), [undefined, undefined, NAME, C], '그대로'); await assertSucceeds(batch(d, b => { b.update(cir(d), { name: '새 등산' }); b.update(group(d), { ...PUT, circleName: '새 등산' }); }));
        });
        test('밖의 사람을 모임에서 내보내면서 넣기: 쓰기 하나로는 거부, 내보낸 답을 받은 뒤에는 됨', async () => {
          await inOff(); await addIn('carol'); await assertFails(upd('alice', { ...PUT, memberUids: arrayRemove('carol') })); await assertSucceeds(upd('alice', { memberUids: arrayRemove('carol') })); await assertSucceeds(upd('alice', PUT));
        });
        test('모임 문서를 한 묶음에서 두 번 고쳐 빠져나가지 못함: [넣기][그룹 밖 사람 승인] 차례를 바꿔도 · [빼기][다른 그룹에 넣기]', async () => {
          await inOff(askMode()); await seedAskMeet('carol'); await second(); const d = db('alice'), rq = doc(d, 'groups', G, 'requests', 'carol'), two = xs => batch(d, b => { for (const x of xs) b.update(group(d), x); b.delete(rq); });
          await assertFails(two([PUT, plus('carol')])); await assertFails(two([plus('carol'), PUT])); await inC(); await assertFails(batch(d, b => { b.update(group(d), OFF); b.update(group(d), { circle: C2, circleNo: 2, circleName: '둘째', circleAsk: '' }); }));
          await inOff(askMode()); await assertSucceeds(two([PUT]));
        });
        test('마지막 사람의 참가 신청 수락과 넣기를 한 묶음으로 보내는 것도 규칙은 받음 (화면은 따로 보냄)', async () => {
          await runErin(); await prep(); await addIn('carol'); await seedAsk('carol'); const e = db('erin'); await assertFails(upd('erin', PUT));
          await assertSucceeds(batch(e, b => { b.update(cir(e), { memberUids: arrayUnion('carol') }); b.delete(sub(e, 'requests', 'carol')); b.update(group(e), PUT); }));
        });
      });

      test('넣은 뒤: 들어오는 길 셋이 그룹 멤버에게만, 이름 맞추기와 빼기는 2단계 그대로, 준비 · 그만두기는 못 씀', async () => {
        for (const u of ['erin', 'carol']) await befriend('alice', u); await prep(); await assertSucceeds(goCode('carol')); await outOfG('carol'); await assertSucceeds(withDel('dave', PUT));
        await assertFails(goCode('carol')); await assertSucceeds(goCode('erin')); await outOfG('erin');
        await seed(async d => { await updateDoc(group(d), passMode()); for (const u of ['erin', 'carol']) await deleteDoc(join(d, u)); }); for (const u of ['erin', 'carol']) await assertSucceeds(tryPass(u)); await assertFails(goOnly('carol')); await assertSucceeds(goOnly('erin')); await outOfG('erin');
        await seed(d => updateDoc(group(d), askMode())); await assertFails(askMeet('carol')); await assertSucceeds(askMeet('erin')); await seedAskMeet('carol'); await assertFails(takeMeet('dave', 'carol')); await assertSucceeds(takeMeet('dave', 'erin'));
        for (const x of [STOP, READY, { circleAsk: C }, { circleNo: 2 }]) await assertFails(upd('alice', x));
        await assertSucceeds(updateDoc(cir(db('alice')), { name: '새 등산' })); await assertFails(upd('bob', { circleName: '새 등산' })); await assertSucceeds(upd('dave', { circleName: '새 등산' }));
        await assertFails(upd('bob', OFF)); await assertFails(upd('alice', { ...OFF, circleNo: 0 })); await assertSucceeds(upd('dave', OFF)); same(await four(), ['', 1, '', ''], '뺀 뒤'); await assertSucceeds(goCode('carol'));
      });

      test('넣기 전에 만든 친구 카드 · 받은 초대: 카드는 모임 문서대로 다시 써야 하고, 옛 초대로는 그룹 밖 사람이 못 들어옴', async () => {
        const card = (extra = {}) => ({ name: '세부', kind: 'trip', date: '', next: null, memberCount: 3, mode: 'password', at: serverTimestamp(), ...extra }), putCard = x => setDoc(uref(db('alice'), 'alice', 'cards', G), card(x));
        await prep(passMode()); await assertSucceeds(putCard()); await assertFails(putCard({ circle: C })); await assertSucceeds(withDel('alice', PUT)); await assertSucceeds(putCard()); await assertSucceeds(putCard({ circle: C })); await assertFails(putCard({ circle: '' })); await assertFails(goCode('carol'));
      });

      test('준비 중에는 예전 앱의 쓰기가 모두 그대로 되고 준비도 남음: 정보 · 새 소식 · 정산 팀 · 이름 · 사진 · 행 · 들어오기 셋(그룹 밖도) · 내보내기 · 나가기 · 권한 · 넘기기 · 그만두기 · 지우기', async () => {
        for (const u of ['carol', 'erin', 'zoe']) await befriend('alice', u); await prep(); await seedPut();
        await assertSucceeds(upd('bob', { 이름: '세부 3', 메모: 'm', 'activity.plan': serverTimestamp() })); await assertSucceeds(upd('bob', { teams: { t1: { name: '팀', members: ['Bob'], o: 0 } }, 정산방식: '팀', teamsBy: 'bob', teamsAt: serverTimestamp() })); await assertSucceeds(upd('bob', { 외화: 'EUR', 환율: 1500, 환율자동: true, 환율시각: 1 }));
        await assertSucceeds(updateDoc(group(db('bob')), new FieldPath('people', 'bob'), { name: '밥', photo: 'av:1' }, new FieldPath('pn', 'bob'), '밥'));
        await assertSucceeds(upPhoto(db('bob'), 'rp1', { post: 'postB', uid: 'bob', data: bytes(5) })); await assertSucceeds(dropPhoto(db('bob'), 'rp1')); await assertSucceeds(setDoc(row(db('bob'), 'rr1'), st('bob', { tab: '일정', 제목: 'x' })));
        await assertSucceeds(goCode('carol')); await assertSucceeds(upd('carol', { memberUids: arrayRemove('carol') })); await assertSucceeds(upd('dave', passMode())); await assertSucceeds(tryPass('erin')); await assertSucceeds(goOnly('erin')); await assertSucceeds(upd('dave', { memberUids: arrayRemove('erin') }));
        await assertSucceeds(upd('dave', askMode())); await assertSucceeds(askMeet('zoe')); await assertSucceeds(takeMeet('dave', 'zoe')); await assertSucceeds(upd('dave', { memberUids: arrayRemove('zoe'), banned: arrayUnion('zoe') }));
        await assertSucceeds(upd('dave', { 'perms.money': 'admin', joinRole: 'viewer', inviteExp: 0 })); await assertSucceeds(upd('alice', { modules: arrayUnion('notice'), inviteCode: CODE2 }));
        await assertSucceeds(upd('dave', { admins: arrayRemove('dave') })); await assertSucceeds(upd('alice', { admins: arrayUnion('dave') })); await assertSucceeds(upd('alice', { owner: 'dave', admins: ['alice'] })); await assertSucceeds(upd('alice', { memberUids: arrayRemove('alice'), admins: arrayRemove('alice') }));
        same(await four(), [undefined, undefined, NAME, C], '준비'); await assertSucceeds(deleteDoc(group(db('dave')))); same(await hasPut(), true, '예전 앱이 지우면 신청이 남음'); await assertSucceeds(deleteDoc(putRef(db('alice')))); // 남은 신청은 그룹장이
      });

      test('꽉 찬 모임(30명) + 꽉 찬 그룹(50명)에서도 식 한도 안: 준비 · 신청 · 준비와 신청 한 묶음 · 그만두기 · 거절 · 수락 · 바로 넣기 · 다시 넣기, 한 명이 밖이면 거부', async () => {
        const uids = ['alice', 'bob', 'dave', ...Array.from({ length: 27 }, (_, i) => `m${i}`)], BIG = '가'.repeat(40), PIC = `data:image/webp;base64,${'A'.repeat(5977)}`, rest = Array.from({ length: 19 }, (_, i) => `c${i}`);
        await put({ name: BIG, memo: '나'.repeat(500), memberUids: [...uids, 'erin', ...rest], admins: ['dave', 'erin', ...rest.slice(0, 8)], banned: Array.from({ length: 49 }, (_, i) => `banned-user-${i}`) });
        const full = (extra = {}) => seed(d => setDoc(group(d), { 이름: '세'.repeat(100), kind: 'trip', modules: MODS, 멤버: 'Alice', 시작일: '2027-01-01', owner: 'alice', admins: ['dave'], memberUids: uids, inviteCode: CODE, people: Object.fromEntries(uids.map(u => [u, { name: u.toUpperCase(), photo: PIC }])), pn: Object.fromEntries(uids.map(u => [u, u.toUpperCase()])),
          ...passMode(), activity: Object.fromEntries(['notice', 'poll', 'rsvp', 'plan', 'book', 'feed', 'money', 'prep', 'share', 'dues'].map(k => [k, ago(864e5)])), viewers: uids.slice(10, 20), banned: Array.from({ length: 50 }, (_, i) => `x${i}`), photoCount: 120, photoLast: 'p1', circle: '', circleNo: 1, circleName: '', ...extra }));
        const R = { circleAsk: C, circleName: BIG }, P = { circle: C, circleNo: 2, circleName: BIG, circleAsk: '' }, A = who => putAskOf(who, { name: '세'.repeat(100), date: '2027-01-01', count: 30, no: 2, byName: who.toUpperCase() });
        await full(); await assertSucceeds(upd('dave', R)); await assertSucceeds(setDoc(putRef(db('dave')), A('dave'))); await assertSucceeds(withDel('erin', P)); await full(); await assertSucceeds(withDel('alice', P));
        await full(); const d = db('dave'); await assertSucceeds(batch(d, b => { b.update(group(d), R); b.set(putRef(d), A('dave')); })); await assertSucceeds(withDel('dave', STOP)); await full(R); await seedPut(); await assertSucceeds(withDel('erin', STOP));
        await full({ ...R, memberUids: [...uids.slice(0, 29), 'zoe'], viewers: [] }); for (const who of ['erin', 'alice']) await assertFails(withDel(who, P)); await assertFails(setDoc(putRef(db('dave')), A('dave')));
      });
    });

    // ───── 5단계: 범위(그룹 내 공개 circleOpen)와 모집 — 카드 circles/{C}/meets/{G} ─────
    // alice = 그룹장이면서 모임 주인, dave = 부그룹장이면서 모임 관리자, bob = 그룹과 모임의 보통 멤버, erin = 그룹 멤버지만 모임 밖, carol = 그룹 밖.
    // 모임 밖 운영진은 erin 을 부그룹장으로 올려서(runErin), ‘나간 관리자’는 그룹에서 빼서(outC)
    describe('5단계: 범위와 모집', () => {
      const CLOSE = { circleOpen: '', circleMax: 0, circleUntil: 0 }, FIVE = { ...OFF, ...CLOSE }, open3 = (open = 'card', max = 0, until = 0) => ({ circleOpen: open, circleMax: max, circleUntil: until });
      const FOFF = { joinMode: { friends: 'off' }, passHash: deleteField(), passV: deleteField() }; // 예전 앱(setJoinMode)이 친구 공개를 끄는 모양
      const KEYS12 = ['at', 'born', 'count', 'date', 'end', 'kind', 'last', 'max', 'name', 'nextDate', 'open', 'until'];
      const START = { 이름: '세부', kind: 'trip', modules: MODS, 시작일: '2027-01-02', 종료일: '2027-01-05', owner: 'alice', admins: ['dave'], memberUids: ['alice', 'bob', 'dave'], inviteCode: CODE,
        people: { alice: { name: 'Alice', photo: '' }, bob: { name: 'Bob', photo: '' }, dave: { name: 'Dave', photo: '' } }, pn: { alice: 'Alice', bob: 'Bob', dave: 'Dave' }, photoCount: 4 };
      const meetRef = (d, id = G, cid = C) => doc(d, 'circles', cid, 'meets', id), fcRef = (d, owner = 'alice') => uref(d, owner, 'cards', G), rqRef = (d, who = 'erin') => doc(d, 'groups', G, 'requests', who);
      const day = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
      // 화면이 만드는 카드 값 (born 은 부르는 쪽에서)
      const rec = (g, more = {}) => { const date = day(g.시작일), end = day(g.종료일), nextDate = day((g.next || {}).date); return { name: g.이름 ?? '', kind: g.kind ?? 'trip', date, end, nextDate, last: [date, end, nextDate].sort().pop() || '9999-12-31',
        count: new Set(g.memberUids).size, open: g.circleOpen ?? '', max: g.circleMax ?? 0, until: g.circleUntil ?? 0, at: serverTimestamp(), ...more }; };
      const readCard = async (id = G) => { let x = null; await seed(async d => { x = (await getDoc(meetRef(d, id))).data() || null; }); return x; };
      const closed = (extra = {}) => seed(async d => { await setDoc(group(d), { ...START, ...INC, ...extra }); for (const r of [meetRef(d), fcRef(d), rqRef(d), rqRef(d, 'zoe'), rqRef(d, 'carol'), join(d, 'erin')]) await deleteDoc(r); });
      const seedCard5 = (more = {}) => seed(async d => { const g = (await getDoc(group(d))).data(); await setDoc(meetRef(d), rec(g, { at: ago(50 * min), born: ago(60 * min), ...more })); });
      const seedOpen = async (open = 'ask', extra = {}, card = {}) => { await closed({ ...open3(open), ...extra }); await seedCard5(card); };
      const seedFc = (owner = 'alice') => seed(d => setDoc(fcRef(d, owner), { name: '세부', kind: 'trip', memberCount: 3, mode: 'password', at: ago(min) }));
      const runErin = (extra = {}) => put({ admins: ['dave', 'erin'], ...extra });
      const outC = who => put({ admins: who === 'dave' ? [] : ['dave'], owner: who === 'alice' ? 'dave' : 'alice', ...(who === 'alice' ? { admins: [] } : {}), memberUids: ['alice', 'dave', 'bob', 'erin'].filter(u => u !== who) });
      // 범위를 바꾸는 묶음 [모임 + 카드 (+ 친구 카드 지우기)]. card: true 화면처럼 · false 안 씀 · 'del' 지움, cardMore 로 카드를 어긋나게
      const scope = async (who, x, { card = true, friendCard = false, extra = {}, cardMore = {} } = {}) => {
        const now0 = await readCard(), g = await readG(), d = db(who), open = x.circleOpen ?? g.circleOpen;
        return batch(d, b => {
          b.update(group(d), { ...x, ...extra });
          if (card === 'del') b.delete(meetRef(d));
          else if (card) { const v = rec({ ...g, ...x }, cardMore); if (now0) b.update(meetRef(d), { ...(now0.open !== open ? { born: serverTimestamp() } : {}), ...v }); else b.set(meetRef(d), { born: serverTimestamp(), ...v }); }
          if (friendCard) b.delete(fcRef(d));
        });
      };
      const shut = (who, extra = {}) => scope(who, CLOSE, { card: 'del', extra });
      const three = async () => { const g = await readG(); return [g.circleOpen, g.circleMax, g.circleUntil]; };
      const fixCard = async (who, more = {}, gid = G) => { const g = await readG(gid), had = await readCard(gid), d = db(who); return had ? updateDoc(meetRef(d, gid), rec(g, more)) : setDoc(meetRef(d, gid), { born: serverTimestamp(), ...rec(g, more) }); };
      const unlink = (who, x = FIVE, keep = false) => { const d = db(who); return batch(d, b => { b.update(group(d), x); if (!keep) b.delete(meetRef(d)); }); };
      const leaveC = (b, d, who, admin = false) => { b.update(cir(d), { memberUids: arrayRemove(who), ...(admin ? { admins: arrayRemove(who) } : {}) }); b.set(sub(d, 'cuts', who), now()); };
      // 범위에도 빼기에도 섞을 수 없는 칸들
      const MIX5 = [{ 이름: 'x' }, { 메모: 'x' }, { 'activity.plan': serverTimestamp() }, { memberUids: arrayRemove('bob') }, { memberUids: arrayUnion('erin') }, { inviteCode: CODE2 }, { inviteExp: 0 }, { circleNo: 2 }, { circleNo: deleteField() }, { circleAsk: '' }, { circleAsk: C2 }, { kind: 'meetup' },
        { admins: ['dave', 'bob'] }, { owner: 'dave' }, { viewers: ['bob'] }, { banned: ['zoe'] }, { 'perms.info': 'admin' }, { joinRole: 'viewer' }, { next: null }, { modules: ['plan'] }, { 폭: C }, { 아무칸: 1 }];
      beforeEach(() => closed());

      describe('범위: 켜기 · 바꾸기 · 닫기', () => {
        test('모임의 주인 · 관리자이면서 그룹 멤버가 켬: 그룹 내 공개 · 모집(인원과 마감이 있거나 0). 카드는 열두 칸', async () => {
          await put({ admins: [] }); // dave 는 그룹에서 보통 멤버
          for (const who of ['alice', 'dave']) for (const x of [open3('card'), open3('ask'), open3('ask', 10, nowMs() + 864e5), open3('ask', 30), open3('ask', 1)]) {
            await closed(); await assertSucceeds(scope(who, x)); same(await three(), Object.values(x), '모임'); const c = await readCard(); same(Object.keys(c).sort(), KEYS12, '카드의 칸'); same([c.open, c.max, c.until, c.count, c.last], [...Object.values(x), 3, '2027-01-05'], '카드'); same(c.born.toMillis(), c.at.toMillis(), '생긴 때');
          }
        });
        test('친구 공개를 켜 둔 모임: 끄기와 친구 카드 지우기까지 한 묶음으로 됨. 친구 카드가 없는데 지우기를 넣어도 됨', async () => {
          for (const mode of [passMode(), askMode()]) for (const has of [true, false]) { await closed(mode); if (has) await seedFc(); await assertSucceeds(scope('dave', open3('card'), { extra: FOFF, friendCard: true })); const g = await readG(); same([g.joinMode, g.passHash, g.passV], [{ friends: 'off' }, undefined, undefined], '친구 공개'); await assertFails(getDoc(fcRef(db('dave')))); }
          await closed({ joinMode: { friends: 'off' } }); await assertSucceeds(scope('alice', open3('ask'), { friendCard: true })); await closed({ joinMode: { friends: 'off' } }); await assertSucceeds(scope('alice', open3('ask')));
          await closed({ joinMode: null }); await assertFails(scope('alice', open3('card'))); await assertSucceeds(scope('alice', open3('card'), { extra: FOFF })); // 화면은 off 가 아니면 늘 같이 끔
        });
        test('바꾸기: 인원 · 마감 늘리기 · 모집 ↔ 그룹 내 공개. born 은 open 이 바뀔 때만 새로', async () => {
          await seedOpen('ask', open3('ask', 5, nowMs() + 6e5)); const b0 = (await readCard()).born.toMillis();
          await assertSucceeds(scope('dave', open3('ask', 6, nowMs() + 6e5))); await assertSucceeds(scope('alice', open3('ask', 6, nowMs() + 864e5))); await assertSucceeds(scope('alice', open3('ask'))); same((await readCard()).born.toMillis(), b0, '그대로');
          await assertSucceeds(scope('dave', open3('card'))); const b1 = (await readCard()).born.toMillis(); if (b1 <= b0) throw new Error('born'); await assertSucceeds(scope('dave', open3('ask', 4))); if ((await readCard()).born.toMillis() < b1) throw new Error('born 2');
          await assertSucceeds(scope('dave', open3('ask', 4))); // 같은 것을 또 보내도 됨
        });
        test('닫기: 세 칸을 비우고 카드도 지움. 닫으면서 비밀번호나 승인을 켜는 것도 한 묶음으로 됨', async () => {
          for (const who of ['alice', 'dave']) for (const open of ['card', 'ask']) for (const extra of [{}, passMode(), askMode()]) { await seedOpen(open); await assertSucceeds(shut(who, extra)); same(await three(), ['', 0, 0], '닫힘'); same(await readCard(), null, '카드'); same((await readG()).circle, C, '그룹에는 남음'); }
          await seedOpen(); await seed(d => deleteDoc(meetRef(d))); await assertSucceeds(upd('dave', CLOSE)); // 카드가 이미 없으면 지우기를 안 넣어도 됨
        });
        test('그룹을 나간 관리자 · 지운 그룹(껍데기) · 없는 그룹이어도 닫기는 됨 (닫으면서 친구 공개 켜기도)', async () => {
          for (const extra of [{}, passMode()]) { await outC('dave'); await seedOpen(); await assertSucceeds(shut('dave', extra)); await outC('alice'); await seedOpen('card'); await assertSucceeds(shut('alice', extra)); await seedOpen(); await shellNow(); await assertSucceeds(shut('dave', extra)); }
          await closed({ ...open3('ask'), circle: 'circle-no-such-group-0000' }); await assertSucceeds(upd('dave', CLOSE));
        });
        test('보통 멤버 · 모임 밖 그룹 멤버 · 그룹 밖 · 로그인 안 함 · 모임 밖의 부그룹장과 그룹장은 켜기도 바꾸기도 닫기도 못 함', async () => {
          for (const setUp of [() => runErin(), () => put({ owner: 'erin', admins: ['bob'] })]) {
            await setUp();
            for (const who of ['bob', 'erin', 'carol', 'zoe', null]) {
              await closed(); await assertFails(scope(who, open3('card'))); await assertFails(scope(who, open3('ask', 10)));
              await seedOpen('ask', {}, { max: 10 }); await assertFails(upd(who, { circleMax: 10 })); // 카드는 이미 맞는 셈: 모임 문서의 규칙이 막는지
              await assertFails(shut(who)); await seed(d => deleteDoc(meetRef(d))); await assertFails(upd(who, CLOSE)); same(await three(), ['ask', 0, 0], '그대로');
            }
          }
        });
        test('나간 관리자는 닫기 말고는 못 함: 켜기 · 마감 늘리기 · 인원 바꾸기 · 모집 켜기 · 모집만 끄기. 껍데기와 없는 그룹에서도', async () => {
          for (const gone of [() => outC('dave'), shellNow]) {
            await put(); await closed(); await gone(); for (const x of [open3('card'), open3('ask')]) await assertFails(scope('dave', x));
            // 카드가 이미 새 값과 같다고 해도 (모임 문서의 규칙이 그룹 멤버인지 봄)
            await seedOpen('ask', {}, { max: 10 }); await assertFails(upd('dave', { circleMax: 10 })); const u = nowMs() + 864e5; await seedOpen('ask', {}, { until: u }); await assertFails(upd('dave', { circleUntil: u }));
            await seedOpen('card', {}, { open: 'ask' }); await assertFails(upd('dave', { circleOpen: 'ask' })); await seedOpen('ask', {}, { open: 'card' }); await assertFails(upd('dave', { circleOpen: 'card' }));
          }
          await put(); await seedOpen('ask', {}, { max: 10 }); await assertSucceeds(upd('dave', { circleMax: 10 })); // 같은 쓰기가 그룹 멤버일 때는 됨
        });
        test('그룹 나가기와 한 묶음으로는 켜지도 바꾸지도 못함. 닫기는 됨', async () => {
          const d = db('dave'); await closed(); const g = await readG();
          await assertFails(batch(d, b => { leaveC(b, d, 'dave', true); b.update(group(d), open3('card')); b.set(meetRef(d), rec({ ...g, ...open3('card') }, { born: serverTimestamp() })); }));
          await seedOpen('ask', {}, { max: 10 }); await assertFails(batch(d, b => { leaveC(b, d, 'dave', true); b.update(group(d), { circleMax: 10 }); }));
          await assertSucceeds(batch(d, b => { leaveC(b, d, 'dave', true); b.update(group(d), CLOSE); b.delete(meetRef(d)); }));
        });
        test('카드 없이 켜기 · 카드를 두고 닫기 · 카드를 안 고친 바꾸기 거부', async () => {
          for (const x of [open3('card'), open3('ask', 5)]) await assertFails(scope('alice', x, { card: false }));
          await seedOpen('card'); await assertFails(upd('alice', CLOSE)); await assertFails(scope('alice', CLOSE, { card: false })); await assertFails(scope('alice', open3('ask', 5), { card: false })); await assertFails(scope('alice', open3('ask'), { card: 'del' }));
          await seedOpen(); await assertFails(upd('alice', { circleMax: 5 })); await assertFails(upd('alice', { circleUntil: nowMs() + 864e5 })); same(await three(), ['ask', 0, 0], '그대로');
        });
        test('카드의 open · max · until 이 하나씩 다르면 거부 (켤 때도, 바꿀 때 카드만 어긋나 있어도)', async () => {
          const until = nowMs() + 864e5, x = open3('ask', 10, until);
          for (const cardMore of [{ open: 'card' }, { max: 9 }, { max: 0 }, { until: until + 1 }, { until: 0 }]) await assertFails(scope('alice', x, { cardMore })); await assertSucceeds(scope('alice', x));
          for (const cardMore of [{ open: 'card' }, { max: 9 }, { until: until + 1 }]) { await seedOpen('ask', open3('ask', 3, until - 5), { open: 'ask', max: 10, until, ...cardMore }); await assertFails(upd('alice', x)); }
          await seedOpen('ask', open3('ask', 3, until - 5), { max: 10, until }); await assertSucceeds(upd('alice', x));
        });
        test('친구 공개를 켠 채로는 못 켬 (비밀번호 · 승인), 켜면서 친구 공개를 켜거나 열어 둔 채 바꾸면서 켜는 것도 거부', async () => {
          for (const mode of [passMode(), askMode()]) {
            await closed(mode); for (const open of ['card', 'ask']) await assertFails(scope('alice', open3(open), { friendCard: true })); await closed(); await assertFails(scope('alice', open3('card'), { extra: mode }));
            await seedOpen('ask', {}, { max: 10 }); await assertFails(upd('alice', { circleMax: 10, ...mode }));
          }
          for (const bad of [{ joinMode: { friends: 'everyone' } }, { joinMode: { friends: 'off', all: 1 } }, { passHash: 'x' }, { passV: 3 }]) { await closed(); await assertFails(scope('alice', open3('card'), { extra: bad })); await seedOpen(); await assertFails(shut('alice', bad)); }
        });
        test('주인의 친구 카드를 남긴 채 켜기 거부 (친구 공개를 같이 꺼도). 지우기를 같이 넣으면 됨. 이미 연 모임을 바꿀 때는 안 봄', async () => {
          for (const mode of [{}, passMode()]) { await closed(mode); await seedFc(); const extra = mode.joinMode ? FOFF : {}; for (const who of ['alice', 'dave']) await assertFails(scope(who, open3('card'), { extra })); await assertSucceeds(scope('dave', open3('card'), { extra, friendCard: true })); }
          await seedOpen(); await seedFc(); await assertSucceeds(scope('dave', open3('ask', 9)));
          // 켜는 묶음이나 닫는 묶음에 친구 카드 쓰기를 끼우지 못함
          const fc = { name: '세부', kind: 'trip', memberCount: 3, mode: 'password', at: serverTimestamp() }, d = db('alice'); await closed(passMode()); const g = await readG();
          await assertFails(batch(d, b => { b.update(group(d), { ...open3('card'), ...FOFF }); b.set(meetRef(d), rec({ ...g, ...open3('card') }, { born: serverTimestamp() })); b.set(fcRef(d), fc); }));
          await seedOpen(); await assertFails(batch(d, b => { b.update(group(d), { ...CLOSE, ...passMode() }); b.delete(meetRef(d)); b.set(fcRef(d), fc); }));
        });
        test('넘긴 뒤 남은 옛 주인의 친구 카드: 규칙은 지금 주인의 것만 봐서 켜짐. 켜면서(또는 켠 뒤에) 관리자들의 카드 지우기를 보내면 없어짐', async () => {
          const has = async () => { let x; await seed(async d => { x = (await getDoc(fcRef(d, 'dave'))).exists(); }); return x; };
          const on = (who, ids) => { const d = db(who); return batch(d, b => { b.update(group(d), open3('card')); b.set(meetRef(d), rec({ ...START, ...INC, ...open3('card') }, { born: serverTimestamp() })); ids.forEach(u => b.delete(fcRef(d, u))); }); };
          for (const who of ['alice', 'dave']) { await closed(); await seedFc('dave'); await assertSucceeds(on(who, ['alice'])); same(await has(), true, '남음'); await assertSucceeds(deleteDoc(fcRef(db(who), 'dave'))); await closed(); await seedFc('dave'); await assertSucceeds(on(who, ['alice', 'dave'])); same(await has(), false, '지움'); }
          await closed(); await seedFc('dave'); for (const who of ['bob', 'erin', 'carol']) await assertFails(deleteDoc(fcRef(db(who), 'dave')));
        });
        test('인원과 마감은 모집일 때만', async () => {
          for (const x of [open3('card', 5), open3('card', 0, nowMs() + 864e5), open3('card', 5, 1)]) await assertFails(scope('alice', x)); await seedOpen('ask', open3('ask', 5, 9)); await assertFails(scope('alice', { circleOpen: 'card' }, { cardMore: { max: 5, until: 9 } })); await assertSucceeds(scope('alice', open3('card')));
          for (const x of [{ circleMax: 5 }, { circleUntil: 5 }, { circleOpen: '', circleMax: 5 }, { circleOpen: '', circleUntil: 5 }]) { await closed(); await assertFails(upd('alice', x)); await seedOpen('ask', open3('ask', 1, 1)); await assertFails(unlink('alice', { ...CLOSE, ...x })); }
        });
        test('값의 범위와 모양: 31 · -1 · 5.5 · 글자 · null · 이상한 circleOpen 거부', async () => {
          const bad = [...[31, -1, 5.5, 0.5, '10', null, true, [5], NaN].map(v => ({ circleMax: v })), ...[-1, 1.5, 'x', null, Infinity, NaN].map(v => ({ circleUntil: v })), ...['join', 'off', 'ASK', null, true, 5, ['ask']].map(v => ({ circleOpen: v }))];
          const K = { circleOpen: 'open', circleMax: 'max', circleUntil: 'until' };
          for (const x of bad) {
            await closed(); await assertFails(scope('alice', { ...open3('ask'), ...x }));
            const [k, v] = Object.entries(x)[0]; await seedOpen('ask', {}, { [K[k]]: v }); await assertFails(upd('alice', x)); // 카드에 같은 값이 이미 있더라도
          }
        });
        test('숫자가 5.0 같은 실수로 저장돼 있어도(멤버 누구나 바꿀 수 있음) 마감만 · 인원만 바꾸기 · 모집 요청 · 카드 고치기 · 닫기가 그대로 됨', async () => {
          await seedOpen('ask', open3('ask', 5, nowMs() + 6e5)); await seed(d => updateDoc(group(d), { viewers: ['bob'] })); await assertSucceeds(upd('bob', { circleMax: increment(-0), circleUntil: increment(-0) }));
          const until = nowMs() + 864e5; await assertSucceeds(scope('dave', { circleUntil: until })); await assertSucceeds(askMeet('erin')); await assertSucceeds(fixCard('bob')); await assertSucceeds(upd('bob', { circleMax: increment(-0), circleUntil: increment(-0) })); await assertSucceeds(scope('dave', { circleMax: 6 })); await assertSucceeds(upd('bob', { circleMax: increment(-0) })); await assertSucceeds(shut('dave'));
        });
        test('다른 칸을 섞으면 거부 (켜기 · 바꾸기 · 닫기, 주인도 관리자도)', async () => {
          for (const who of ['alice', 'dave']) for (const x of [...MIX5, { circleName: '' }, { circleName: 'x' }]) {
            await closed(); await assertFails(scope(who, open3('card'), { extra: x }));
            await seedOpen('ask', {}, { max: 10 }); await assertFails(upd(who, { circleMax: 10, ...x })); await seed(d => deleteDoc(meetRef(d))); await assertFails(upd(who, { ...CLOSE, ...x }));
          }
          // 카드를 새 이름 · 인원에 맞춰 써도
          const d = db('alice'); await closed(); const g = await readG();
          for (const [x, more] of [[{ 이름: 'x' }, { name: 'x' }], [{ memberUids: ['alice', 'dave'] }, { count: 2 }], [{ kind: 'meetup' }, { kind: 'meetup' }]]) await assertFails(batch(d, b => { b.update(group(d), { ...open3('card'), ...x }); b.set(meetRef(d), rec({ ...g, ...open3('card') }, { born: serverTimestamp(), ...more })); }));
        });
        test('그룹 없는 모임 · 뺀 모임 · 넣는 중인 모임은 못 켬 (카드를 같이 써도, 넣기와 섞어도)', async () => {
          for (const x of [{ circle: deleteField(), circleNo: deleteField(), circleName: deleteField() }, OFF, { circle: '', circleName: NAME, circleAsk: C }]) {
            await closed(); await seed(d => updateDoc(group(d), x)); for (const card of [true, false]) for (const open of ['card', 'ask']) await assertFails(scope('alice', open3(open), { card })); await assertFails(upd('alice', CLOSE)); await assertFails(upd('alice', { circleMax: 1 }));
            await assertFails(scope('alice', { circle: C, circleNo: 2, circleName: NAME, circleAsk: '', ...open3('card') }));
          }
        });
        test('한 묶음에서 모임을 두 번 고쳐 빠져나가지 못함: [켜기][비밀번호 켜기] 차례를 바꿔도 · [닫기][카드 쓰기]', async () => {
          const d = db('alice'); await closed(); const g = await readG(), card = b => b.set(meetRef(d), rec({ ...g, ...open3('card') }, { born: serverTimestamp() }));
          for (const xs of [[open3('card'), passMode()], [passMode(), open3('card')]]) await assertFails(batch(d, b => { for (const x of xs) b.update(group(d), x); card(b); }));
          await seedOpen('card'); await assertFails(batch(d, b => { b.update(group(d), CLOSE); b.update(meetRef(d), { at: serverTimestamp() }); }));
        });
        test('예전 앱이 모임만 지워 남은 카드: 같은 id 로 새로 만든 모임이 그 카드를 그대로 쓰며 켜지 못함. 카드를 새로 쓰면 됨', async () => {
          await seedOpen('ask'); await assertSucceeds(deleteDoc(group(db('alice')))); await assertSucceeds(make('erin', INC, G)); same((await readCard()).name, '세부', '남은 카드');
          await assertFails(upd('erin', open3('ask'))); await assertFails(scope('erin', open3('ask'), { card: false })); await assertSucceeds(scope('erin', open3('ask'))); same((await readCard()).name, '새 모임', '새 카드');
        });
        test('카드로 모임 id 를 안 그룹 멤버: 살아 있는 모임을 같은 id 로 다시 만들거나 지우지 못함. 닫고 다 지운 뒤에 모임을 지우면 같은 id 로 만들어도 볼 것이 없음', async () => {
          await seedOpen('ask'); await seed(d => setDoc(rqRef(d, 'zoe'), { name: 'Z', photo: '', at: ago(min) })); const e = db('erin'), a = db('alice'), KIDS = ['rows', 'photos', 'joins', 'requests'];
          await assertFails(make('erin', INC, G)); await assertFails(make('erin', {}, G)); await assertFails(deleteDoc(group(e))); await assertFails(batch(e, b => { b.delete(group(e)); b.delete(meetRef(e)); }));
          await assertSucceeds(shut('alice')); for (const k of KIDS) for (const x of (await assertSucceeds(getDocs(collection(a, 'groups', G, k)))).docs) await assertSucceeds(deleteDoc(x.ref));
          await assertSucceeds(batch(a, b => { b.delete(group(a)); b.delete(meetRef(a)); })); await assertSucceeds(make('erin', INC, G)); for (const k of KIDS) same((await assertSucceeds(getDocs(collection(e, 'groups', G, k)))).size, 0, k);
        });
      });

      describe('예전 앱의 쓰기', () => {
        test('친구 공개: 닫힌 모임과 그룹 없는 모임은 켜기 · 바꾸기 · 끄기 그대로. 열린 모임은 끄기만 되고 켜기는 거부', async () => {
          const plain = () => seed(d => setDoc(group(d), START)), zero = () => closed(CLOSE);
          for (const setUp of [closed, zero, plain]) for (const who of ['alice', 'dave']) { await setUp(); for (const x of [passMode(), { joinMode: { friends: 'password' } }, { ...FOFF, ...askMode() }, { joinMode: { friends: 'password' }, passHash: HASH2 }, FOFF, { joinMode: null }]) await assertSucceeds(upd(who, x)); }
          for (const open of ['card', 'ask']) for (const who of ['alice', 'dave']) {
            await seedOpen(open); await assertSucceeds(upd(who, FOFF)); await assertSucceeds(upd(who, { joinMode: { friends: 'off' } }));
            for (const x of [passMode(), askMode(), { ...FOFF, ...askMode() }, { joinMode: { friends: 'password' } }, { joinMode: null }]) await assertFails(upd(who, x));
            await assertSucceeds(upd(who, { passHash: HASH2 })); // 친구 공개가 꺼져 있어 쓰이지 않는 값
          }
        });
        test('빼기 두 칸: 닫힌 모임은 그대로 됨(범위 칸이 없는 것도, 열었다 닫아 0 이 남은 것도). 열린 모임은 거부', async () => {
          await runErin(); for (const who of ['alice', 'dave', 'erin']) { await closed(); await assertSucceeds(upd(who, OFF)); await closed(CLOSE); await assertSucceeds(upd(who, OFF)); await closed(); await assertSucceeds(scope('dave', open3('ask', 9))); await assertFails(upd(who, OFF)); await assertFails(unlink(who, OFF)); await assertSucceeds(shut('dave')); await assertSucceeds(upd(who, OFF)); }
          await seedOpen(); await seed(d => deleteDoc(meetRef(d))); for (const who of ['alice', 'dave', 'erin']) await assertFails(upd(who, OFF)); same((await readG()).circle, C, '그대로');
        });
        test('열린 모임에서도 그대로: 정보 · 다음 일정 · 새 소식 · 정산 팀 · 이름 · 사진 · 행 · 권한 · 이름 맞추기 · 코드로 들어오기 · 내보내기 · 넘기기 · 나가기 · 지우기', async () => {
          await put({ name: '새 등산' }); await seedOpen();
          await assertSucceeds(upd('bob', { 이름: '세부 3', 시작일: '2027-02-01', 'activity.plan': serverTimestamp() })); await assertSucceeds(upd('bob', { next: { date: '2027-02-02', time: '', title: 'x' } })); await assertSucceeds(upd('bob', { teams: { t1: { name: '팀', members: ['Bob'], o: 0 } }, 정산방식: '팀', teamsBy: 'bob', teamsAt: serverTimestamp() }));
          await assertSucceeds(updateDoc(group(db('bob')), new FieldPath('people', 'bob'), { name: '밥', photo: 'av:1' }, new FieldPath('pn', 'bob'), '밥')); await assertSucceeds(upPhoto(db('bob'), 'sp1', { post: 'postB', uid: 'bob', data: bytes(5) })); await assertSucceeds(setDoc(row(db('bob'), 'sr1'), st('bob', { tab: '일정', 제목: 'x' })));
          await assertSucceeds(upd('dave', { 'perms.money': 'admin', joinRole: 'member', inviteExp: 0 })); await assertSucceeds(upd('dave', { inviteCode: CODE2 })); await assertSucceeds(upd('dave', { circleName: '새 등산' })); await assertSucceeds(goCode('erin', { code: CODE2 })); await assertFails(goCode('carol', { code: CODE2 }));
          await assertSucceeds(upd('dave', { memberUids: arrayRemove('bob'), banned: arrayUnion('bob') })); await assertSucceeds(upd('alice', { owner: 'dave', admins: ['alice'] })); await assertSucceeds(upd('alice', { memberUids: arrayRemove('alice'), admins: arrayRemove('alice') }));
          same([...(await three()), (await readCard()).name], ['ask', 0, 0, '세부'], '범위와 낡은 카드'); await assertSucceeds(deleteDoc(group(db('dave'))));
        });
        test('카드를 모르는 앱이 그룹을 지워도 껍데기로는 됨. 남은 카드는 아무도 못 읽고 모임의 관리자만 지움', async () => {
          await runErin(); await seedOpen(); await assertSucceeds(setDoc(cir(db('alice')), { gone: true, memberUids: [], at: (await read()).at }));
          for (const who of ['alice', 'dave', 'bob', 'erin', 'carol']) { await assertFails(getDoc(meetRef(db(who)))); await assertFails(getDocs(collection(db(who), 'circles', C, 'meets'))); } for (const who of ['bob', 'erin', 'carol']) await assertFails(deleteDoc(meetRef(db(who)))); await assertSucceeds(deleteDoc(meetRef(db('dave'))));
          // 껍데기를 가리키는 모임도 카드와 한 묶음으로 지우면 남지 않음. 모임까지 카드 없이 지워지면 그 카드는 아무도 못 읽고 못 지움
          await seedCard5(); const a = db('alice'); await assertSucceeds(batch(a, b => { b.delete(group(a)); b.delete(meetRef(a)); })); same(await readCard(), null, '카드');
          await seedOpen(); await assertSucceeds(deleteDoc(group(a))); for (const who of ['alice', 'dave', 'bob', 'erin', 'carol']) { await assertFails(getDoc(meetRef(db(who)))); await assertFails(getDocs(collection(db(who), 'circles', C, 'meets'))); await assertFails(deleteDoc(meetRef(db(who)))); }
        });
      });

      describe('카드 (circles/{그룹}/meets/{모임})', () => {
        test('낡은 카드 고치기: 그룹에도 모임에도 든 사람이면 됨 (보기 전용도). 이름 · 날짜 · 다음 일정 · 인원', async () => {
          await seedOpen('ask', { viewers: ['bob'] }); const b0 = (await readCard()).born.toMillis();
          for (const who of ['bob', 'dave', 'alice']) for (const x of [{ 이름: `세부 ${who}` }, { 시작일: '2027-03-01', 종료일: '2027-03-04' }, { next: { date: '2027-04-01', time: '', title: '비밀 제목' } }, { memberUids: ['alice', 'bob', 'dave', 'm1'] }, { memberUids: ['alice', 'bob', 'dave'] }, { next: null }]) { await seed(d => updateDoc(group(d), x)); await assertSucceeds(fixCard(who)); }
          const c = await readCard(); same([c.born.toMillis(), Object.keys(c).sort()], [b0, KEYS12], 'born 과 칸');
        });
        test('last 는 시작일 · 종료일 · 다음 일정 가운데 가장 늦은 날, 없으면 9999-12-31. 형식이 이상한 날짜는 빈 글자', async () => {
          const A = '2027-01-02', B = '2027-01-05', N = '2027-02-01', nx = date => ({ next: { date, time: '', title: 'x' } });
          for (const [x, want] of [[{ 시작일: A, 종료일: B }, [A, B, '', B]], [{ 시작일: A, 종료일: A, ...nx(N) }, [A, A, N, N]], [{ 시작일: A, 종료일: '2027-03-01', ...nx(N) }, [A, '2027-03-01', N, '2027-03-01']], [{ 시작일: B, 종료일: A }, [B, A, '', B]], [{ 시작일: '', 종료일: '' }, ['', '', '', '9999-12-31']], [{ 시작일: deleteField(), 종료일: deleteField(), next: null }, ['', '', '', '9999-12-31']], [{ 시작일: '', 종료일: '', ...nx(N) }, ['', '', N, N]], [{ 시작일: A, 종료일: '' }, [A, '', '', A]],
            ...['2027/01/02', '2027-1-2', '3월', 5, ['2027-01-02'], null, ` ${A}`, `${A}T`].map(v => [{ 시작일: v, 종료일: B }, ['', B, '', B]]), [{ 시작일: A, 종료일: 'x' }, [A, '', '', A]], [{ 시작일: A, 종료일: B, next: {} }, [A, B, '', B]], [{ kind: 'meetup', 시작일: A, 종료일: A, ...nx(N) }, [A, A, N, N]]]) {
            await seedOpen('ask'); await seed(d => updateDoc(group(d), { next: deleteField(), ...x })); await assertSucceeds(fixCard('bob')); const c = await readCard(); same([c.date, c.end, c.nextDate, c.last], want, JSON.stringify(x));
            for (const last of ['9999-12-31', '2027-12-31', '', A, B].filter(v => v !== want[3])) await assertFails(fixCard('bob', { last }));
          }
          await seedOpen('ask', { 시작일: '2027/01/02', 종료일: '' }); await assertFails(fixCard('bob', { date: '2027/01/02' }));
        });
        test('열두 칸을 하나씩: 원본과 다른 값 · 빠진 칸 · 모르는 칸 거부 (만들기도 고치기도)', async () => {
          const BAD = { name: ['훔친 이름', '', 5, null], kind: ['meetup', '', null], date: ['2027-01-01', '', null], end: ['2027-01-02', '', null], nextDate: ['', '2027-02-02', null], last: ['2027-01-05', '2027-01-02', '9999-12-31', '', null], count: [2, 4, 0, '3', 3.5, null], open: ['card', '', 'join', null], max: [0, 9, 11, '10', null], until: [0, 1, 'x', null],
            born: [ago(min), ago(-min), 1, 'x', null, serverTimestamp()], at: [ago(min), ago(100), 1, 'x', null] };
          const until = nowMs() + 864e5, on = { ...open3('ask', 10, until), next: { date: '2027-02-01', time: '', title: 'x' } };
          for (const had of [false, true]) {
            await seedOpen('ask', on); if (!had) await seed(d => deleteDoc(meetRef(d))); const g = await readG(), c0 = await readCard(), full = more => ({ ...rec(g), born: had ? c0.born : serverTimestamp(), ...more });
            for (const [k, vs] of Object.entries(BAD)) { for (const v of vs) if (had || k !== 'born' || v !== vs[5]) await assertFails(setDoc(meetRef(db('bob')), full({ [k]: v }))); const x = full(); delete x[k]; await assertFails(setDoc(meetRef(db('bob')), x)); }
            for (const x of [{ title: 'x' }, { by: 'bob' }, { memberUids: ['alice'] }, { inviteCode: CODE }, { no: 1 }]) await assertFails(setDoc(meetRef(db('bob')), full(x))); await assertSucceeds(setDoc(meetRef(db('bob')), full()));
          }
          for (const k of ['count', 'max', 'until']) await assertFails(updateDoc(meetRef(db('bob')), { [k]: increment(-0), at: serverTimestamp() })); // 저장 형식만 실수로
          await tick(); await assertFails(updateDoc(meetRef(db('bob')), { name: '세부' })); await assertSucceeds(updateDoc(meetRef(db('bob')), { at: serverTimestamp() }));
        });
        test('open 이 바뀔 때는 born 도 지금이어야 함', async () => {
          await seedOpen('card'); const born = (await readCard()).born; await assertFails(scope('dave', open3('ask'), { cardMore: { born } })); await assertSucceeds(scope('dave', open3('ask')));
        });
        test('이름이 100자를 넘거나 글자가 아닌 옛 모임은 카드를 못 씀. 이름 · 종류 칸이 없는 모임은 빈 글자와 trip', async () => {
          await seedOpen('ask', { 이름: '가'.repeat(100) }); await assertSucceeds(fixCard('bob')); for (const v of ['가'.repeat(101), 5, ['세부'], { a: 1 }]) { await seedOpen('ask', { 이름: v }); await assertFails(fixCard('bob')); }
          await seedOpen(); await seed(d => updateDoc(group(d), { 이름: deleteField(), kind: deleteField() })); await assertSucceeds(fixCard('bob')); same((({ name, kind }) => [name, kind])(await readCard()), ['', 'trip'], '빈 값');
        });
        test('인원은 겹치지 않게 센 수: 멤버 목록에 같은 uid 를 되풀이해 적어 두어도', async () => {
          await seedOpen(); await assertSucceeds(upd('dave', { memberUids: ['alice', 'bob', 'dave', 'bob', 'bob'] })); for (const count of [5, 4, 2]) await assertFails(fixCard('bob', { count })); await assertSucceeds(fixCard('bob')); same((await readCard()).count, 3, '인원');
        });
        test('모임 밖의 그룹 멤버와 부그룹장 · 그룹에서 나간 모임 멤버 · 둘 다 밖 · 로그인 안 함은 카드를 못 만들고 못 고침', async () => {
          await runErin(); await seedOpen(); for (const who of ['erin', 'carol', null]) { await assertFails(fixCard(who)); await assertFails(updateDoc(meetRef(db(who)), { at: serverTimestamp() })); }
          await outC('bob'); await assertFails(fixCard('bob')); await seed(d => deleteDoc(meetRef(d))); for (const who of ['bob', 'erin', 'carol', null]) await assertFails(fixCard(who)); await assertSucceeds(fixCard('dave'));
        });
        test('빠지는 묶음에 카드를 끼울 수 없음: 그룹 나가기 + 카드 · 모임 나가기 + 카드. 이름 바꾸기와 새 이름의 카드는 규칙이 받음', async () => {
          const d = db('bob'); await seedOpen(); const g = await readG();
          await assertFails(batch(d, b => { leaveC(b, d, 'bob'); b.update(meetRef(d), rec(g)); })); await assertFails(batch(d, b => { b.update(group(d), { memberUids: arrayRemove('bob') }); b.update(meetRef(d), rec(g, { count: 2 })); }));
          await assertSucceeds(batch(d, b => { b.update(group(d), { 이름: '새 세부' }); b.update(meetRef(d), rec(g, { name: '새 세부' })); }));
        });
        test('닫힌 모임 · 다른 그룹에 든 모임 · 그룹 없는 모임 · 넣는 중인 모임 · 없는 모임의 카드는 못 씀', async () => {
          await seed(d => setDoc(cir(d, C2), base({ name: '둘째' })));
          for (const x of [{}, CLOSE, { ...open3('ask'), circle: C2 }, { ...open3('ask'), circle: '' }, { circle: '', circleAsk: C }]) { await closed(x); const g = await readG(); for (const open of ['card', 'ask', '']) for (const who of ['alice', 'bob']) await assertFails(setDoc(meetRef(db(who)), rec(g, { open, born: serverTimestamp() }))); }
          await seedOpen(); await assertFails(setDoc(meetRef(db('alice'), G, C2), rec(await readG(), { born: serverTimestamp() }))); await assertFails(setDoc(meetRef(db('alice'), 'no-such'), rec(await readG(), { born: serverTimestamp() })));
          const d = db('alice'), g = newMeet('alice', INC); await assertFails(batch(d, b => { b.set(group(d, 'n5'), g); b.set(meetRef(d, 'n5'), rec(g, { open: 'card', born: serverTimestamp() })); })); // 만들기와 한 묶음으로 열지 못함
        });
        test('읽기: 그룹 멤버면 모임 밖이어도 하나 · 목록 · 화면의 세 질의 · 없는 카드. 그룹 밖 · 나간 사람 · 로그인 안 함은 거부 (모임 멤버여도)', async () => {
          await seedOpen(); await seed(async d => { const c = (await getDoc(meetRef(d))).data(); await setDoc(meetRef(d, 'g-old'), { ...c, last: '2020-01-01', born: ago(9 * min) }); await setDoc(meetRef(d, 'g-new'), { ...c, last: '2027-06-01', born: ago(1) }); });
          const all = d => collection(d, 'circles', C, 'meets'), qs = [d => query(all(d), where('last', '>=', '2026-12-30'), orderBy('last'), limit(30)), d => query(all(d), where('last', '<', '2026-12-30'), orderBy('last', 'desc'), limit(20)), d => query(all(d), orderBy('born', 'desc'), limit(5)), all];
          for (const who of ['erin', 'bob', 'dave', 'alice']) { const d = db(who); same(Object.keys((await assertSucceeds(getDoc(meetRef(d)))).data()).sort(), KEYS12, '칸'); same((await assertSucceeds(getDoc(meetRef(d, 'no-such')))).exists(), false, '없는 카드'); const got = []; for (const q of qs) got.push((await assertSucceeds(getDocs(q(d)))).docs.map(x => x.id)); same(got, [[G, 'g-new'], ['g-old'], ['g-new', 'g-old', G], ['g-new', 'g-old', G]], '질의'); await assertSucceeds(getCountFromServer(all(d))); }
          await outC('bob'); for (const who of ['bob', 'carol', null]) { const d = db(who); await assertFails(getDoc(meetRef(d))); await assertFails(getDoc(meetRef(d, 'no-such'))); for (const q of qs) await assertFails(getDocs(q(d))); }
          for (const who of ['alice', 'carol']) await assertFails(getDocs(collectionGroup(db(who), 'meets')));
        });
        test('카드가 보여도 모임 문서 · 행 · 사진 · 요청 목록 · 초대 코드는 못 읽음 (모임 밖의 그룹장도)', async () => {
          await put({ owner: 'erin', admins: ['dave'] }); await seedOpen(); const e = db('erin'); await assertSucceeds(getDoc(meetRef(e)));
          for (const r of [group(e), row(e, 'plan1'), row(e, 'postA'), photo(e, 'phA'), join(e, 'bob'), rqRef(e, 'zoe')]) await assertFails(getDoc(r)); for (const c of ['rows', 'photos', 'requests', 'joins']) await assertFails(getDocs(collection(e, 'groups', G, c)));
          await assertFails(getDocs(query(collection(e, 'groups'), where('circle', '==', C)))); await assertFails(getDocs(query(collection(e, 'groups'), where('circleOpen', '==', 'ask'))));
        });
        test('살아 있는 카드 지우기: 모임 밖 그룹 멤버 · 모임 밖 부그룹장 · 모임의 보통 멤버 · 그룹 밖은 거부. 그룹장 · 모임의 주인과 관리자(그룹을 나갔어도)는 됨', async () => {
          for (const open of ['card', 'ask']) { await runErin(); await seedOpen(open); for (const who of ['erin', 'bob', 'carol', null]) await assertFails(deleteDoc(meetRef(db(who)))); }
          for (const who of ['alice', 'dave']) { await seedOpen(); await assertSucceeds(deleteDoc(meetRef(db(who)))); await assertSucceeds(deleteDoc(meetRef(db(who)))); } // 이미 없는 것도
          for (const who of ['erin', 'bob', 'carol']) await assertFails(deleteDoc(meetRef(db(who)))); // 카드만 없어진 열린 모임도 살아 있는 것
          await outC('dave'); await seedOpen(); await assertSucceeds(deleteDoc(meetRef(db('dave')))); await put({ owner: 'erin', admins: [] }); await seedOpen(); await assertSucceeds(deleteDoc(meetRef(db('erin'))));
          await assertSucceeds(fixCard('bob')); const c = await readCard(); same(c.born.toMillis(), c.at.toMillis(), '다시 생긴 카드의 born'); // 모임의 멤버가 다시 만듦
        });
        test('죽은 카드 셋(모임이 없음 · 다른 그룹 · 닫힘): 그룹 멤버 누구나 지움. 그룹 밖 · 나간 사람 · 로그인 안 함은 거부', async () => {
          const dead = [async () => { await seedOpen(); await seed(d => deleteDoc(group(d))); }, ...[{ circle: C2 }, { circle: '' }, { circle: deleteField() }, { circleOpen: '' }, { circleOpen: deleteField() }].map(x => async () => { await seedOpen(); await seed(d => updateDoc(group(d), x)); })];
          for (const die of dead) { await put(); for (const who of ['erin', 'dave', 'alice']) { await die(); for (const no of ['carol', null]) await assertFails(deleteDoc(meetRef(db(no)))); await assertSucceeds(deleteDoc(meetRef(db(who)))); } await die(); await outC('erin'); await assertFails(deleteDoc(meetRef(db('erin')))); }
          await put(); await seed(d => deleteDoc(group(d))); await assertSucceeds(deleteDoc(meetRef(db('erin'), 'no-such'))); // 카드도 모임도 없는 것
        });
      });

      describe('모집: 참여 요청 → 수락', () => {
        test('그룹 멤버면 모임 주인의 친구가 아니어도 요청함. 인원은 모두 합친 수라 한 자리 남을 때까지, 마감 전까지', async () => {
          for (const x of [open3('ask'), open3('ask', 4), open3('ask', 30, nowMs() + 6e4), open3('ask', 0, nowMs() + 6e4)]) { await seedOpen('ask', x); await assertSucceeds(askMeet('erin')); await assertSucceeds(getDoc(rqRef(db('erin')))); }
          await seedOpen('ask', { ...open3('ask', 4), memberUids: ['alice', 'bob', 'dave', 'bob', 'bob'] }); await assertSucceeds(askMeet('erin')); // 겹쳐 적힌 사람은 한 번만 셈
          await seedOpen('ask', { memberUids: ['alice', 'bob', 'dave', ...Array.from({ length: 26 }, (_, i) => `m${i}`)] }); await assertSucceeds(askMeet('erin'));
        });
        test('마감이 지남 · 인원이 참 · 30명 · 모임에서 막힌 사람 · 껍데기 · 없는 그룹 거부', async () => {
          for (const x of [open3('ask', 3), open3('ask', 2), open3('ask', 0, nowMs() - 1000), open3('ask', 0, 1), open3('ask', 10, nowMs() - 1000), { memberUids: ['alice', 'bob', 'dave', ...Array.from({ length: 27 }, (_, i) => `m${i}`)] }, { banned: ['erin'] }, { circle: 'circle-no-such-group-0000' }, { circle: '' }]) { await closed({ ...open3('ask'), ...x }); await assertFails(askMeet('erin')); }
          await seedOpen(); await shellNow(); for (const who of ['erin', 'carol']) await assertFails(askMeet(who));
        });
        test('그룹 내 공개만 한 모임 · 닫힌 모임은 요청을 안 받음 (주인의 친구여도)', async () => {
          await befriend('alice', 'erin'); for (const x of [open3('card'), {}, CLOSE, { joinMode: { friends: 'off' } }]) { await closed(x); await assertFails(askMeet('erin')); }
        });
        test('그룹 밖(주인의 친구여도) · 이미 멤버 · 남의 이름으로 · 이상한 모양 · 로그인 안 함 거부. 요청은 고치지 못함', async () => {
          await seedOpen(); await befriend('alice', 'carol'); for (const who of ['carol', 'bob', 'alice', 'dave']) await assertFails(askMeet(who)); await assertFails(setDoc(rqRef(db('erin'), 'carol'), me2('x'))); await assertFails(setDoc(rqRef(db('erin'), 'zoe'), me2('x'))); await assertFails(setDoc(rqRef(db(null)), me2('x')));
          for (const x of [{ name: '' }, { at: ago(100) }, { by: 'bob' }, { photo: 'http://x.y/z' }]) await assertFails(setDoc(rqRef(db('erin')), { ...me2('erin'), ...x })); await assertSucceeds(askMeet('erin')); await assertFails(askMeet('erin'));
          await assertSucceeds(kick('dave', 'erin')); await assertSucceeds(deleteDoc(rqRef(db('erin')))); await assertFails(askMeet('erin')); // 그룹에서 빠진 뒤에도 지우기는 됨
        });
        test('그룹 나가기와 요청을 한 묶음으로 못 보냄', async () => {
          await seedOpen(); const d = db('erin'); await assertFails(batch(d, b => { leaveC(b, d, 'erin'); b.set(rqRef(d), me2('erin')); })); await assertSucceeds(askMeet('erin'));
        });
        test('수락: 모임의 주인 · 관리자(그룹을 나갔어도), 함께 고치기로도 보기만으로도. 마감이 지났거나 인원이 찬 뒤에 이미 온 요청도', async () => {
          for (const joinRole of ['member', 'viewer']) for (const by of ['alice', 'dave']) for (const viewer of [false, true]) for (const x of [{}, open3('ask', 3, 1)]) { await seedOpen('ask', { joinRole, ...x }); await seedAskMeet('erin'); await assertSucceeds(takeMeet(by, 'erin', { viewer })); const g = await readG(); same([g.memberUids, g.viewers || []], [['alice', 'bob', 'dave', 'erin'], viewer ? ['erin'] : []], '들어옴'); }
          await outC('dave'); await seedOpen(); await seedAskMeet('erin'); await assertSucceeds(takeMeet('dave', 'erin')); await assertSucceeds(getDoc(group(db('erin'))));
        });
        test('수락 거부: 요청 없음 · 요청을 안 지움 · 그룹에서 빠진 사람 · 껍데기 · 요청한 뒤 막힘 · 두 명 한꺼번에 · 30명', async () => {
          await put({ memberUids: ['alice', 'dave', 'bob', 'erin', 'zoe'] }); await seedOpen(); const d = db('dave'); await assertFails(upd('dave', plus('erin'))); await assertFails(takeMeet('dave', 'erin'));
          for (const u of ['erin', 'zoe', 'carol']) await seedAskMeet(u); for (const by of ['alice', 'dave']) { await assertFails(takeMeet(by, 'erin', { keep: true })); await assertFails(takeMeet(by, 'carol')); }
          await assertFails(batch(d, b => { b.update(group(d), { memberUids: arrayUnion('erin', 'zoe') }); b.delete(rqRef(d)); b.delete(rqRef(d, 'zoe')); })); await assertFails(batch(d, b => { b.update(group(d), { ...plus('erin'), viewers: ['zoe'] }); b.delete(rqRef(d)); }));
          await seed(x => updateDoc(group(x), { banned: ['erin'] })); await assertFails(takeMeet('dave', 'erin')); await seed(x => updateDoc(group(x), { banned: [], memberUids: ['alice', 'bob', 'dave', ...Array.from({ length: 27 }, (_, i) => `m${i}`)] })); await assertFails(takeMeet('dave', 'erin'));
          await seed(x => updateDoc(group(x), { memberUids: START.memberUids })); await assertSucceeds(kick('dave', 'erin')); for (const by of ['alice', 'dave']) await assertFails(takeMeet(by, 'erin')); await assertSucceeds(takeMeet('dave', 'zoe'));
          await put(); await seedOpen(); await seedAskMeet('erin'); await shellNow(); for (const by of ['alice', 'dave']) await assertFails(takeMeet(by, 'erin'));
        });
        test('그룹에서 내보내기와 그 사람의 수락을 한 묶음으로 못 보냄', async () => {
          await seedOpen(); await seedAskMeet('erin'); const d = db('alice'); await assertFails(batch(d, b => { leaveC(b, d, 'erin'); b.update(group(d), plus('erin')); b.delete(rqRef(d)); })); await assertSucceeds(takeMeet('alice', 'erin'));
        });
        test('모집을 끈 뒤(그룹 내 공개로 · 닫기 · 빼기)의 수락 거부, 거두기와 거절(지우기)은 됨', async () => {
          for (const off of [() => scope('dave', open3('card')), () => shut('dave'), () => unlink('dave')]) { await seedOpen(); await seedAskMeet('erin'); await assertSucceeds(off()); for (const by of ['alice', 'dave']) { await assertFails(takeMeet(by, 'erin')); await assertFails(takeMeet(by, 'erin', { keep: true })); } await assertSucceeds(deleteDoc(rqRef(db('erin')))); await seedAskMeet('erin'); await assertSucceeds(deleteDoc(rqRef(db('dave')))); }
        });
        test('요청한 사람이 스스로 · 보통 멤버 · 모임 밖 운영진의 수락 거부 (요청을 같이 지워도, 모임 문서만 고쳐도)', async () => {
          await put({ admins: ['dave', 'zoe'], memberUids: ['alice', 'dave', 'bob', 'erin', 'zoe'] }); await seedOpen(); await seedAskMeet('erin'); await seedAskMeet('zoe');
          for (const who of ['erin', 'bob', 'zoe', 'carol']) for (const viewer of [false, true]) { await assertFails(upd(who, plus('erin', viewer))); await assertFails(takeMeet(who, 'erin', { viewer })); } await assertFails(takeMeet('zoe', 'zoe'));
          await assertSucceeds(deleteDoc(rqRef(db('erin')))); await assertFails(upd('erin', plus('erin')));
        });
        test('수락에 범위 칸이나 다른 칸을 섞으면 거부', async () => {
          await seedOpen(); await seedAskMeet('erin'); const d = db('dave'); for (const x of [{ circleMax: 10 }, { circleMax: 0, circleOpen: 'card' }, CLOSE, OFF, FIVE, { 이름: 'x' }, { 'activity.plan': serverTimestamp() }, { inviteCode: CODE2 }, { joinRole: 'viewer' }, { admins: ['dave', 'erin'] }, { circleNo: 2 }]) await assertFails(batch(d, b => { b.update(group(d), { ...plus('erin'), ...x }); b.delete(rqRef(d)); }));
        });
        test('요청 목록과 수는 모임의 주인 · 관리자만. 본인은 자기 것만', async () => {
          await runErin({ memberUids: ['alice', 'dave', 'bob', 'erin', 'zoe'] }); await seedOpen(); await assertSucceeds(askMeet('erin')); await seedAskMeet('zoe'); const all = who => collection(db(who), 'groups', G, 'requests');
          for (const who of ['alice', 'dave']) { same((await assertSucceeds(getDocs(all(who)))).size, 2, '목록'); await assertSucceeds(getCountFromServer(all(who))); } for (const who of ['bob', 'erin', 'carol']) await assertFails(getDocs(all(who))); await assertFails(getDoc(rqRef(db('erin'), 'zoe'))); await assertFails(deleteDoc(rqRef(db('erin'), 'zoe'))); await assertFails(deleteDoc(rqRef(db('bob'))));
        });
        test('모집 중에도 초대 코드로는 그룹 멤버만 들어오고, 비밀번호 길은 닫혀 있음', async () => {
          await seedOpen('ask', { passHash: HASH2, passV: 2 }); await assertFails(goCode('carol')); for (const u of ['erin', 'carol']) await befriend('alice', u); await assertSucceeds(tryPass('erin')); await assertFails(goOnly('erin')); await assertSucceeds(goCode('erin'));
        });
        test('승인제는 그대로: 그룹에 든 모임은 주인의 친구이면서 그룹 멤버만, 그룹 없는 모임은 요청을 안 지워도 수락됨', async () => {
          await closed(askMode()); await assertFails(askMeet('erin')); await befriend('alice', 'erin'); await befriend('alice', 'carol'); await assertSucceeds(askMeet('erin')); await assertFails(askMeet('carol')); await assertFails(takeMeet('dave', 'erin', { keep: true })); await assertSucceeds(takeMeet('dave', 'erin'));
          await seed(d => setDoc(group(d), { ...START, ...askMode() })); await assertSucceeds(askMeet('carol')); await assertSucceeds(takeMeet('dave', 'carol', { keep: true }));
        });
      });

      describe('빼기 · 다시 넣기 · 지우기', () => {
        test('열린 모임 빼기: 모임의 주인 · 관리자(그룹을 나갔어도) · 그룹장 · 모임 밖 부그룹장이 [다섯 칸 + 카드 지우기]로. 멤버와 번호는 그대로', async () => {
          const done = async p => { await assertSucceeds(p); const g = await readG(); same([g.circle, g.circleName, g.circleNo, g.circleOpen, g.circleMax, g.circleUntil, g.memberUids], ['', '', 1, '', 0, 0, START.memberUids], '뺀 뒤'); same(await readCard(), null, '카드'); };
          for (const open of ['card', 'ask']) { const x = open === 'ask' ? open3('ask', 9, nowMs() + 864e5) : {}; await runErin(); for (const who of ['alice', 'dave', 'erin']) { await seedOpen(open, x); await done(unlink(who)); } await outC('dave'); await seedOpen(open, x); await done(unlink('dave')); await put({ owner: 'erin', admins: [] }); await seedOpen(open, x); await done(unlink('erin')); }
          await put(); await seedOpen(); await shellNow(); await done(unlink('dave')); await put(); await seedOpen(); await seed(d => deleteDoc(meetRef(d))); await done(upd('alice', FIVE)); // 카드가 이미 없으면 지우기를 안 넣어도 됨
        });
        test('카드를 남긴 빼기 · 다섯 칸 가운데 하나가 남은 빼기 · 다른 칸을 섞은 빼기 거부 (모임 관리자도 모임 밖 부그룹장도)', async () => {
          await runErin(); const x0 = open3('ask', 9, nowMs() + 864e5);
          for (const who of ['alice', 'dave', 'erin']) {
            await seedOpen('ask', x0); await assertFails(unlink(who, FIVE, true));
            for (const k of Object.keys(FIVE)) { const x = { ...FIVE }; delete x[k]; await assertFails(unlink(who, x)); await seed(d => deleteDoc(meetRef(d))); await assertFails(upd(who, x)); await seedCard5(); }
            await seed(d => deleteDoc(meetRef(d))); for (const x of [...MIX5, { joinMode: { friends: 'off' } }, passMode(), { passHash: HASH2 }, { circleOpen: 'card' }, { circleOpen: deleteField() }, { circleMax: 1 }, { circleUntil: 1 }, { circleName: 'x' }, { circle: C2 }, { circle: deleteField() }]) await assertFails(upd(who, { ...FIVE, ...x }));
          }
          same((await readG()).circle, C, '그대로');
        });
        test('모임의 보통 멤버 · 모임 밖 보통 그룹 멤버 · 그룹 밖 · 껍데기의 예전 운영진은 열린 모임을 못 뺌', async () => {
          await seedOpen(); for (const who of ['bob', 'erin', 'carol', null]) await assertFails(unlink(who)); await runErin(); await shellNow(); await assertFails(unlink('erin')); await seed(d => deleteDoc(meetRef(d))); for (const who of ['bob', 'erin', 'carol']) await assertFails(upd(who, FIVE));
        });
        test('닫힌 모임의 빼기에 범위 칸을 새로 만들면 거부, 이미 0 이 남은 모임은 바뀐 칸이 둘뿐이라 다섯 칸도 됨', async () => {
          await runErin(); for (const who of ['alice', 'erin']) { await closed(); await assertFails(upd(who, FIVE)); await closed(CLOSE); await assertSucceeds(upd(who, FIVE)); }
        });
        test('뺀 바로 뒤: 카드 쓰기 · 참여 요청 · 온 요청의 수락 거부', async () => {
          await seedOpen(); const g = await readG(); await seedAskMeet('erin'); await assertSucceeds(unlink('dave')); await assertFails(setDoc(meetRef(db('bob')), rec(g, { born: serverTimestamp() }))); await assertFails(takeMeet('dave', 'erin')); await assertSucceeds(deleteDoc(rqRef(db('erin')))); await assertFails(askMeet('erin'));
        });
        test('열었다 닫고(또는 연 채로) 빼고 다시 넣으면 닫혀 있음. 그다음 다시 켤 수 있음', async () => {
          for (const via of ['shut', 'open']) {
            await closed(); await assertSucceeds(scope('alice', open3('ask', 9))); if (via === 'shut') { await assertSucceeds(shut('alice')); await assertSucceeds(upd('alice', OFF)); } else await assertSucceeds(unlink('alice'));
            await assertSucceeds(upd('alice', { circle: C, circleNo: 2, circleName: NAME, circleAsk: '' })); const g = await readG(); same([g.circle, g.circleNo, ...(await three())], [C, 2, '', 0, 0], '닫힘'); same(await readCard(), null, '카드'); await assertFails(askMeet('erin')); await assertSucceeds(scope('dave', open3('ask'))); await assertSucceeds(askMeet('erin'));
          }
        });
        test('모임 지우기와 카드 지우기를 한 묶음으로 (그룹을 나간 주인도). 모임만 먼저 지우면 나간 주인은 카드를 못 지움', async () => {
          const both = who => { const d = db(who); return batch(d, b => { b.delete(group(d)); b.delete(meetRef(d)); }); };
          await seedOpen(); await assertFails(both('dave')); await assertSucceeds(both('alice')); same(await readCard(), null, '카드'); await outC('alice'); await seedOpen(); await assertSucceeds(both('alice')); await closed(); await assertSucceeds(both('alice')); // 닫혀 있어 카드가 없어도
          await seedOpen(); await assertSucceeds(deleteDoc(group(db('alice')))); await assertFails(deleteDoc(meetRef(db('alice')))); await assertSucceeds(deleteDoc(meetRef(db('erin'))));
        });
        test('그룹 지우기: 그룹장이 들지 않은 모임까지 카드 10개를 한 묶음으로 지우고 껍데기로. 부그룹장은 남의 모임이 섞이면 거부', async () => {
          await seedOpen(); const c = await readCard(), ids = Array.from({ length: 10 }, (_, i) => `gx${i}`); await seed(async d => { for (const id of ids) { await setDoc(group(d, id), newMeet('erin', { ...INC, ...open3('ask') })); await setDoc(meetRef(d, id), c); } await deleteDoc(meetRef(d)); });
          const wipe = who => { const d = db(who); return batch(d, b => { for (const id of ids) b.delete(meetRef(d, id)); }); }; await assertFails(wipe('dave')); same((await assertSucceeds(getDocs(collection(db('alice'), 'circles', C, 'meets')))).size, 10, '목록'); await assertSucceeds(wipe('alice')); await assertSucceeds(setDoc(cir(db('alice')), { gone: true, memberUids: [], at: (await read()).at }));
        });
      });

      test('꽉 찬 모임(30명) + 꽉 찬 그룹(50명)에서도 식 한도 안: 켜기 · 바꾸기 · 닫기 · 닫으며 비밀번호 · 카드 고치기 · 빼기 둘 · 요청 · 30번째 수락', async () => {
        const uids = ['alice', 'bob', 'dave', ...Array.from({ length: 27 }, (_, i) => `m${i}`)], BIG = '가'.repeat(40), PIC = `data:image/webp;base64,${'A'.repeat(5977)}`, rest = Array.from({ length: 18 }, (_, i) => `c${i}`), until = nowMs() + 864e5;
        const teams = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`t${i}`, { name: `팀${i}`, members: Array.from({ length: 5 }, (_, j) => `M${i * 5 + j}`), o: i }]));
        await put({ name: BIG, memo: '나'.repeat(500), memberUids: [...uids, 'erin', 'zoe', ...rest], admins: ['dave', 'erin', ...rest.slice(0, 8)], banned: Array.from({ length: 49 }, (_, i) => `banned-user-${i}`) });
        const full = (extra = {}) => closed({ 이름: '세'.repeat(100), 멤버: 'Alice', 메모: '나'.repeat(5000), memberUids: uids, people: Object.fromEntries(uids.map(u => [u, { name: u.toUpperCase(), photo: PIC }])), pn: Object.fromEntries(uids.map(u => [u, u.toUpperCase()])), bar: ['money'], next: { date: '2027-02-01', time: '10:00', title: 'x' }, 외화: 'USD', 환율: 1300, 환율자동: true, 환율시각: 1796860952000, teams, 정산방식: '팀',
          activity: Object.fromEntries(['notice', 'poll', 'rsvp', 'plan', 'book', 'feed', 'money', 'prep', 'share', 'dues'].map(k => [k, ago(864e5)])), viewers: uids.slice(10, 20), perms: { plan: 'admin', book: 'all', money: 'all', prep: 'admin', feed: 'all', share: 'all', poll: 'all', info: 'all', invite: 'admin' }, joinRole: 'viewer', banned: Array.from({ length: 50 }, (_, i) => `x${i}`), inviteExp: until, photoCount: 120, photoLast: 'p1', circleName: BIG, ...extra });
        await full(passMode()); await seedFc(); await assertSucceeds(scope('dave', open3('ask', 30, until), { extra: FOFF, friendCard: true })); await assertSucceeds(scope('dave', open3('ask', 29, until + 1))); await assertSucceeds(scope('alice', open3('card'))); await assertSucceeds(scope('alice', open3('ask', 30, until)));
        await seed(d => updateDoc(group(d), { 이름: '새'.repeat(100) })); await assertSucceeds(fixCard('m9')); await assertSucceeds(shut('dave', passMode())); await full(); await assertSucceeds(scope('alice', open3('ask', 30, until))); await assertSucceeds(shut('dave'));
        for (const who of ['dave', 'erin']) { await full(open3('ask', 30, until)); await seedCard5(); await assertSucceeds(unlink(who)); }
        for (const by of ['dave', 'alice']) { await full({ ...open3('ask', 30, until), memberUids: uids.slice(0, 29) }); await seedCard5(); await assertSucceeds(askMeet('zoe')); await assertSucceeds(takeMeet(by, 'zoe', { viewer: true })); await assertFails(askMeet('erin')); }
      });
    });
  });

  /* 4단계 ‘모아 보기’: 그룹 화면이 내가 든 모임마다 한 번씩 묻는 두 질의(index.html 의 mixPlanQuery · mixFeedQuery 와 같은 모양). 규칙은 그대로이고 rows 의 읽기(isMember)가 통째로 받거나 거절함.
   * alice = 그룹장 · 모임 주인, dave · bob = 둘 다 멤버, erin = 그룹 멤버지만 모임 밖, carol = 둘 다 밖 */
  describe('모아 보기의 질의', () => {
    const DAY = '2027-01-14', at = n => `2027-01-0${n}T09:00:00+09:00`;
    const rowsIn = d => collection(d, 'groups', G, 'rows');
    const planQ = (d, cur, n = 20) => query(rowsIn(d), where('날짜', '>=', DAY), orderBy('날짜'), ...(cur ? [startAfter(cur)] : []), limit(n));
    const feedQ = (d, cur) => query(rowsIn(d), where('tab', '==', '피드'), orderBy('작성시각', 'desc'), ...(cur ? [startAfter(cur)] : []), limit(5));
    const ids = s => s.docs.map(x => x.id).join(',');
    const eq = (a, b, what) => { if (a !== b) throw new Error(`${what}: ${a}`); };
    const both = async (who, okay) => { for (const q of [planQ, feedQ]) await (okay ? assertSucceeds : assertFails)(getDocs(q(db(who)))); };
    beforeEach(() => seed(async d => {
      await updateDoc(group(d), { circle: C, circleNo: 1, circleName: '등산 모임' });
      const b = writeBatch(d);
      b.set(row(d, 'q-old'), { tab: '일정', 제목: '어제', 날짜: '2027-01-13' });
      b.set(row(d, 'q-cost'), { tab: '비용', 항목: '점심', 날짜: DAY });
      b.set(row(d, 'q-plan'), { tab: '일정', 제목: '산행', 날짜: '2027-01-15', 시간: '09:00' });
      b.set(row(d, 'q-tour'), { tab: '투어', 투어명: '호핑', 날짜: '2027-01-16' });
      b.set(row(d, 'q-none'), { tab: '일정', 제목: '날짜 미정', 날짜: '' });
      for (let i = 1; i <= 6; i++) b.set(row(d, `q-post${i}`), { tab: '피드', uid: 'bob', 작성자: 'Bob', 본문: `${i}`, 토픽: '', 좋아요: [], 작성시각: at(i) });
      b.set(row(d, 'q-cmt'), { tab: '댓글', uid: 'bob', 글id: 'q-post6', 내용: '1', 작성시각: at(7) });
      await b.commit();
    }));

    test('그 모임의 멤버는 두 질의를 읽음: 일정은 오늘부터 날짜순, 글은 새것부터 다섯이고 댓글이 안 섞임', async () => {
      for (const who of ['alice', 'dave', 'bob']) {
        eq(ids(await assertSucceeds(getDocs(planQ(db(who))))), 'q-cost,q-plan,q-tour', `${who} 일정`);
        eq(ids(await assertSucceeds(getDocs(feedQ(db(who))))), 'q-post6,q-post5,q-post4,q-post3,q-post2', `${who} 글`);
      }
    });
    test('이어 읽기: 앞쪽과 겹치지 않고 같은 날짜가 쪽 사이에 걸려도 빠지지 않음', async () => {
      await seed(d => setDoc(row(d, 'q-cost2'), { tab: '비용', 항목: '저녁', 날짜: DAY })); // q-cost 와 같은 날
      const d = db('bob'), f1 = await assertSucceeds(getDocs(feedQ(d)));
      eq(ids(await assertSucceeds(getDocs(feedQ(d, f1.docs[4])))), 'q-post1', '글 둘째 쪽');
      let cur = null; const got = [];
      for (let i = 0; i < 4; i++) { const s = await assertSucceeds(getDocs(planQ(d, cur, 1))); got.push(ids(s)); cur = s.docs[0]; }
      eq(got.join('|'), 'q-cost|q-cost2|q-plan|q-tour', '일정 한 줄씩'); eq((await assertSucceeds(getDocs(planQ(d, cur, 1)))).size, 0, '끝');
    });
    test('그룹만 같은 사람 · 둘 다 밖 · 로그인 안 함은 거절', async () => { for (const who of ['erin', 'carol', null]) await both(who, false); });
    test('그룹장 · 부그룹장이어도 그 모임 밖이면 거절', async () => {
      await put({ owner: 'erin', admins: ['alice'] }); await both('erin', false);
      await put({ admins: ['dave', 'erin'] }); await both('erin', false);
    });
    test('보기 전용 멤버는 읽음', async () => { await seed(d => updateDoc(group(d), { viewers: ['bob'] })); await both('bob', true); });
    test('모임에서 나간 사람은 그때부터 거절 (그룹에는 남아 있음)', async () => {
      await both('bob', true);
      const d = db('bob'); await assertSucceeds(updateDoc(group(d), { memberUids: arrayRemove('bob') }));
      await both('bob', false); await both('dave', true);
    });
    test('규칙은 그룹을 보지 않음: 그룹에서 뺀 모임의 멤버도, 그룹만 나간 모임의 멤버도 읽음 (화면이 거름)', async () => {
      await seed(d => updateDoc(group(d), { circle: '', circleName: '' })); await both('bob', true);
      await seed(d => updateDoc(group(d), { circle: C, circleNo: 2, circleName: '등산 모임' })); await put({ memberUids: ['alice', 'dave', 'erin'] }); await both('bob', true);
    });
    test('모임을 가로질러 한 번에 묻는 질의는 멤버에게도 거절 (rows · photos)', async () => {
      for (const who of ['bob', 'alice']) {
        await assertFails(getDocs(query(collectionGroup(db(who), 'rows'), where('tab', '==', '피드'))));
        await assertFails(getDocs(query(collectionGroup(db(who), 'rows'), where('tab', '==', '피드'), orderBy('작성시각', 'desc'), limit(5))));
        await assertFails(getDocs(collectionGroup(db(who), 'photos')));
      }
    });
    test('글의 사진도 그 모임의 멤버만', async () => {
      for (const who of ['bob', 'dave']) await assertSucceeds(getDoc(photo(db(who), 'phB')));
      for (const who of ['erin', 'carol', null]) await assertFails(getDoc(photo(db(who), 'phB')));
    });
  });

  /* 6단계 ‘글의 폭’: 피드 글을 그룹 전체로(폭 = 그룹 id, 폭번 = 모임의 circleNo). 그룹 멤버에게 열리는 것은 그 글 하나와 그 글의 사진뿐.
   * alice = 그룹장 · 모임 주인, bob = 둘 다 멤버(글쓴이), erin = 그룹 멤버 · 모임 밖, dave = 부그룹장 · 모임 밖, frank = 모임 멤버 · 그룹 밖, carol = 둘 다 밖. zoe 는 넣을 때마다(모임 관리자 · 그룹 멤버) */
  describe('6단계: 글의 폭', () => {
    const NAME = '등산 모임', W = { 폭: C, 폭번: 1 }, OFF = { circle: '', circleName: '' }, DOWN = { 폭: '' }, PEOPLE = ['alice', 'bob', 'frank', 'zoe'];
    const THUMB = `data:image/webp;base64,${'A/+9'.repeat(280)}`;
    const info = (...ids) => JSON.stringify(ids.map(id => ({ id, w: 1200, h: 900, t: THUMB, b: 299999 }))); // 앱(runUpload)이 적는 모양 그대로
    const meet = (extra = {}) => ({ 이름: '세부', kind: 'trip', modules: MODS, owner: 'alice', admins: [], memberUids: ['alice', 'bob', 'frank'], inviteCode: CODE,
      people: Object.fromEntries(PEOPLE.map(u => [u, { name: u, photo: '' }])), pn: Object.fromEntries(PEOPLE.map(u => [u, u])), photoCount: 4, circle: C, circleNo: 1, circleName: NAME, ...extra });
    const setMeet = (extra, id = G) => seed(d => setDoc(group(d, id), meet(extra)));
    const tune = x => seed(d => updateDoc(group(d), x));
    const withZoe = async () => { await tune({ admins: ['zoe'], memberUids: ['alice', 'bob', 'frank', 'zoe'] }); await put({ memberUids: ['alice', 'dave', 'bob', 'erin', 'zoe'] }); };
    const outC = who => put({ memberUids: ['alice', 'dave', 'bob', 'erin'].filter(u => u !== who), ...(who === 'dave' ? { admins: [] } : {}) });
    const shellNow = () => seed(d => setDoc(cir(d), { gone: true, memberUids: [], at: ago(min) }));
    const post = (who, extra = {}) => ({ tab: '피드', uid: who, 작성자: who, 본문: 'x', 토픽: '', 좋아요: [], 작성시각: '2027-01-02T09:00:00+09:00', 사진정보: '', ...extra });
    const rowAt = (d, id, gid = G) => doc(d, 'groups', gid, 'rows', id);
    const mk = (who, extra = {}, id = 'n1') => setDoc(rowAt(db(who), id), st(who, post(who, extra)));
    const up = (who, id, x) => updateDoc(rowAt(db(who), id), x);
    const signAt = (d, id = 'w1', gid = G, cid = C) => doc(d, 'circles', cid, 'posts', `${gid}_${id}`);
    const signDoc = (who, id = 'w1', extra = {}) => ({ gid: G, post: id, uid: who, at: serverTimestamp(), ...extra });
    const sign = (who, id = 'w1', extra = {}, ref = null) => setDoc(ref ? ref(db(who)) : signAt(db(who), id), signDoc(who, id, extra));
    const seedSign = (id = 'w1', who = 'bob', gid = G) => seed(d => setDoc(signAt(d, id, gid), { gid, post: id, uid: who, at: ago(min) }));
    const unsign = (who, id = 'w1', gid = G) => deleteDoc(signAt(db(who), id, gid));
    const has = async ref => { let x = null; await seed(async d => { x = (await getDoc(ref(d))).data() || null; }); return x; };
    const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}`); };
    // 화면이 보낼 한 묶음 [글 + 표지 + 모임의 새 소식 + 내 본 시각]
    const sendWide = (who, id, { more = {}, mark = {} } = {}) => { const d = db(who); return batch(d, b => {
      b.set(rowAt(d, id), st(who, post(who, { ...W, ...more }))); if (mark) b.set(signAt(d, id), signDoc(who, id, mark));
      b.update(group(d), { 'activity.feed': serverTimestamp() }); b.set(uref(d, who), { seen: { [G]: { feed: serverTimestamp() } } }, { merge: true }); }); };
    const down = (who, id = 'w1', extra = {}) => up(who, id, { ...DOWN, ...extra });
    const sees = async (who, ok, what = ['w1', 'photo-ab']) => { for (const id of what) await (ok ? assertSucceeds : assertFails)(getDoc(id.startsWith('photo') || id.startsWith('att') ? photo(db(who), id) : row(db(who), id))); };
    const w1 = (extra = {}) => post('bob', { ...W, 좋아요: ['alice'], 사진정보: info('photo-ab', 'photo-abc', 'photo-al', 'photo-att'), ...extra });
    const pic = (uid, postId, extra = {}) => ({ post: postId, uid, mime: 'image/jpeg', w: 1, h: 1, at: 'x', data: bytes(10), ...extra });
    const resetW1 = extra => seed(d => setDoc(row(d, 'w1'), w1(extra)));
    // JS SDK 는 1.0 을 정수로 보냄 → 실수는 에뮬레이터의 REST 로
    const restSet = async (who, path, data, stamps) => {
      const { host, port } = env.emulators.firestore, b64 = x => Buffer.from(JSON.stringify(x)).toString('base64url'), now0 = Math.floor(nowMs() / 1000);
      const enc = v => (typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? { integerValue: `${v}` } : Array.isArray(v) ? { arrayValue: { values: v.map(enc) } } : { doubleValue: v.dbl });
      const root = 'projects/demo-uritrip/databases/(default)/documents';
      const r = await fetch(`http://${host}:${port}/v1/${root}:commit`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: who, user_id: who, iss: 'https://securetoken.google.com/demo-uritrip', aud: 'demo-uritrip', iat: now0, exp: now0 + 3600, firebase: { sign_in_provider: 'custom', identities: {} } })}.` },
        body: JSON.stringify({ writes: [{ update: { name: `${root}/${path}`, fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, enc(v)])) }, updateTransforms: stamps.map(k => ({ fieldPath: `\`${k}\``, setToServerValue: 'REQUEST_TIME' })) }] }) });
      return r.status;
    };
    beforeEach(async () => {
      await setMeet();
      await seed(async d => {
        const b = writeBatch(d);
        b.set(row(d, 'w1'), w1());
        b.set(row(d, 'm1'), post('bob', { 사진정보: info('photo-m') }));
        b.set(row(d, 'c1'), { tab: '댓글', uid: 'bob', 글id: 'w1', 내용: '1', ...W });
        b.set(row(d, 'p1'), { tab: '일정', 제목: '산행', uid: 'bob', ...W, 사진정보: info('photo-p') });
        b.set(row(d, 'y1'), { tab: '비용', 항목: '점심', uid: 'bob', ...W });
        b.set(row(d, 't1'), { tab: '준비', 할일: '여권', uid: 'bob', ...W });
        for (const id of ['photo-ab', 'photo-abc', 'photo-no']) b.set(photo(d, id), pic('bob', 'w1'));
        b.set(photo(d, 'photo-al'), pic('alice', 'w1')); b.set(photo(d, 'photo-m'), pic('bob', 'm1')); b.set(photo(d, 'photo-p'), pic('bob', 'p1'));
        b.set(photo(d, 'att1'), pic('bob', 'p1', { 행id: 'p1', 탭: '일정', 종류: 'image', 이름: 'a.jpg' }));
        b.set(photo(d, 'photo-att'), pic('bob', 'w1', { 행id: 'w1', 탭: '일정', 종류: 'pdf', 이름: '여권.pdf' })); // 글 id 를 행id 로 적은 지어낸 첨부
        await b.commit();
      });
      await seedSign();
    });
    // 글이 닫히는 여섯 가지 (번호나 그룹 하나만 다른 상태까지)
    const SHUT = {
      '내림': () => seed(d => updateDoc(row(d, 'w1'), DOWN)),
      '모임을 뺌': () => tune(OFF),
      '껍데기 (모임의 circle 은 남음)': () => shellNow(),
      '다른 그룹에 넣음': async () => { await tune({ circle: C2, circleNo: 2 }); await seed(d => setDoc(cir(d, C2), base())); },
      '다른 그룹인데 번호가 같음': async () => { await tune({ circle: C2 }); await seed(d => setDoc(cir(d, C2), base())); },
      '같은 그룹에 다시 넣음 (번호 2)': () => tune({ circleNo: 2 }),
      '빼고 같은 그룹에 넣는 중': () => tune({ ...OFF, circleAsk: C, circleName: NAME }),
    };

    describe('읽기', () => {
      test('그룹 전체 글 하나: 모임 밖의 그룹 멤버 · 부그룹장 · 그룹장이 읽음. 그룹 밖 · 로그인 안 함은 거절', async () => {
        for (const who of ['erin', 'dave']) await sees(who, true); for (const who of ['carol', null]) await sees(who, false);
        await put({ owner: 'erin', admins: [] }); await sees('erin', true);
        for (const who of ['alice', 'bob', 'frank']) await sees(who, true); // 모임의 멤버는 그룹 밖이어도
        if ((await getDoc(row(db('erin'), 'w1'))).data().본문 !== 'x') throw new Error('본문');
      });
      test('나머지는 그대로 닫힘: 모임만 글 · 댓글 · 폭이 붙은 일정 · 비용 · 준비 · 모임 문서 · 참여 요청 · joins (모임 밖 그룹장 · 부그룹장도)', async () => {
        await put({ owner: 'erin', admins: ['dave'], memberUids: ['alice', 'dave', 'bob', 'erin', 'zoe'] });
        await seed(async d => { await setDoc(doc(d, 'groups', G, 'requests', 'yan'), { name: 'Y', at: ago(min) }); await setDoc(join(d, 'bob'), { code: CODE, at: 'x' }); });
        for (const who of ['erin', 'dave', 'zoe']) {
          await sees(who, true); await sees(who, false, ['m1', 'c1', 'p1', 'y1', 't1', 'photo-m', 'photo-p', 'att1']);
          const d = db(who); await assertFails(getDoc(group(d))); for (const p of ['requests', 'joins']) await assertFails(getDocs(collection(d, 'groups', G, p))); await assertFails(getDoc(join(d, 'bob')));
        }
      });
      test('모두 열린 사진뿐인 글이어도 사진을 질의로 찾는 것은 거절, 하나씩은 됨', async () => {
        await seed(async d => { await setDoc(row(d, 'only'), post('bob', { ...W, 사진정보: info('photo-only') })); await setDoc(photo(d, 'photo-only'), pic('bob', 'only')); });
        for (const who of ['erin', 'dave']) { const d = db(who), one = [where('post', '==', 'only')]; await assertSucceeds(getDoc(photo(d, 'photo-only')));
          // list 규칙은 질의가 == 로 정한 칸만 봄 → 올린 사람까지 정한 질의도
          for (const w of [one, [...one, where('uid', '==', 'bob')]]) { const q = query(collection(d, 'groups', G, 'photos'), ...w); await assertFails(getDocs(q)); await assertFails(getCountFromServer(q)); } }
        await assertSucceeds(getDocs(query(collection(db('frank'), 'groups', G, 'photos'), where('post', '==', 'only'))));
      });
      test('목록과 질의는 모임의 멤버만: 전체 · 피드만 · 폭으로 · id 로 · 사진 · 개수 · 모임을 가로지르는 질의', async () => {
        const all = (d, c) => collection(d, 'groups', G, c);
        for (const who of ['erin', 'dave', 'carol']) {
          const d = db(who);
          for (const q of [all(d, 'rows'), query(all(d, 'rows'), where('tab', '==', '피드')), query(all(d, 'rows'), where('tab', '==', '피드'), where('폭', '==', C)), query(all(d, 'rows'), where('tab', '==', '피드'), where('폭', '==', C), where('폭번', '==', 1)), query(all(d, 'rows'), where('폭', '==', C), limit(1)),
            all(d, 'photos'), query(all(d, 'photos'), where('post', '==', 'w1')), query(all(d, 'photos'), where('uid', '==', 'bob'))]) await assertFails(getDocs(q));
          await assertFails(getCountFromServer(query(all(d, 'rows'), where('폭', '==', C)))); for (const c of ['rows', 'photos', 'posts']) await assertFails(getDocs(collectionGroup(d, c)));
        }
        await assertFails(getDocs(query(collectionGroup(db('bob'), 'rows'), where('폭', '==', C))));
        for (const who of ['alice', 'bob', 'frank']) { await assertSucceeds(getDocs(query(all(db(who), 'rows'), where('폭', '==', C)))); await assertSucceeds(getDocs(all(db(who), 'photos'))); }
      });
      test('없는 글: 모임의 멤버에게는 없음, 모임 밖 그룹 멤버에게는 거절 (지운 글과 닫힌 글을 가를 수 없음). 모임이 없어진 글도 거절', async () => {
        if ((await assertSucceeds(getDoc(row(db('bob'), 'none')))).exists()) throw new Error('있음');
        await sees('erin', false, ['none', 'photo-none']); await seed(d => deleteDoc(group(d))); await sees('erin', false);
      });
      for (const [name, shut] of Object.entries(SHUT)) test(`바로 닫힘: ${name} → 그룹 멤버는 글도 사진도 거절, 모임의 멤버는 그대로 읽음`, async () => {
        await sees('erin', true); await shut(); for (const who of ['erin', 'dave']) await sees(who, false); for (const who of ['alice', 'bob']) await sees(who, true);
      });
      test('바로 닫힘: 나간 · 내보내진 사람만 거절. 글쓴이가 그룹이나 모임에서 빠져도 글은 열려 있음', async () => {
        await assertSucceeds(leave('erin')); await sees('erin', false); await sees('dave', true); await put(); await assertSucceeds(kick('alice', 'erin', { ban: true })); await sees('erin', false);
        await outC('bob'); await sees('erin', true); await tune({ memberUids: ['alice', 'frank'] }); await sees('erin', true); await sees('bob', false);
        await put(); await sees('bob', true); // 모임을 나갔어도 그룹 멤버면 열린 글은 읽음
      });
      test('번호의 저장 형식(1.0)이 달라도 열림', async () => {
        await tune({ circleNo: increment(-0) }); await sees('erin', true); await seed(d => updateDoc(row(d, 'w1'), { 폭번: increment(-0) })); await sees('erin', true); await tune({ circleNo: 1 }); await sees('erin', true);
        await assertSucceeds(mk('bob', W)); await tune({ circleNo: increment(-0) }); await assertSucceeds(mk('bob', W, 'n2')); await sees('erin', true, ['n1', 'n2']);
      });
      test('폭이나 폭번이 이상한 글은 안 열림', async () => {
        for (const x of [{ 폭: 5 }, { 폭: [C] }, { 폭: { a: C } }, { 폭: null }, { 폭: true }, { 폭: `${C}/x/y` }, { 폭번: '1' }, { 폭번: 0 }, { 폭번: 2 }, { 폭번: null }, { 폭번: true }, { tab: '댓글' }]) { await resetW1(x); await sees('erin', false); }
        for (const k of ['폭', '폭번', 'tab']) { const x = w1(); delete x[k]; await seed(d => setDoc(row(d, 'w1'), x)); await sees('erin', false); }
        await seed(d => updateDoc(group(d), { circleNo: deleteField() })); for (const x of [{}, { 폭번: 0 }]) { await resetW1(x); await sees('erin', '폭번' in x); } // 번호 칸이 없는 모임(콘솔)은 0
        await setMeet({ circle: '', circleName: '' }); await resetW1({ 폭: '' }); await sees('erin', false);
      });
    });

    describe('만들기', () => {
      test('[글 + 표지 + 새 소식 + 본 시각] 한 묶음 → 그룹 멤버가 바로 읽음. 글만 보내도 됨', async () => {
        await assertSucceeds(sendWide('bob', 'n1')); await sees('erin', true, ['n1']); const x = await has(d => signAt(d, 'n1')); same([Object.keys(x).sort(), x.gid, x.post, x.uid], [['at', 'gid', 'post', 'uid'], G, 'n1', 'bob'], '표지');
        await assertSucceeds(sendWide('bob', 'n2', { mark: null })); await assertSucceeds(sendWide('alice', 'n3')); await sees('erin', true, ['n2', 'n3']);
        await assertFails(sendWide('bob', 'n1')); // 이미 된 묶음을 또 보내면 표지 덮어쓰기라 통째로 거절
      });
      test('폭번: 지난 · 앞선 번호 · 없음 · 글자 · 소수 · 실수 1.0 · 비움 거절', async () => {
        for (const v of [0, 2, -1, '1', 1.5, null, '', true, [1]]) await assertFails(mk('bob', { 폭: C, 폭번: v })); await assertFails(mk('bob', { 폭: C }));
        const raw = n => { const { 좋아요: _, ...x } = post('bob', { ...W, 폭번: n, 수정자: 'bob' }); return restSet('bob', `groups/${G}/rows/r${typeof n}`, x, ['수정시각']); };
        same([await raw({ dbl: 1 }), await raw(1)], [403, 200], 'REST: 실수 1.0 은 거절, 정수 1 은 됨');
        await tune({ circleNo: 2 }); await assertFails(mk('bob', W)); await assertSucceeds(mk('bob', { 폭: C, 폭번: 2 }));
      });
      test('폭: 다른 그룹(내가 멤버여도) · 이상한 값 · 비운 폭에 폭번 거절', async () => {
        await seed(d => setDoc(cir(d, C2), base())); for (const v of [C2, 5, null, [C], { a: 1 }, true, ' ', `${C}/x/y`]) await assertFails(mk('bob', { 폭: v, 폭번: 1 }));
        for (const x of [{ 폭: '', 폭번: 1 }, { 폭번: 1 }, { 폭: '', 폭번: 0 }, { 폭: '', 폭번: '' }]) await assertFails(mk('bob', x));
      });
      test('사람: 그룹 밖의 모임 멤버 · 모임 밖의 그룹 멤버와 운영진 · 둘 다 밖 · 로그인 안 함 거절', async () => {
        for (const who of ['frank', 'erin', 'dave', 'carol']) await assertFails(mk(who, W)); await assertFails(setDoc(rowAt(db(null), 'n1'), st('bob', post('bob', W))));
        await outC('bob'); await assertFails(mk('bob', W)); await tune({ admins: ['bob'] }); await assertFails(mk('bob', W)); await outC('alice'); await seed(d => updateDoc(cir(d), { owner: 'dave', admins: [] })); await assertFails(mk('alice', W)); // 모임의 관리자 · 주인이어도
      });
      test('권한: 보기 전용 · 피드가 관리자만인 모임의 멤버 거절, 관리자는 됨', async () => {
        await tune({ viewers: ['bob'] }); await assertFails(mk('bob', W)); await tune({ viewers: [], perms: { feed: 'admin' } }); await assertFails(mk('bob', W)); await assertSucceeds(mk('alice', W)); await tune({ admins: ['bob'] }); await assertSucceeds(mk('bob', W, 'n2'));
      });
      test('모임의 상태: 그룹 없음 · 뺌 · 넣는 중 · 껍데기 · 다른 그룹에 든 모임에서 거절', async () => {
        await tune(OFF); await assertFails(mk('bob', W)); await tune({ circle: deleteField(), circleNo: deleteField(), circleName: deleteField() }); for (const n of [0, 1, -1]) await assertFails(mk('bob', { 폭: C, 폭번: n }));
        await tune({ circleAsk: C, circleName: NAME }); for (const n of [0, 1]) await assertFails(mk('bob', { 폭: C, 폭번: n }));
        await setMeet({ circle: C2 }); await seed(d => setDoc(cir(d, C2), base())); await assertFails(mk('bob', W)); await setMeet(); await shellNow(); await assertFails(mk('bob', W));
      });
      test('남의 uid · 좋아요가 찬 채 · 고친 사람 없이는 거절 (지금 규칙 그대로)', async () => {
        await assertFails(setDoc(rowAt(db('bob'), 'n1'), st('bob', post('alice', W)))); await assertFails(mk('bob', { ...W, 좋아요: ['bob'] })); await assertFails(setDoc(rowAt(db('bob'), 'n1'), post('bob', W)));
      });
      test('모임만 글은 지금 그대로: 폭 칸이 없어도 비어 있어도, 그룹 밖 멤버도. 그룹 사람에게는 안 열림', async () => {
        for (const who of ['bob', 'frank']) { await assertSucceeds(mk(who, {}, `${who}1`)); await assertSucceeds(mk(who, DOWN, `${who}2`)); } await sees('erin', false, ['bob1', 'bob2', 'frank1', 'frank2']);
      });
      test('다른 표의 행에 폭이 붙는 것은 막지 않지만 (식 수) 그룹에 안 열리고 피드로 못 바꿈', async () => {
        const x = { 일정: { 제목: 'x' }, 비용: { 항목: 'x' }, 준비: { 할일: 'x' }, 댓글: { uid: 'frank', 글id: 'w1', 내용: 'x' }, 공유: { uid: 'frank', 종류: '글' } };
        for (const [tab, more] of Object.entries(x)) { await assertSucceeds(setDoc(row(db('frank'), `z-${tab}`), st('frank', { tab, ...more, ...W }))); await sees('erin', false, [`z-${tab}`]); await assertFails(updateDoc(row(db('frank'), `z-${tab}`), st('frank', { tab: '피드', uid: 'frank', 좋아요: [] }))); }
        await assertFails(getDoc(photo(db('erin'), 'photo-p'))); // 그 행을 가리키는 사진도
      });
    });

    describe('고치기', () => {
      test('글쓴이(지금도 그룹 멤버): 본문 · 토픽 · 사진 고치기와 되돌리기 → 글은 계속 열려 있음', async () => {
        await assertSucceeds(up('bob', 'w1', st('bob', { 본문: 'y', 토픽: 't', 사진정보: info('photo-ab') }))); await assertSucceeds(up('bob', 'w1', st('bob', { 본문: 'x', 토픽: '', 사진정보: w1().사진정보 }))); await sees('erin', true);
        await assertSucceeds(up('bob', 'w1', st('bob', { 본문: 'z', ...W }))); // 같은 값을 다시 적는 것은 바뀐 칸이 아님
      });
      test('넓히기는 없음: 모임만 글 · 내린 글 · 뺀 모임 · 다시 넣은 모임의 글에 폭을 붙이거나 번호를 바꾸는 것 거절', async () => {
        const tryAll = async (id, xs) => { for (const x of xs) for (const who of ['bob', 'alice', 'dave', 'erin', 'frank']) { await assertFails(up(who, id, x)); await assertFails(up(who, id, st(who, { 본문: 'y', ...x }))); await assertFails(up(who, id, st(who, { 토픽: 'y', ...x }))); await assertFails(up(who, id, { 좋아요: arrayUnion(who), ...x })); } };
        await tryAll('m1', [W, { 폭: C }, { 폭번: 1 }, { 폭: '', 폭번: 1 }]); await tryAll('w1', [{ 폭: C2 }, { 폭번: 2 }, { 폭번: deleteField() }, { 폭: deleteField() }, { 폭: deleteField(), 폭번: deleteField() }, { 폭: null }]);
        await assertSucceeds(down('bob')); await tryAll('w1', [W, { 폭: C }]); await tune({ circleNo: 2 }); await tryAll('w1', [{ 폭: C, 폭번: 2 }]); await resetW1(); await tryAll('w1', [{ 폭번: 2 }, { 폭번: increment(1) }]);
      });
      test('그룹을 나간 글쓴이: 열린 글의 본문 · 사진 고치기와 새 그룹 전체 글 거절. 좋아요 · 토픽 · 모임만 새 글 · 모임만 글 고치기 · 내리기 · 지우기는 됨', async () => {
        await outC('bob'); for (const x of [{ 본문: 'y' }, { 사진정보: '' }, { 본문: 'y', 토픽: 't' }, { 작성자: 'z' }]) await assertFails(up('bob', 'w1', st('bob', x))); await assertFails(mk('bob', W));
        await assertSucceeds(up('bob', 'w1', { 좋아요: arrayUnion('bob') })); await assertSucceeds(up('bob', 'w1', st('bob', { 토픽: 't' }))); await assertSucceeds(mk('bob')); await assertSucceeds(up('bob', 'm1', st('bob', { 본문: 'y' })));
        await assertSucceeds(down('bob')); await assertSucceeds(up('bob', 'w1', st('bob', { 본문: 'y' }))); await resetW1(); await assertSucceeds(deleteDoc(row(db('bob'), 'w1')));
      });
      test('이미 닫힌 글(뺀 모임 · 껍데기 · 다시 넣은 모임)은 그룹 밖 글쓴이도 본문을 고침', async () => {
        await outC('bob'); for (const k of ['모임을 뺌', '같은 그룹에 다시 넣음 (번호 2)']) { await setMeet(); await resetW1(); await assertFails(up('bob', 'w1', st('bob', { 본문: 'y' }))); await SHUT[k](); await assertSucceeds(up('bob', 'w1', st('bob', { 본문: 'y' }))); }
        await setMeet(); await shellNow(); await assertSucceeds(up('bob', 'w1', st('bob', { 본문: 'y2' })));
        await put(); await outC('bob'); await tune(OFF); await resetW1(DOWN); await assertSucceeds(up('bob', 'w1', st('bob', { 본문: 'y3' }))); // 내린 뒤 모임까지 뺀 글 (폭도 circle 도 빈 글자)
      });
      test('모임의 다른 멤버: 좋아요 · 토픽은 지금 그대로(그룹 밖이어도, 토픽 이름 바꾸기 묶음도), 본문은 거절', async () => {
        for (const who of ['frank', 'alice']) { await assertSucceeds(up(who, 'w1', { 좋아요: arrayUnion(who) })); await assertSucceeds(up(who, 'w1', { 좋아요: arrayRemove(who) })); await assertFails(up(who, 'w1', st(who, { 본문: 'y' }))); await assertFails(up(who, 'w1', st(who, { uid: who }))); }
        await seed(async d => { for (let i = 0; i < 9; i++) await setDoc(row(d, `tp${i}`), w1({ uid: i % 2 ? 'bob' : 'frank', 토픽: 'a' })); });
        const d = db('frank'); await assertSucceeds(batch(d, b => { b.update(group(d), { 토픽: 'b' }); for (let i = 0; i < 9; i++) b.update(row(d, `tp${i}`), st('frank', { 토픽: 'b' })); }));
      });
      test('모임 밖의 그룹 멤버 · 운영진: 좋아요 · 본문 · 토픽 · 댓글 · 지우기 거절', async () => {
        for (const who of ['erin', 'dave']) { for (const x of [{ 좋아요: arrayUnion(who) }, st(who, { 본문: 'y' }), st(who, { 토픽: 't' })]) await assertFails(up(who, 'w1', x)); await assertFails(setDoc(row(db(who), 'cx'), st(who, { tab: '댓글', uid: who, 글id: 'w1', 내용: 'x' }))); await assertFails(deleteDoc(row(db(who), 'w1'))); await assertFails(deleteDoc(photo(db(who), 'photo-ab'))); }
      });
    });

    describe('내리기', () => {
      const lowered = async (id = 'w1') => { const x = await has(d => row(d, id)); same([x.폭, x.폭번, x.본문, x.좋아요], ['', 1, 'x', ['alice']], '내린 글'); };
      test('{폭: \'\'} 한 칸: 글쓴이 · 모임의 주인과 관리자 · 모임 밖 부그룹장 · 모임 밖 그룹장 → 바로 닫힘. 다른 칸은 그대로', async () => {
        await withZoe(); for (const who of ['bob', 'alice', 'zoe', 'dave']) { await resetW1(); await assertSucceeds(down(who)); await lowered(); await sees('erin', false); }
        await put({ owner: 'erin', admins: [] }); await resetW1(); await assertSucceeds(down('erin')); await lowered(); await tune({ admins: ['frank'] }); await resetW1(); await assertSucceeds(down('frank')); // 그룹 밖 모임 관리자
      });
      test('그룹의 보통 멤버 · 모임의 보통 멤버(남의 글) · 둘 다 밖 · 로그인 안 함 · 다른 그룹의 운영진 거절', async () => {
        await withZoe(); await tune({ admins: [] }); await seed(d => setDoc(cir(d, C2), base({ owner: 'carol', admins: ['erin'], memberUids: ['carol', 'erin'] }))); for (const who of ['erin', 'zoe', 'frank', 'carol', null]) await assertFails(down(who)); await sees('erin', true);
        await outC('dave'); await assertFails(down('dave')); // 부그룹장에서 빠진 뒤
      });
      test('다른 칸을 섞으면 거절 (고친 사람 · 시각도, 폭번도)', async () => {
        for (const who of ['bob', 'alice', 'dave']) for (const x of [{ 본문: 'y' }, { 토픽: 't' }, { 좋아요: [] }, { 좋아요: ['alice', who, 'x'] }, { 폭번: 2 }, { 폭번: 0 }, { 폭번: deleteField() }, { uid: who === 'bob' ? 'alice' : who }, { 사진정보: '' }, { 아무칸: 1 }, { 수정자: who }, { 수정시각: serverTimestamp() }, st(who, {}), st(who, { 본문: 'y' }), st(who, { 토픽: 't' })]) await assertFails(down(who, 'w1', x));
        await sees('erin', true);
      });
      test('폭을 지우기 · null · 빈칸 · 다른 그룹으로는 거절', async () => { for (const who of ['bob', 'alice', 'dave']) for (const v of [deleteField(), null, ' ', C2, 0, false, []]) { await assertFails(up(who, 'w1', { 폭: v })); await assertFails(up(who, 'w1', st(who, { 폭: v }))); } });
      test('이미 내린 글: 모임 밖 운영진 거절, 모임의 멤버는 바뀌는 것이 없어 됨. 폭이 없던 모임만 글에 빈 폭을 새로 붙이는 것은 모두 거절', async () => {
        await assertSucceeds(down('bob')); await assertFails(down('dave')); await assertSucceeds(down('bob')); await tune({ memberUids: ['alice', 'frank'] }); await assertFails(down('bob')); for (const who of ['bob', 'alice', 'dave']) await assertFails(down(who, 'm1')); await assertFails(down('dave', 'none'));
      });
      test('피드가 아닌 행(폭이 붙은 일정 · 댓글 · 비용)에는 이 길이 없음', async () => { for (const id of ['p1', 'c1', 'y1', 't1']) for (const who of ['dave', 'bob', 'alice']) await assertFails(down(who, id)); });
      test('이미 닫힌 글(뺀 모임 · 다시 넣은 모임 · 다른 그룹): 운영진은 못 건드리고, 글쓴이 · 모임의 주인은 비울 수 있음. 껍데기의 예전 운영진도 거절', async () => {
        for (const k of ['모임을 뺌', '같은 그룹에 다시 넣음 (번호 2)', '다른 그룹에 넣음', '다른 그룹인데 번호가 같음', '껍데기 (모임의 circle 은 남음)']) for (const who of ['bob', 'alice']) { await setMeet(); await put(); await resetW1(); await SHUT[k](); await assertFails(down('dave')); await assertSucceeds(down(who)); }
      });
      test('보기 전용이 된 · 피드가 관리자만이 된 · 모임에서 나간 · 그룹에서 나간 · 둘 다 나간 글쓴이도 자기 글을 내림. 남의 글은 못 내림', async () => {
        const states = [() => tune({ viewers: ['bob'] }), () => tune({ perms: { feed: 'admin' } }), () => tune({ memberUids: ['alice', 'frank'] }), () => outC('bob'), async () => { await tune({ memberUids: ['alice', 'frank'] }); await outC('bob'); }];
        for (const go of states) { await setMeet(); await put(); await resetW1(); await go(); await assertFails(up('bob', 'w1', st('bob', { ...DOWN, 본문: 'y' }))); await assertSucceeds(down('bob')); await lowered(); await seed(d => setDoc(row(d, 'w9'), w1({ uid: 'alice' }))); await assertFails(down('bob', 'w9')); }
        await assertFails(up('bob', 'w1', W)); // 나간 뒤에는 다시 열지도
      });
      test('[내리기 + 표지 지우기] 한 묶음도 됨: 글쓴이 · 모임 관리자 · 모임 밖 부그룹장 · 그룹 밖 모임 관리자', async () => {
        await withZoe(); await tune({ admins: ['zoe', 'frank'] }); for (const who of ['bob', 'zoe', 'dave', 'frank']) { await resetW1(); await seedSign(); const d = db(who); await assertSucceeds(batch(d, b => { b.update(row(d, 'w1'), DOWN); b.delete(signAt(d)); })); same(await has(d2 => signAt(d2)), null, '표지'); }
        await resetW1(); await seedSign(); const d = db('erin'); await assertFails(batch(d, b => { b.update(row(d, 'w1'), DOWN); b.delete(signAt(d)); }));
      });
    });

    describe('사진', () => {
      const infoOf = x => seed(d => updateDoc(row(d, 'w1'), { 사진정보: x }));
      test('글쓴이가 올렸고 글에 적힌 사진만: 남이 올린 사진 · 안 적힌 사진 · 첨부(행id) · 모임만 글의 사진 · 다른 표의 사진 · 없는 사진 거절', async () => {
        await sees('erin', true, ['photo-ab', 'photo-abc']); await sees('erin', false, ['photo-al', 'photo-no', 'photo-att', 'att1', 'photo-m', 'photo-p', 'photo-none']); for (const who of ['carol', null]) await sees(who, false, ['photo-ab']); await sees('frank', true, ['photo-ab', 'photo-al', 'photo-no', 'photo-att', 'att1', 'photo-m']);
      });
      test('앞부분 · 뒷부분만 같은 id 는 거절 (큰따옴표까지 맞춤)', async () => {
        await infoOf(info('photo-abc')); await sees('erin', false, ['photo-ab']); await sees('erin', true, ['photo-abc']); await infoOf(info('photo-ab')); await sees('erin', false, ['photo-abc']);
        for (const x of [info('xphoto-ab'), '"id":"photo-ab', 'id:photo-ab', '[{"id":photo-ab}]', '[{"no":"photo-ab"}]', 'photo-ab', '"photo-ab"', '[{ "id": "photo-ab" }]']) { await infoOf(x); await sees('erin', false, ['photo-ab']); }
      });
      test('사진정보가 비었거나 · 없거나 · 글자가 아니거나 · 줄바꿈이 들면 거절', async () => { for (const x of ['', deleteField(), 5, null, ['photo-ab'], [{ id: 'photo-ab' }], { id: 'photo-ab' }, `\n${info('photo-ab')}`]) { await infoOf(x); await sees('erin', false, ['photo-ab']); } });
      test('정규식 글자가 든 옛 사진 id 는 거절', async () => { for (const id of ['p.x', 'p+', '(pax)', '.*', 'p|x', '[p]', 'photo-ab"']) { await seed(d => setDoc(photo(d, id), pic('bob', 'w1'))); await infoOf(info('pax', 'photo-ab', id)); await assertFails(getDoc(photo(db('erin'), id))); await assertSucceeds(getDoc(photo(db('bob'), id))); } });
      test('사진의 글이 없거나 이상하면 거절', async () => { for (const p of ['none', '', 5, null, 'w1/x/y', 'm1']) { await seed(d => setDoc(photo(d, 'photo-ab'), pic('bob', p))); await sees('erin', false, ['photo-ab']); } });
      test('글쓴이가 남의 사진 · 첨부 · 모임만 글의 사진 id 를 자기 글에 적어도 안 열림', async () => { await assertSucceeds(up('bob', 'w1', st('bob', { 사진정보: info('photo-ab', 'photo-al', 'photo-att', 'att1', 'photo-m', 'photo-p') }))); await sees('erin', false, ['photo-al', 'photo-att', 'att1', 'photo-m', 'photo-p']); await sees('erin', true, ['photo-ab']); });
      test('지금 올리기 그대로: 사진을 먼저 한 장씩 올리는 동안은 닫혀 있고 글이 올라가면 열림', async () => { await assertSucceeds(upPhoto(db('bob'), 'photo-n1', pic('bob', 'n1'))); await sees('erin', false, ['photo-n1']); await assertSucceeds(sendWide('bob', 'n1', { more: { 사진정보: info('photo-n1') } })); await sees('erin', true, ['n1', 'photo-n1']); await assertFails(upPhoto(db('erin'), 'photo-n2', pic('erin', 'n1'))); });
      // 사진은 고칠 수 없지만 지우고 같은 id 로 다시 올릴 수 있음 → 행을 안 고치고도 열린 글의 그림이 바뀜
      const swap = async (who, data = {}) => { await assertSucceeds(dropPhoto(db(who), 'photo-ab')); return upPhoto(db(who), 'photo-ab', pic(who, 'w1', { data: bytes(20), ...data })); };
      const putAb = () => seed(d => setDoc(photo(d, 'photo-ab'), pic('bob', 'w1')));
      test('그룹에서 나간 · 내보내진 글쓴이: 열린 글의 사진을 지우고 같은 id 로 바꿔 올리기 · 글에 적어 둔 빈 id 채우기 · 새 사진 더하기 거절 (모임의 관리자 · 주인이어도)', async () => {
        await assertSucceeds(up('bob', 'w1', st('bob', { 사진정보: info('photo-ab', 'photo-later') }))); await assertSucceeds(kick('alice', 'bob', { ban: true }));
        const all = async () => { await assertFails(swap('bob')); await assertFails(upPhoto(db('bob'), 'photo-later', pic('bob', 'w1'))); await assertFails(upPhoto(db('bob'), 'photo-new', pic('bob', 'w1'))); await sees('erin', false, ['photo-ab', 'photo-later']); };
        await all(); await putAb(); await tune({ admins: ['bob'] }); await all(); await putAb(); await tune({ owner: 'bob', admins: [] }); await all();
      });
      test('나간 글쓴이도 닫힌 글 · 모임만 글 · 아직 없는 글의 사진과 첨부는 지금 그대로 올림. 글을 내린 뒤에도', async () => {
        for (const [name, shut] of Object.entries(SHUT)) { await setMeet(); await put(); await outC('bob'); await resetW1(); await putAb(); await assertFails(swap('bob')); await putAb(); await shut(); try { await assertSucceeds(swap('bob')); } catch (e) { throw new Error(`${name}: ${e.message}`); } await sees('erin', false, ['photo-ab']); }
        await setMeet(); await put(); await outC('bob'); for (const [id, p] of [['photo-q1', 'm1'], ['photo-q2', 'none'], ['photo-q3', 'p1'], ['photo-q4', 'c1']]) await assertSucceeds(upPhoto(db('bob'), id, pic('bob', p)));
        await assertSucceeds(upPhoto(db('bob'), 'photo-q5', pic('bob', 'p1', { 행id: 'p1', 탭: '일정', 종류: 'image', 이름: 'a.jpg', mime: 'image/jpeg' }))); await assertSucceeds(upPhoto(db('frank'), 'photo-q6', pic('frank', 'none')));
      });
      test('그룹의 멤버인 글쓴이는 열린 글의 사진을 바꾸고 더함. 그룹이 없는 모임은 누구나 지금 그대로', async () => {
        await assertSucceeds(swap('bob')); await sees('erin', true, ['photo-ab']); await assertSucceeds(upPhoto(db('bob'), 'photo-q1', pic('bob', 'w1'))); await tune({ circle: deleteField(), circleNo: deleteField(), circleName: deleteField() }); for (const who of ['bob', 'frank']) await assertSucceeds(upPhoto(db(who), `photo-${who}`, pic(who, 'w1')));
      });
    });

    describe('표지 (circles/{그룹}/posts/{모임}_{글})', () => {
      const posts = d => collection(d, 'circles', C, 'posts');
      test('읽기: 그룹의 멤버만 하나 · 목록 · 새것부터 · 모임으로 · 글쓴이로. 없는 표지는 없음으로', async () => {
        for (const who of ['alice', 'dave', 'bob', 'erin']) { const d = db(who); await assertSucceeds(getDoc(signAt(d))); if ((await assertSucceeds(getDoc(signAt(d, 'none')))).exists()) throw new Error('있음'); for (const q of [posts(d), query(posts(d), orderBy('at', 'desc'), limit(5)), query(posts(d), where('gid', '==', G)), query(posts(d), where('uid', '==', 'bob'))]) same((await assertSucceeds(getDocs(q))).size, 1, who); }
        const no = async whos => { for (const who of whos) { const d = db(who); await assertFails(getDoc(signAt(d))); await assertFails(getDocs(posts(d))); await assertFails(getDocs(query(posts(d), where('uid', '==', 'frank')))); } };
        await no(['carol', 'frank', null]); await outC('erin'); await no(['erin']); await shellNow(); await no(['alice', 'dave', 'bob', 'erin']);
      });
      test('만들기: 이미 열린 내 글에 따로도 됨 (모임을 나간 뒤에도). 두 모임의 같은 글 id 는 서로 다른 표지', async () => {
        await seed(d => deleteDoc(signAt(d))); await assertSucceeds(sign('bob')); await setMeet({}, 'G2'); await seed(async d => { await setDoc(rowAt(d, 'w1', 'G2'), w1()); await deleteDoc(signAt(d)); });
        await assertSucceeds(sign('bob', 'w1', { gid: 'G2' }, d => signAt(d, 'w1', 'G2'))); await tune({ memberUids: ['alice', 'frank'] }); await assertSucceeds(sign('bob'));
      });
      test('칸: 더하기 · 빼기 · 지어낸 시각 · 남의 uid · 짝이 안 맞는 id 거절', async () => {
        await seed(d => deleteDoc(signAt(d))); for (const x of [{ 본문: 'x' }, { 폭번: 1 }, { circle: C }, { at: ago(1000) }, { at: 1 }, { at: 'x' }, { uid: 'alice' }, { uid: '' }, { gid: 'G2' }, { gid: '' }, { post: 'm1' }, { post: '' }, { post: `w1/x/y` }, { gid: 5 }]) await assertFails(sign('bob', 'w1', x));
        for (const k of ['gid', 'post', 'uid', 'at']) { const x = signDoc('bob'); delete x[k]; await assertFails(setDoc(signAt(db('bob')), x)); }
        for (const id of ['x', 'w1', `${G}w1`, `${G}_w1x`, `w1_${G}`, `x_${G}_w1`]) await assertFails(setDoc(sub(db('bob'), 'posts', id), signDoc('bob')));
        const LONG = 'w'.repeat(101); for (const id of ['w.1', '글1', LONG]) { await seed(d => setDoc(row(d, id), w1())); await assertFails(sign('bob', id)); } await setMeet({}, '모.임'); await seed(d => setDoc(rowAt(d, 'w1', '모.임'), w1())); await assertFails(sign('bob', 'w1', { gid: '모.임' }, d => signAt(d, 'w1', '모.임')));
      });
      test('글: 없는 글 · 남의 글 · 모임만 글 · 내린 글 · 댓글 · 일정 · 다른 그룹의 글 거절, 없는 모임도', async () => {
        await seed(async d => { await deleteDoc(signAt(d)); await setDoc(row(d, 'wB'), w1({ 폭: C2 })); await setDoc(row(d, 'wA'), w1({ uid: 'alice' })); await setDoc(row(d, 'wD'), w1(DOWN)); });
        for (const id of ['none', 'wA', 'm1', 'wD', 'c1', 'p1', 'wB']) await assertFails(sign('bob', id)); for (const who of ['alice', 'erin', 'dave', 'carol', 'frank']) await assertFails(sign(who)); await assertFails(sign('erin', 'w1', { uid: 'bob' })); await assertFails(setDoc(signAt(db(null)), signDoc('bob')));
        await seed(d => setDoc(cir(d, C2), base())); await assertFails(sign('bob', 'w1', {}, d => signAt(d, 'w1', G, C2))); await assertFails(sign('bob', 'wB', {}, d => signAt(d, 'wB', G, C2))); await seed(d => deleteDoc(group(d))); await assertFails(sign('bob'));
      });
      for (const [name, shut] of Object.entries(SHUT)) test(`닫힌 글에는 거절: ${name}`, async () => { await seed(d => deleteDoc(signAt(d))); await shut(); await assertFails(sign('bob')); });
      test('그룹을 나간 글쓴이 · [그룹 나가기 + 표지] · [모임 빼기 + 표지] · [글을 내리기 + 표지] 거절', async () => {
        await seed(d => deleteDoc(signAt(d))); const d = db('bob'), a = db('alice');
        await assertFails(batch(d, b => { b.update(cir(d), { memberUids: arrayRemove('bob') }); b.set(sub(d, 'cuts', 'bob'), now()); b.set(signAt(d), signDoc('bob')); })); await assertFails(batch(d, b => { b.update(row(d, 'w1'), DOWN); b.set(signAt(d), signDoc('bob')); }));
        await seed(x => setDoc(row(x, 'wA'), w1({ uid: 'alice' }))); await assertFails(batch(a, b => { b.update(group(a), OFF); b.set(signAt(a, 'wA'), signDoc('alice', 'wA')); })); await assertSucceeds(sign('alice', 'wA')); await outC('bob'); await assertFails(sign('bob'));
      });
      test('글이 거절되면 표지도, 표지가 거절되면 글도 안 써짐', async () => {
        await assertFails(sendWide('bob', 'n1', { more: { 폭번: 2 } })); await assertFails(sendWide('bob', 'n1', { mark: { at: ago(1) } })); await assertFails(sendWide('bob', 'n1', { more: DOWN })); { const d = db('bob'); await assertFails(batch(d, b => { b.set(row(d, 'n1'), st('bob', post('bob'))); b.set(signAt(d, 'n1'), signDoc('bob', 'n1')); })); } /* 모임만 글 + 표지 */ same([await has(d => row(d, 'n1')), await has(d => signAt(d, 'n1'))], [null, null], '남은 것');
      });
      test('고치기 · 덮어쓰기는 만든 사람도 그룹장도 거절', async () => { for (const who of ['bob', 'alice', 'dave', 'erin']) { await assertFails(updateDoc(signAt(db(who)), { at: serverTimestamp() })); await assertFails(sign(who)); await assertFails(sign(who, 'w1', { uid: 'bob' })); } });
      test('지우기, 살아 있는 표지: 글쓴이(그룹 · 모임을 나갔어도) · 그룹장만. 부그룹장 · 그룹 멤버 · 모임 관리자(그룹 안팎) · 밖은 거절', async () => {
        await withZoe(); await tune({ admins: ['zoe', 'frank'] }); for (const who of ['dave', 'erin', 'zoe', 'frank', 'carol', null]) await assertFails(unsign(who)); await assertSucceeds(unsign('alice')); await seedSign(); await outC('bob'); await tune({ memberUids: ['alice'] }); await assertSucceeds(unsign('bob'));
        await put({ owner: 'dave', admins: [] }); await seedSign(); await assertFails(unsign('alice')); // 그룹장이 아닌 모임 주인
      });
      const DEAD = { ...SHUT, '글이 없음': () => seed(d => deleteDoc(row(d, 'w1'))), '모임이 없음 (글은 남음)': () => seed(d => deleteDoc(group(d))), '모임도 글도 없음': () => seed(async d => { await deleteDoc(row(d, 'w1')); await deleteDoc(group(d)); }) };
      for (const [name, kill] of Object.entries(DEAD)) test(`지우기, 죽은 표지: ${name}`, async () => {
        const gone = name.startsWith('껍데기'); await assertFails(unsign('erin')); await kill(); await assertFails(unsign('carol')); await assertFails(unsign('frank')); // 그룹 밖의 보통 모임 멤버
        await (gone ? assertFails : assertSucceeds)(unsign('erin')); await seedSign(); await (gone ? assertFails : assertSucceeds)(unsign('dave')); await seedSign(); await assertSucceeds(unsign('bob')); // 껍데기에서는 글쓴이만
        if (!gone && !name.startsWith('모임')) { await tune({ admins: ['frank'] }); await seedSign(); await assertSucceeds(unsign('frank')); }
      });
      test('그룹 밖의 모임 관리자: 뺀 뒤 · 빼면서 · 글을 지우면서 · 모임을 지우면서 됨. 열려 있거나 모임 문서가 없어진 뒤에는 거절', async () => {
        await put({ owner: 'dave', admins: [], memberUids: ['dave', 'bob', 'erin'] }); const d = db('alice'), both = fn => batch(d, b => { fn(b); b.delete(signAt(d)); });
        await assertFails(unsign('alice')); await assertSucceeds(both(b => b.update(group(d), OFF))); await seedSign(); await assertSucceeds(unsign('alice'));
        await setMeet(); await seedSign(); await assertSucceeds(both(b => b.delete(row(d, 'w1')))); await resetW1(); await seedSign(); await assertSucceeds(both(b => b.delete(group(d)))); await seedSign(); await assertFails(unsign('alice')); await assertSucceeds(unsign('erin'));
      });
      test('없는 표지 지우기는 로그인만 하면 됨', async () => { for (const who of ['bob', 'erin', 'frank', 'carol']) await assertSucceeds(unsign(who, 'none')); await assertFails(unsign(null, 'none')); });
      test('한 묶음: 서로 다른 모임의 죽은 표지 5장을 그룹 멤버가, 그룹 밖 모임 관리자가. 그룹장은 산 것까지 10장. 하나라도 살아 있으면 그룹 멤버는 통째로 거절', async () => {
        const ids = Array.from({ length: 10 }, (_, i) => `gx${i}`), wipe = (who, list) => { const d = db(who); return batch(d, b => { for (const id of list) b.delete(signAt(d, 'w1', id)); }); };
        const fill = async live => { for (const id of ids) { await setMeet({ admins: ['frank'], ...(live ? {} : OFF) }, id); await seed(d => setDoc(rowAt(d, 'w1', id), w1())); await seedSign('w1', 'bob', id); } };
        await fill(false); await assertSucceeds(wipe('erin', ids.slice(0, 5))); await assertSucceeds(wipe('frank', ids.slice(5))); await fill(false); await seed(d => updateDoc(group(d, 'gx4'), { circle: C, circleName: NAME })); await assertFails(wipe('erin', ids.slice(0, 5))); await fill(true); await assertFails(wipe('erin', ids.slice(0, 1))); await assertSucceeds(wipe('alice', ids)); await fill(true); await assertSucceeds(wipe('bob', ids));
      });
    });

    describe('전체 흐름 · 꽉 찬 문서 · 예전 앱', () => {
      test('올림 → 그룹 멤버가 글과 사진을 읽음 → 내림 → 둘 다 못 읽음 → 표지를 따로 지움', async () => {
        await assertSucceeds(upPhoto(db('bob'), 'photo-z', pic('bob', 'n1'))); await assertSucceeds(sendWide('bob', 'n1', { more: { 사진정보: info('photo-z') } }));
        const s = await assertSucceeds(getDocs(query(collection(db('erin'), 'circles', C, 'posts'), orderBy('at', 'desc'), limit(5)))); same(s.docs[0].data().post, 'n1', '맨 위'); await sees('erin', true, ['n1', 'photo-z']);
        await assertSucceeds(down('bob', 'n1')); await sees('erin', false, ['n1', 'photo-z']); await assertSucceeds(getDoc(signAt(db('erin'), 'n1'))); await assertSucceeds(unsign('erin', 'n1'));
      });
      test('진짜 쓰기로 뺐다가 같은 그룹에 다시 넣음: 예전 글은 닫혀 있고 (번호를 고쳐 되살리지도 못함) 새 글은 열림', async () => {
        await put({ memberUids: ['alice', 'dave', 'bob', 'erin', 'frank'] }); await assertSucceeds(updateDoc(group(db('alice')), OFF)); await sees('erin', false); await assertSucceeds(updateDoc(group(db('alice')), { circle: C, circleNo: 2, circleName: NAME, circleAsk: '' }));
        await sees('erin', false); await assertFails(up('bob', 'w1', st('bob', { 폭번: 2 }))); await assertFails(mk('bob', W)); await assertSucceeds(sendWide('bob', 'n1', { more: { 폭번: 2 } })); await sees('erin', true, ['n1']); await assertSucceeds(unsign('erin')); await assertFails(unsign('erin', 'n1'));
      });
      test('그룹을 나간 주인이 모임 지우기: 행 → 표지(그룹마다 5장씩) → 모임 문서. 남는 것이 없음', async () => {
        await put({ owner: 'dave', admins: [], memberUids: ['dave', 'bob', 'erin'] }); await seed(async d => { for (let i = 0; i < 7; i++) { await setDoc(row(d, `k${i}`), w1()); await setDoc(signAt(d, `k${i}`), { gid: G, post: `k${i}`, uid: 'bob', at: ago(min) }); } });
        const d = db('alice'), rows = await assertSucceeds(getDocs(collection(d, 'groups', G, 'rows'))), wide = rows.docs.filter(x => x.data().tab === '피드' && x.data().폭).map(x => [x.data().폭, x.id]); same(wide.length, 8, '그룹 전체 글');
        for (const p of (await getDocs(collection(d, 'groups', G, 'photos'))).docs) await assertSucceeds(deleteDoc(p.ref)); for (let i = 0; i < rows.docs.length; i += 10) await assertSucceeds(batch(d, b => rows.docs.slice(i, i + 10).forEach(x => b.delete(x.ref))));
        for (let i = 0; i < wide.length; i += 5) await assertSucceeds(batch(d, b => wide.slice(i, i + 5).forEach(([cid, id]) => b.delete(signAt(d, id, G, cid))))); await assertSucceeds(deleteDoc(group(d))); await seed(async x => same((await getDocs(collection(x, 'circles', C, 'posts'))).size, 0, '남은 표지'));
      });
      test('그룹 지우기: 그룹장이 표지를 10장씩 지우고 껍데기로 → 모든 글이 닫힘. 껍데기 뒤에는 표지를 읽지도 만들지도 못함', async () => {
        await seed(async d => { for (let i = 0; i < 12; i++) { await setDoc(row(d, `k${i}`), w1()); await setDoc(signAt(d, `k${i}`), { gid: G, post: `k${i}`, uid: 'bob', at: ago(min) }); } }); const d = db('alice'), all = (await assertSucceeds(getDocs(collection(d, 'circles', C, 'posts')))).docs; same(all.length, 13, '표지');
        for (let i = 0; i < all.length; i += 10) await assertSucceeds(batch(d, b => all.slice(i, i + 10).forEach(x => b.delete(x.ref)))); await sees('erin', true); await assertSucceeds(setDoc(cir(d), { gone: true, memberUids: [], at: (await read()).at }));
        for (const id of ['w1', 'k0', 'k11']) await sees('erin', false, [id]); await assertFails(getDocs(collection(d, 'circles', C, 'posts'))); await assertFails(sign('bob')); await assertFails(mk('bob', W)); await assertSucceeds(mk('bob')); await assertSucceeds(updateDoc(group(d), OFF));
      });
      test('탈퇴: 내 글을 남기면 내리고 표지를 지움 (모임을 나온 뒤에도 표지의 글쓴이로 찾아서)', async () => {
        await assertSucceeds(updateDoc(group(db('bob')), { memberUids: arrayRemove('bob') })); const d = db('bob'), mine = (await assertSucceeds(getDocs(query(collection(d, 'circles', C, 'posts'), where('uid', '==', 'bob'))))).docs; same(mine.length, 1, '내 표지');
        for (const x of mine) { await assertSucceeds(updateDoc(doc(d, 'groups', x.data().gid, 'rows', x.data().post), DOWN)); await assertSucceeds(deleteDoc(x.ref)); } await assertSucceeds(leave('bob')); await sees('erin', false);
      });
      test('본 때 postSeen · circleSeen 은 내 계정 문서에 나만', async () => { await assertSucceeds(setDoc(uref(db('erin'), 'erin'), { postSeen: { [C]: nowMs() }, circleSeen: { [C]: 1 } }, { merge: true })); await assertFails(setDoc(uref(db('alice'), 'erin'), { postSeen: { [C]: 1 } }, { merge: true })); });
      test('예전 앱의 쓰기 그대로 (그룹에 든 모임, 폭을 모름): 글 · 사진 · 고치기 · 되돌리기 · 좋아요 · 토픽 · 댓글 · 글과 댓글과 사진 지우기', async () => {
        for (const who of ['bob', 'frank']) {
          const d = db(who), id = `old-${who}`; await assertSucceeds(upPhoto(d, `photo-${who}`, pic(who, id)));
          await assertSucceeds(batch(d, b => { b.set(row(d, id), st(who, post(who, { 사진정보: info(`photo-${who}`) }))); b.update(group(d), { 'activity.feed': serverTimestamp() }); b.set(uref(d, who), { seen: { [G]: { feed: serverTimestamp() } } }, { merge: true }); })); await sees('erin', false, [id, `photo-${who}`]);
          for (const x of [{ 본문: 'y', 토픽: 't' }, { 본문: 'x', 토픽: '' }]) await assertSucceeds(up(who, id, st(who, x))); await assertSucceeds(up(who, id, { 좋아요: arrayUnion(who) })); await assertSucceeds(setDoc(row(d, `c-${who}`), st(who, { tab: '댓글', uid: who, 글id: id, 내용: 'x' })));
          await assertSucceeds(batch(d, b => { b.delete(row(d, id)); b.delete(row(d, `c-${who}`)); })); await assertSucceeds(dropPhoto(d, `photo-${who}`));
        }
        await assertSucceeds(up('bob', 'w1', st('bob', { 본문: 'y' }))); const d = db('bob'); await assertSucceeds(batch(d, b => { b.delete(row(d, 'w1')); b.delete(row(d, 'c1')); })); await assertSucceeds(unsign('erin')); // 예전 앱이 지운 그룹 전체 글의 표지는 새 앱이 치움
      });
      test('꽉 찬 모임(30명) · 꽉 찬 그룹(50명) · 본문 4,000자 · 사진 5장에서도 식 한도 안: 올리기 · 고치기 · 읽기 · 사진 다섯째 · 내리기 셋 · 표지', async () => {
        const uids = ['alice', 'bob', 'frank', ...Array.from({ length: 27 }, (_, i) => `m${i}`)], rest = Array.from({ length: 17 }, (_, i) => `c${i}`), PIC = `data:image/webp;base64,${'A'.repeat(5977)}`, five = Array.from({ length: 5 }, (_, i) => `photo-f${i}`), LONG = '글'.repeat(4000);
        await put({ name: '가'.repeat(40), memo: '나'.repeat(500), memberUids: [...uids, 'dave', ...rest, 'erin', 'zoe'], admins: ['dave', ...rest.slice(0, 9)], banned: Array.from({ length: 49 }, (_, i) => `banned-user-${i}`) });
        const teams = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`t${i}`, { name: `팀${i}`, members: Array.from({ length: 5 }, (_, j) => `M${i * 5 + j}`), o: i }]));
        await setMeet({ 메모: '나'.repeat(5000), admins: ['m0'], memberUids: uids, people: Object.fromEntries(uids.map(u => [u, { name: u.toUpperCase(), photo: PIC }])), pn: Object.fromEntries(uids.map(u => [u, u.toUpperCase()])), bar: ['money'], next: { date: '2027-02-01', time: '10:00', title: 'x' }, 외화: 'USD', 환율: 1300, 환율자동: true, 환율시각: 1796860952000, teams, 정산방식: '팀',
          activity: Object.fromEntries(['notice', 'poll', 'rsvp', 'plan', 'book', 'feed', 'money', 'prep', 'share', 'dues'].map(k => [k, ago(864e5)])), viewers: uids.slice(10, 20), perms: { plan: 'admin', book: 'all', money: 'all', prep: 'admin', feed: 'all', share: 'all', poll: 'all', info: 'all', invite: 'admin' }, joinRole: 'viewer', banned: Array.from({ length: 50 }, (_, i) => `x${i}`), inviteExp: nowMs() + 864e5, photoCount: 120, photoLast: 'p1' });
        for (const id of five) await assertSucceeds(upPhoto(db('m26'), id, pic('m26', 'f1'))); await assertSucceeds(sendWide('m26', 'f1', { more: { 본문: LONG, 토픽: '산', 사진정보: info(...five) } })); await assertSucceeds(up('m26', 'f1', st('m26', { 본문: `${LONG}!`, 토픽: '강' })));
        for (const who of ['erin', 'zoe', 'c16']) await sees(who, true, ['f1', 'photo-f4']); for (const who of ['m26', 'm0', 'c8']) { await seed(d => updateDoc(row(d, 'f1'), W)); await assertSucceeds(down(who, 'f1')); await sees('zoe', false, ['f1', 'photo-f4']); } await assertSucceeds(unsign('zoe', 'f1'));
      });
    });
  });
});

describe('그 밖', () => {
  test('정해지지 않은 경로는 전부 거부', async () => {
    await assertFails(getDoc(doc(db('alice'), 'misc', 'x')));
    await assertFails(setDoc(doc(db('alice'), 'misc', 'x'), { a: 1 }));
    await assertFails(setDoc(doc(db('alice'), 'groups', G, 'other', 'x'), { a: 1 }));
    await assertFails(getDoc(doc(db('alice'), 'groups', G, 'other', 'x')));
    await assertFails(getDocs(collection(db('alice'), 'groups', G, 'other')));
    await assertFails(getDoc(doc(db('alice'), 'trips', G)));
  });
});

// AI 서버(functions/)만 쓰는 문서: 주인 · 관리자 · 멤버 · 남 · 로그인 안 함 모두 읽기 · 쓰기 · 목록 거부, 그 아래도
describe('AI 서버 전용 문서', () => {
  const DOCS = {
    aiUsage: ['u1', { uid: 'bob', group: G, input: 1 }],
    aiGroups: [G, { owner: 'alice', limit: 10, used: 3 }],
    aiUsers: ['bob', { day: '2026-12-26', dayTurns: 1 }],
    aiTurns: ['turn-0001', { uid: 'bob', group: G, requests: 1 }],
    aiMonths: ['2026-12', { costMicro: 1 }],
    aiWallets: ['bob', { micro: 1000, top: 1000, short: 0, holds: {} }],
    aiGroupWallets: [G, { micro: 1000, top: 1000, short: 0, holds: {}, pot: 'p1', given: 1000 }],
    aiLedger: ['code_bob_TESTC0DE', { uid: 'bob', micro: 1000, kind: 'code' }],
    aiCodes: ['TESTC0DE', { micro: 1000, max: 1, used: 0 }],
  };
  beforeEach(() => asAdmin(async d => {
    for (const [c, [id, data]] of Object.entries(DOCS)) { await setDoc(doc(d, c, id), data); await setDoc(doc(d, c, id, 'sub', 'x'), { a: 1 }); }
  }));
  for (const [c, [id]] of Object.entries(DOCS)) {
    for (const who of ['alice', 'dave', 'bob', 'carol', null]) {
      test(`${c}: ${who || '로그인 안 함'}`, async () => {
        const d = db(who), ref = doc(d, c, id);
        await assertFails(getDoc(ref));
        await assertFails(getDocs(collection(d, c)));
        await assertFails(getDocs(query(collection(d, c), where('uid', '==', who || 'x'))));
        await assertFails(updateDoc(ref, { used: 0 }));
        await assertFails(setDoc(ref, { used: 0 }, { merge: true }));
        await assertFails(setDoc(doc(d, c, who || 'new-doc'), { uid: who || 'x', limit: 999, used: 0, micro: 1000 }));
        await assertFails(deleteDoc(ref));
        await assertFails(getDoc(doc(d, c, id, 'sub', 'x')));
        await assertFails(setDoc(doc(d, c, id, 'sub', 'y'), { a: 1 }));
      });
    }
  }
});
