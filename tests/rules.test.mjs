// 보안 규칙 테스트 — 허용과 거부를 둘 다 본다.
// 실행: firebase emulators:exec --only firestore --project demo-uritrip "npm --prefix tests test"
import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, writeBatch,
  arrayUnion, arrayRemove, deleteField, serverTimestamp, Bytes, FieldPath, Timestamp, getCountFromServer, setLogLevel
} from 'firebase/firestore';

setLogLevel('silent'); // 거부 테스트마다 찍히는 SDK 경고를 끈다

const CODE = 'invite-code-abcdefghijkl-0123';
const CODE2 = 'another-code-zyxwvutsrqpo-987';
const G = 'group-1';
const MODS = ['plan', 'book', 'feed', 'money', 'prep'];
const bytes = n => Bytes.fromUint8Array(new Uint8Array(n));

let env;
const db = uid => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
const group = (d, id = G) => doc(d, 'groups', id);
const row = (d, id) => doc(d, 'groups', G, 'rows', id);
const photo = (d, id) => doc(d, 'groups', G, 'photos', id);
const join = (d, uid) => doc(d, 'groups', G, 'joins', uid);
const asAdmin = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
// 내용 쓰기(만들기 · 고치기)에 붙는 고친 사람 · 서버 시각 (규칙이 확인)
const st = (who, d) => ({ ...d, 수정자: who, 수정시각: serverTimestamp() });

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-uritrip',
    firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') }
  });
});
after(async () => { await env.cleanup(); });

// alice = 주인, dave = 공동 관리자, bob = 멤버, carol = 남
beforeEach(async () => {
  await env.clearFirestore();
  await asAdmin(async d => {
    await setDoc(group(d), {
      이름: '세부', kind: 'trip', modules: MODS, 멤버: 'Alice, Bob, Dave', owner: 'alice', admins: ['dave'],
      memberUids: ['alice', 'bob', 'dave'], inviteCode: CODE,
      people: { alice: { name: 'Alice', photo: '' }, bob: { name: 'Bob', photo: '' }, dave: { name: 'Dave', photo: '' } }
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

describe('users', () => {
  test('본인은 자기 문서를 읽고 쓴다 (보관함 포함)', async () => {
    await assertSucceeds(getDoc(doc(db('alice'), 'users', 'alice')));
    await assertSucceeds(setDoc(doc(db('alice'), 'users', 'alice'), { name: '앨리스' }, { merge: true }));
    await assertSucceeds(setDoc(doc(db('alice'), 'users', 'alice'), { archived: arrayUnion(G) }, { merge: true }));
    await assertSucceeds(setDoc(doc(db('bob'), 'users', 'bob'), { name: 'Bob', photo: '' }));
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
  test('자기가 주인이고 혼자인 모임을 만든다 (여행 · 간단 모임)', async () => {
    await assertSucceeds(setDoc(group(db('carol'), 'g-new'), base));
    await assertSucceeds(setDoc(group(db('carol'), 'g-trip'), { ...base, kind: 'trip', modules: MODS }));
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
    await assertFails(updateDoc(group(db('dave')), { admins: arrayRemove('dave') }));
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
      await assertFails(deleteDoc(photo(d, 'phA')));
    }
  });
  test('멤버는 읽고, 자기 uid로 올린다 · 자기 사진을 uid로 찾는다', async () => {
    const d = db('bob');
    await assertSucceeds(getDoc(photo(d, 'phA')));
    await assertSucceeds(setDoc(photo(d, 'new1'), rec('bob')));
    await assertSucceeds(setDoc(photo(d, 'new2'), rec('bob', 300000)));
    await assertSucceeds(getDocs(query(collection(d, 'groups', G, 'photos'), where('uid', '==', 'bob'))));
  });
  test('남의 uid · 너무 큰 사진 · Bytes가 아닌 data는 거부', async () => {
    const d = db('bob');
    await assertFails(setDoc(photo(d, 'n1'), rec('alice')));
    await assertFails(setDoc(photo(d, 'n2'), rec('bob', 300001)));
    await assertFails(setDoc(photo(d, 'n3'), { ...rec('bob'), data: 'base64...' }));
    await assertFails(setDoc(photo(d, 'n4'), { ...rec('bob'), post: null }));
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
    await assertFails(setDoc(uref(db('carol'), 'bob', 'requests', 'carol'), { name: 'Carol', photo: '', at: Timestamp.now() }));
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
    await assertFails(setDoc(uref(db('alice'), 'alice', 'friends', 'erin'), { name: 'Erin', photo: '', at: Timestamp.now() }));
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
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', G), { ...inv('alice'), at: Timestamp.now() }));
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
});

/* ══════════════════ 4단계: 다듬기 ══════════════════ */
describe('고친 사람 · 시각 (수정자 · 수정시각)', () => {
  test('만들기·고치기는 수정자 = 나, 수정시각 = 서버 시각이어야 함', async () => {
    const d = db('bob');
    await assertFails(setDoc(row(d, 'n1'), { tab: '일정', 제목: 'x' })); // 없음
    await assertFails(setDoc(row(d, 'n2'), { tab: '일정', 제목: 'x', 수정자: 'alice', 수정시각: serverTimestamp() })); // 남인 척
    await assertFails(setDoc(row(d, 'n3'), { tab: '일정', 제목: 'x', 수정자: 'bob', 수정시각: Timestamp.now() })); // 지어낸 시각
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
    await assertFails(act('bob', 'feed', Timestamp.now()));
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
    await assertFails(setDoc(group(db('carol'), 'a-bad'), { ...base, activity: { plan: Timestamp.now() } }));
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
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', 'fa-alice'), fa('alice', { at: Timestamp.now() })));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', 'fa-alice'), fa('alice', { fromPhoto: 'javascript:x' })));
    await assertFails(setDoc(uref(db('alice'), 'carol', 'inbox', 'fa-alice'), fa('alice', { type: 'other' })));
    await asAdmin(d => setDoc(uref(d, 'carol', 'inbox', 'fa-alice'), { ...fa('alice'), at: Timestamp.now() }));
    await assertFails(deleteDoc(uref(db('bob'), 'carol', 'inbox', 'fa-alice')));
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
    await assertFails(setDoc(tref('alice', 'alice'), tpl({ at: Timestamp.now() })));
    await assertFails(setDoc(tref('alice', 'alice', 'bad.id'), tpl()));
  });
});

describe('사진 크기 (bytes)', () => {
  test('새 사진 문서의 bytes 는 실제 크기와 같아야 함 (없어도 됨)', async () => {
    const rec = { post: 'postB', uid: 'bob', mime: 'image/jpeg', w: 10, h: 10, at: 'now', data: bytes(1234) };
    await assertSucceeds(setDoc(photo(db('bob'), 'sz1'), { ...rec, bytes: 1234 }));
    await assertFails(setDoc(photo(db('bob'), 'sz2'), { ...rec, bytes: 10 }));
    await assertFails(setDoc(photo(db('bob'), 'sz3'), { ...rec, bytes: '1234' }));
    await assertSucceeds(setDoc(photo(db('bob'), 'sz4'), rec));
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
