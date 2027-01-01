import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHash,webcrypto} from 'node:crypto';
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
  assert.equal(portrait({kind:'daily'}),'daily');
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
test('대화: 종류, 모임별 수준, 방마다 끄기',()=>{
  const chat=(p={},x={})=>fire({allow:['chat'],...p},{kinds:['chat'],group:'g',room:'g_g',activity:null,...x});
  assert.equal(chat()[0].kind,'chat');
  assert.equal(chat()[0].title,'새 알림이 있어요');
  assert.equal(chat({preview:true})[0].title,'새 메시지가 있어요');
  assert.equal(chat({allow:['feed']}).length,0); // 대화를 모르는 예전 앱의 기기
  assert.equal(chat({groups:{g:[]}}).length,0);
  assert.equal(chat({groups:{g:['notice','chat']}}).length,1);
  assert.equal(chat({mute:{g_g:true}}).length,0);
  for(const mute of [undefined,null,{},{g_h:true},{g_g:false},'g_g']) assert.equal(chat({mute}).length,1);
  // 그룹과 1:1 방은 모임별 수준이 없어 전체 설정과 방마다 끄기만 본다
  assert.equal(chat({groups:{g:[]}},{group:'',room:'c_g'}).length,1);
  assert.equal(chat({mute:{d_u:true}},{group:'',room:'d_u'}).length,0);
  // 방을 꺼도 그 모임의 다른 소식은 그대로
  assert.equal(fire({mute:{g_g:true}}).length,1);
  assert.equal(chat({pause:at+1}).length,0);
});
test('신고: 고른 종류와 상관없이 보내고, 일시정지와 만료된 기기는 따름',()=>{
  const report=(p={})=>fire(p,{kinds:['report'],group:'',activity:null});
  assert.equal(report({allow:[]})[0].kind,'report');
  assert.equal(report({preview:true})[0].title,'확인할 신고가 있어요');
  assert.equal(report({pause:at+1}).length,0);
  assert.equal(report({updated:1}).length,0);
});

