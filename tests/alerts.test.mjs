import test from 'node:test';
import assert from 'node:assert/strict';
import {deliveries, changed, inboxKind, quietNow, portrait} from '../functions/alert-policy.js';
const at=Date.UTC(2026,11,31,14,0), key='0123456789abcdef0123456789abcdef';
const device={updated:at-100, token:'a'.repeat(100), since:at-60000, allow:['book','feed','invite'], groups:{}, zone:'Asia/Seoul', from:'22:00', to:'08:00'};
const fire=(p={},extra={})=>deliveries({devices:{[key]:{...device,...p}},kinds:['book','feed'],group:'g',now:at,at,activity:{book:at,feed:at},...extra});
test('모임 새 소식 묶음을 중복 없이 전달',()=>{
 assert.deepEqual(changed({activity:{feed:100}},{activity:{feed:100,book:300}}),['book']);
 assert.equal(fire().length,1);
 assert.equal(fire().at(0).title,'새 알림이 있어요');
 assert.equal(fire().at(0).picture,'');
 assert.equal(fire({preview:true}).at(0).picture,'book');
 assert.equal(fire({preview:true}).at(0).title,'예약이 바뀌었어요');
 assert.equal(fire({},{devices:{[key]:device,['b'.repeat(32)]:device}}).length,1);
});
test('모임 사진은 프로필, 커버, 기본 그림 순으로 선택하고 업로드한 사진은 전송하지 않음',()=>{
  assert.equal(portrait({kind:'meetup'}),'meetup');
  assert.equal(portrait({coverPhoto:'rail',feedPhoto:'camp'}),'camp');
  assert.equal(portrait({feedPhoto:'../',coverPhoto:'rail'}),'rail');
  const g={feedPhoto:'data:image/jpeg;base64,YWJj',coverPhoto:'rail'};
  assert.match(portrait(g),/^u[0-9a-f]{24}$/);
  assert.equal(portrait(g,false),'');
  assert.notEqual(portrait(g),portrait({feedPhoto:'data:image/jpeg;base64,YWJk'}));
  assert.equal(portrait(null),'');
});
test('읽은 요약 및 내가 저장한 요약 제외',()=>{
 assert.equal(fire({},{seen:{g:{book:at,feed:at}}}).length,0);
 assert.equal(fire({},{seen:{g:{book:at}}})[0].kind,'feed');
 assert.equal(fire({},{seen:{g:{book:at-1,feed:at}}})[0].kind,'book');
});
test('현재 모임 설정과 전체 끄기, 일시정지',()=>{
 assert.equal(fire({groups:{g:[]}}).length,0);
 assert.equal(fire({groups:{g:['feed']}})[0].kind,'feed');
 assert.equal(fire({allow:[]}).length,0);
 assert.equal(fire({pause:at+1}).length,0);
 assert.equal(fire({pause:at}).length,1);
});
test('새 기기 등록 전, 만료, 잘못된 대상',()=>{
 assert.equal(fire({since:at+1}).length,0);
 assert.equal(fire({updated:at-91*86400000}).length,0);
 assert.equal(fire({token:''}).length,0);
 assert.equal(fire({},{kinds:['other']}).length,0);
});
test('현지 자정을 넘는 방해 금지와 끝 시각',()=>{
 const q={...device,quiet:true};
 assert.ok(quietNow(q,at));
 assert.ok(quietNow(q,at-3600000));
 assert.equal(quietNow(q,at+9*3600000),false);
 assert.equal(fire(q).length,0);
 assert.ok(quietNow({...q,from:'19:30',to:'23:30'},at));
 assert.equal(quietNow({...q,from:'09:00',to:'15:30'},at),false);
});
test('모임·그룹 초대, 친구와 선물 분류',()=>{
 assert.equal(inboxKind(null),'invite');
 assert.equal(inboxKind('circleInvite'),'invite');
 assert.equal(inboxKind('friendAccepted'),'friend');
 assert.equal(inboxKind('aiGift'),'gift');
 assert.equal(inboxKind('other'),null);
 assert.equal(fire({},{kinds:['invite'],activity:null,group:''}).length,1);
});