/* 화면 쪽(alerts.js · sw.js): 브라우저 없이 필요한 전역만 가짜로 넣어 파일을 그대로 돌린다. 에뮬레이터에서는 기기 알림이 연결되지 않아(real()) 서버로 나가는 설정은 여기서만 본다 */
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const later=(f,ms)=>{const t=setTimeout(f,ms);t.unref();return t;};
const until=async f=>{for(let i=0;i<300;i++){if(await f())return;await new Promise(r=>setTimeout(r,10));}assert.fail('기다리던 일이 일어나지 않음: '+f);};
const OLD=['invite','friend','request','notice','poll','rsvp','plan','book','prep','money','dues','feed','share','gift','dates','events','bookings','tasks','deadline'];
const OLD_MAIN=['invite','request','notice','poll','money','dues','gift','dates','events','bookings','tasks','deadline'];
const roomKey=(room,id)=>createHash('sha256').update(room+'|'+id).digest('hex').slice(0,24); // functions/notifications.js 의 digest 와 같은 식
function page({saved,native=false,oldApp=false,rooms,hash='',tapped=null,groups=[]}={}){
  const store=new Map(saved?[['alerts-v1:me',JSON.stringify(saved)]]:[]);
  const log={server:[],rooms:[],center:0,listen:{},sw:null,native:{},closed:[],notes:[]};
  const el=()=>({hidden:false,setAttribute(){},classList:{toggle(){}}});
  const NAT={TripAlerts:{status:async()=>({granted:true}),registration:async()=>({token:'t'.repeat(30)}),sync:async()=>{},
    opened:async()=>tapped||{tapped:false},addListener:(k,f)=>{log.native[k]=f;},...(oldApp?{}:{clear:async x=>{log.closed.push(x.key);}})}};
  const g={console,URL,Response,TextEncoder,Intl,crypto:webcrypto,setTimeout:later,clearTimeout,isSecureContext:true,
    IS_NATIVE:native,NAT,MODE:'live',EMU:false,SW_OK:!native,STORE:'x',APP_NAME:'우리 모임',FIREBASE_SDK:'none:',myUid:()=>'me',
    loadLS:(k,d)=>store.has(k)?JSON.parse(store.get(k)):d,saveLS:(k,v)=>store.set(k,JSON.stringify(v)),delLS:k=>store.delete(k),
    toast(){},icon:()=>'',gWord:()=>'모임',esc:x=>x,fnv:x=>x,isArchived:x=>!!x.보관,groupById:id=>groups.find(x=>x.id===id),canManage:()=>false,modulesOf:()=>[],hasMod:()=>false,pd:()=>null,
    kindOf:()=>'trip',validArt:()=>'',shownInvs:()=>[],circlesAsked:()=>[],refreshPending(){},refreshCircleCounts(){},sheetShell:()=>'',
    openOverlay:()=>{log.center++;return {isConnected:true,addEventListener(){},querySelector:()=>({})};},morphInner(){},
    $:el,$$:()=>[],overlays:[],S:{landed:true,data:{여행:groups}},FR:{reqs:[],inbox:[],pending:{}},
    FB:{db:{},F:{doc:(...a)=>a.slice(1).join('/'),FieldPath:class{constructor(...p){this.p=p;}},serverTimestamp:()=>0,deleteField:()=>0,updateDoc:async()=>{},setDoc:async(ref,data)=>{log.server.push(data);}}},
    TripPortrait:{icon:async()=>''},document:{hidden:false,addEventListener(){}},Notification:{permission:'granted'},addEventListener:(k,f)=>{log.listen[k]=f;},
    location:{hash,pathname:'/',search:''},history:{state:null,replaceState(){}},
    navigator:{serviceWorker:{ready:new Promise(()=>{}),addEventListener:(k,f)=>{log.sw=f;},
      getRegistration:async()=>({getNotifications:async({tag}={})=>log.notes.filter(n=>!tag||n.tag===tag)})}},
    caches:{open:async()=>({put:async()=>{}}),delete:async()=>{}}};
  if(rooms) g.TripChat={roomKeys:async()=>rooms,viewing:()=>g.watching||'',openKey:k=>{log.rooms.push(k);return true;}};
  g.window=g;
  vm.runInNewContext(read('alerts.js'),g);
  return {g,log,A:g.TripAlerts,prefs:()=>JSON.parse(store.get('alerts-v1:me')||'null'),store};
}
const DEV='0123456789abcdef0123456789abcdef';
test('화면: 대화가 없던 설정은 전체와 중요만이었을 때 한 번만 대화를 켬',async()=>{
  for(const [mode,enabled,on] of [['all',OLD,true],['main',OLD_MAIN,true],['custom',[...OLD].reverse(),true],['custom',OLD.slice(1),false],['custom',['feed'],false],['off',[],false]]){
    const {A,prefs}=page({saved:{mode,enabled}});
    assert.equal(A.enabled('chat'),on,mode+enabled.length);
    assert.equal(prefs().chatSet,true);
    assert.deepEqual(prefs().enabled,on?[...enabled,'chat']:enabled);
  }
  // 옮긴 뒤 대화만 끈 것은 예전의 전체와 같은 모양이어도 다시 켜지 않음
  assert.equal(page({saved:{mode:'custom',enabled:OLD,chatSet:true}}).A.enabled('chat'),false);
  // 끄기는 끈 채로, 다시 켤 때의 목록에만 더함
  const off=page({saved:{mode:'off',enabled:OLD}});
  assert.equal(off.A.enabled('chat'),false);
  assert.ok(off.prefs().enabled.includes('chat'));
  // 처음 쓰는 기기는 켜져 있고, 저장한 것이 없으면 여기서 저장하지 않음
  const fresh=page();
  assert.equal(fresh.A.enabled('chat'),true);
  assert.equal(fresh.prefs(),null);
});
test('화면: 모임별 끄기와 중요만이 대화에도 적용',()=>{
  const {A}=page({saved:{mode:'all',enabled:OLD,groups:{a:'off',b:'main'}}});
  assert.equal(A.enabled('chat','a'),false);
  assert.equal(A.enabled('chat','b'),true);
  assert.equal(A.enabled('feed','b'),false);
});
test('화면: 방마다 끄기는 이 기기에 남고 다른 설정과 섞이지 않음',async()=>{
  const {A,prefs}=page({saved:{mode:'main',enabled:OLD_MAIN}});
  assert.equal(A.muted('g_a'),false);
  assert.equal(await A.mute('g_a',true),true);
  assert.equal(await A.mute('d_b',true),true);
  assert.deepEqual(prefs().mute,{g_a:true,d_b:true});
  assert.equal(A.muted('g_a'),true);
  assert.equal(A.enabled('chat','a'),true); // 방 끄기는 muted 로만 봄
  assert.equal(await A.mute('g_a',false),true);
  assert.deepEqual(prefs().mute,{d_b:true});
  assert.equal(await A.mute('',true),false);
  assert.equal(page({saved:prefs()}).A.muted('d_b'),true); // 다시 열어도
});
test('화면: 연결된 기기는 옮긴 대화와 방마다 끄기가 서버의 기기 칸에 남음',async()=>{
  const {A,log}=page({native:true,saved:{mode:'all',enabled:OLD,device:DEV,since:1,groups:{a:'main'}},groups:[{id:'a'},{id:'b',보관:true}]});
  const last=()=>JSON.parse(JSON.stringify(log.server.at(-1)?.devices[DEV]||null));
  await until(()=>last());
  assert.ok(last().allow.includes('chat'));
  assert.ok(last().groups.a.includes('chat'));
  assert.deepEqual(last().groups.b,[]);
  assert.deepEqual(last().mute,{});
  await A.mute('g_a',true);
  await until(()=>last().mute.g_a===true);
  // 서버의 판단까지 이어 봄
  const push=(room,group='')=>deliveries({devices:{[DEV]:{...last(),token:'a'.repeat(30),updated:at}},kinds:['chat'],group,room,activity:null,now:at,at}).length;
  assert.equal(push('g_a','a'),0);
  assert.equal(push('c_a'),1);
  await A.mute('g_a',false);
  await until(()=>!last().mute.g_a);
  assert.equal(push('g_a','a'),1);
});
test('화면: 누른 알림의 key 로 방을 찾고, 없으면 알림함',async()=>{
  const saved={mode:'all',enabled:OLD,device:DEV,since:1}, rooms=['g_a','c_b','d_c'];
  const one=page({saved,rooms});
  one.log.sw({data:{type:'open-alerts',key:roomKey('c_b',DEV)}});
  await until(()=>one.log.rooms.length);
  assert.deepEqual(one.log.rooms,['c_b']);
  assert.equal(one.log.center,0);
  for(const key of [roomKey('g_x',DEV),roomKey('g_a','f'.repeat(32)),'test','',undefined]){
    const p=page({saved,rooms});
    p.log.sw({data:{type:'open-alerts',key}});
    await until(()=>p.log.center===1);
    assert.deepEqual(p.log.rooms,[]);
  }
  // chat.js 를 못 받은 화면
  const none=page({saved});
  none.log.sw({data:{type:'open-alerts',key:roomKey('g_a',DEV)}});
  await until(()=>none.log.center===1);
  // 창이 없던 때(주소)와 안드로이드의 이벤트
  const cold=page({saved,rooms,hash:'#alerts='+roomKey('d_c',DEV)});
  await until(()=>cold.log.rooms.length);
  assert.deepEqual(cold.log.rooms,['d_c']);
  const plain=page({saved,rooms,hash:'#alerts'});
  await until(()=>plain.log.center===1);
  const app=page({saved,rooms,native:true,tapped:{tapped:true}});
  await until(()=>app.log.center===1); // 예전 앱은 key 를 주지 않음
  app.log.native.openAlerts({key:roomKey('g_a',DEV)});
  await until(()=>app.log.rooms.length);
  assert.deepEqual(app.log.rooms,['g_a']);
});
test('화면: 그 방의 떠 있는 알림만 닫고, 보고 있는 방이면 뜬 직후에 닫음',async()=>{
  const {A,g,log}=page({saved:{mode:'all',enabled:OLD,device:DEV,since:1},rooms:[]});
  const note=room=>{const n={tag:roomKey(room,DEV),closed:false,close(){n.closed=true;}};log.notes.push(n);return n;};
  const a=note('g_a'), b=note('g_b');
  await A.clear('g_a');
  assert.deepEqual([a.closed,b.closed],[true,false]);
  g.watching='g_a';
  log.sw({data:{type:'alert-shown',key:b.tag}});
  await new Promise(r=>setTimeout(r,60));
  assert.equal(b.closed,false);
  g.watching='g_b';
  log.sw({data:{type:'alert-shown',key:b.tag}});
  await until(()=>b.closed);
  await page().A.clear('g_a'); // 연결하지 않은 기기
});
test('화면: 안드로이드 앱에서는 플러그인으로 그 방의 알림을 닫고, 예전 앱에서는 조용히 넘어감',async()=>{
  const saved={mode:'all',enabled:OLD,device:DEV,since:1}, {A,g,log}=page({saved,native:true,rooms:[]});
  await A.clear('g_a');
  assert.deepEqual(log.closed,[roomKey('g_a',DEV)]);
  // 보고 있는 방의 알림이 뜨면 바로 닫고, 다른 방의 것은 둠
  g.watching='g_b';
  log.native.alertShown({key:roomKey('g_c',DEV)});
  await new Promise(r=>setTimeout(r,60));
  assert.equal(log.closed.length,1);
  log.native.alertShown({key:roomKey('g_b',DEV)});
  await until(()=>log.closed.length===2);
  assert.equal(log.closed[1],roomKey('g_b',DEV));
  await page({saved,native:true,oldApp:true,rooms:[]}).A.clear('g_a');
});
test('화면: 전체와 중요만은 대화만 빠졌으면 지금의 목록을 따르고, 직접 고른 조합은 그대로',()=>{
  const all=page({saved:{mode:'all',enabled:[...OLD],chatSet:true}}).A, main=page({saved:{mode:'main',enabled:[...OLD_MAIN],chatSet:true}}).A, own=page({saved:{mode:'custom',enabled:['feed'],chatSet:true}}).A;
  assert.ok([...OLD,'chat'].every(k=>all.enabled(k)));
  assert.ok([...OLD_MAIN,'chat'].every(k=>main.enabled(k)) && !main.enabled('feed'));
  assert.ok(own.enabled('feed') && !own.enabled('chat') && !own.enabled('invite'));
});
test('화면: 열려 있던 0.1.15 탭에서 끈 종류는 전체나 중요만으로 저장됐어도 되살아나지 않음',async()=>{
  const now=[...OLD,'chat'], noFeed=now.filter(k=>k!=='feed'), only=(A,on)=>assert.deepEqual(now.filter(k=>A.enabled(k)).sort(),[...on].sort());
  only(page({saved:{mode:'all',enabled:noFeed,chatSet:true}}).A,noFeed);
  only(page({saved:{mode:'main',enabled:OLD_MAIN.slice(1),chatSet:true}}).A,OLD_MAIN.slice(1));
  // 두 탭이 같이 떠 있을 때: 예전 탭의 저장이 storage 이벤트로 온다
  const {A,g,log,store,prefs}=page({saved:{mode:'all',enabled:now,chatSet:true}});
  only(A,now);
  store.set('alerts-v1:me',JSON.stringify({...prefs(),enabled:noFeed}));
  log.listen.storage({key:g.STORE+':alerts-v1:me'});
  only(A,noFeed);
  // 그 뒤에 저장하는 값도 전체가 아니라 직접 고른 조합
  await A.mute('g_a',true);
  assert.equal(prefs().mode,'custom');
  assert.deepEqual(prefs().enabled,noFeed);
});
function worker({preview=true,windows=[],pause=0}={}){
  const on={}, out={shown:[],opened:[]};
  const state=()=>new Response(JSON.stringify({device:DEV,preview,pause,quiet:false,photos:{}}));
  const g={console,URL,Response,Request,fetch,setTimeout:later,clearTimeout,caches:{open:async()=>({match:async()=>state()}),match:async()=>state()},
    TripPortrait:{samples:[],kinds:[],icon:async k=>'icons/alerts/'+k+'.png'},importScripts(){},location:new URL('https://app.example/sw.js'),
    clients:{matchAll:async()=>windows,openWindow:async u=>{out.opened.push(u);}},registration:{showNotification:async(t,o)=>{out.shown.push(o);}},
    addEventListener:(k,f)=>{on[k]=f;}};
  g.self=g;
  vm.runInNewContext(read('sw.js'),g);
  const fire=async(k,e)=>{let p;on[k]({...e,waitUntil:x=>{p=x;}});await p;};
  return {out,push:data=>fire('push',{data:{json:()=>({data})}}),click:n=>fire('notificationclick',{notification:{close(){},...n}})};
}
const tab=(x={})=>{const w={url:'https://app.example/?a',visibilityState:'visible',focused:true,got:[],focus:async()=>{},postMessage:m=>w.got.push(JSON.parse(JSON.stringify(m))),...x};return w;};
test('서비스 워커: 대화 푸시는 앱을 보고 있어도 늘 띄우고 창에 알림',async()=>{
  const key=roomKey('g_a',DEV), chat={type:'trip',device:DEV,key,title:'새 메시지가 있어요',kind:'chat'};
  const away=worker();
  await away.push(chat);
  assert.equal(away.out.shown[0].tag,key);
  assert.equal(away.out.shown[0].renotify,true);
  assert.equal(away.out.shown[0].body,'새 메시지가 있어요');
  assert.equal(away.out.shown[0].icon,'icons/alerts/chat.png');
  const w=tab(), hidden=tab({visibilityState:'hidden',focused:false}), other=tab({url:'https://app.example/other.html'});
  const here=worker({windows:[hidden,w,other]});
  await here.push(chat);
  assert.equal(here.out.shown.length,1);
  assert.equal(here.out.shown[0].silent,true);
  assert.equal(here.out.shown[0].renotify,undefined);
  assert.deepEqual(w.got,[{type:'alert-shown',key}]);
  assert.deepEqual([hidden.got,other.got],[[],[]]);
  // 보이지만 초점이 없는 창(옆 모니터)은 소리를 내고, 방을 보고 있으면 닫을 수 있게 알려 줌
  const side=tab({focused:false}), beside=worker({windows:[side]});
  await beside.push(chat);
  assert.equal(beside.out.shown[0].renotify,true);
  assert.equal(side.got.length,1);
  // 다른 종류는 예전 그대로
  const feed=worker({windows:[tab()]});
  await feed.push({...chat,kind:'feed',title:'피드에 새 소식이 있어요'});
  assert.deepEqual([feed.out.shown[0].renotify,feed.out.shown[0].silent],[undefined,undefined]);
  // key 가 없으면 renotify 를 쓰지 않음(빈 tag 와 같이 쓰면 TypeError)
  const bare=worker();
  await bare.push({...chat,key:undefined});
  assert.equal(bare.out.shown[0].renotify,undefined);
});
test('서비스 워커: 누르면 대화의 tag 만 창에 넘김',async()=>{
  const key=roomKey('g_a',DEV), w=tab(), one=worker({windows:[w]});
  await one.click({tag:key,data:{trip:true,chat:true}});
  await one.click({tag:key,data:{trip:true,chat:false}});
  await one.click({tag:'test',data:{trip:true}}); // 0.1.15 가 띄운 알림과 테스트 알림
  assert.deepEqual(w.got,[{type:'open-alerts',key},{type:'open-alerts',key:''},{type:'open-alerts',key:''}]);
  const cold=worker();
  await cold.click({tag:key,data:{trip:true,chat:true}});
  await cold.click({tag:key,data:{trip:true}});
  assert.deepEqual(cold.out.opened,['https://app.example/#alerts='+key,'https://app.example/#alerts']);
  // 내용을 숨긴 기기: 종류가 오지 않으니 대화일 수 있다고 보고 key 를 넘김
  const hush=worker({preview:false});
  await hush.push({type:'trip',device:DEV,key,title:'새 알림이 있어요'});
  assert.equal(hush.out.shown[0].data.chat,true);
  assert.equal(hush.out.shown[0].icon,'icons/icon-192.png');
});
test('알림 그림은 종류마다 하나씩 있음',()=>{
  const g={};g.globalThis=g;vm.runInNewContext(read('alert-art.js'),g);
  assert.deepEqual([...g.TripPortrait.kinds].sort(),[...OLD,'chat'].sort());
  for(const k of g.TripPortrait.kinds) assert.equal(readFileSync(new URL('../icons/alerts/'+k+'.png',import.meta.url)).toString('latin1',1,4),'PNG',k);
});
