/* 우리 모임 · 모임별 소식과 기기의 예약 알림 */
(() => {
  'use strict';

  // 모임 문서의 활동 요약과 이미 받은 초대·일정만 사용한다. 다른 모임의 행을 전부 구독하지 않는다.
  const types = {
    invite:['초대','모임과 그룹에 초대받을 때','invite'], friend:['친구','친구 요청과 수락','users'],
    chat:['대화','모임, 그룹, 친구의 새 메시지','comment'],
    request:['참여 신청','운영진이 확인할 신청','user-plus'], notice:['공지','새 공지와 변경','megaphone'],
    poll:['투표','새 투표와 응답','vote'], rsvp:['참석','참석 응답 변경','user-check'],
    plan:['일정','장소와 시간 변경','calendar'], book:['예약','숙소, 교통, 투어','ticket'],
    prep:['준비','할 일과 담당 변경','check-square'], money:['정산','비용과 송금 변경','wallet'],
    dues:['회비','입금과 지출 기록','coins'], feed:['피드','새 글과 댓글','image'],
    share:['공유함','새 자료와 수정','box'], gift:['선물','AI 잔액 선물','gift'],
    dates:['모임 시작','시작일이 있는 모임','calendar'], events:['일정 시작','시간이 정해진 일정','clock'],
    bookings:['출발과 예약','교통, 숙소, 투어','ticket'], tasks:['내 할 일 마감','나에게 배정된 일과 각자 준비물','check-square'],
    deadline:['투표 마감','아직 응답하지 않은 투표','reminder']
  };
  const modes = {all:'전체', main:'중요만', off:'끄기'};
  const timeTypes = ['dates','events','bookings','tasks','deadline'];
  const all = Object.keys(types), major = ['invite','chat','request','notice','poll','money','dues','gift',...timeTypes];
  const sections = [['초대와 참여',['invite','friend','chat','request','notice','poll','rsvp']],['모임 활동',['plan','book','prep','money','dues','feed','share','gift']],['미리 알림',timeTypes]];
  const native = IS_NATIVE && NAT.TripAlerts;
  const bucket = () => MODE === 'demo' ? 'demo' : myUid();
  const prefKey = id => `alerts-v1:${id}`;
  const defaults = () => ({mode:'all',enabled:[...all],groups:{},quiet:false,from:'22:00',to:'08:00',pause:0,
    preview:true,device:'',lead:30,depart:120,day:'09:00',eve:1,read:{},notes:[],mute:{},chatSet:true});
  // 0.1.15까지의 설정에는 대화가 없다. 그때의 전체와 중요만에만 더하고 직접 고른 조합은 그대로 둔다.
  const withChat = list => [all,major].some(set=>{
    const old=set.filter(k=>k!=='chat');
    return old.length===list.length && old.every(k=>list.includes(k));
  }) ? [...list,'chat'] : list;
  const allowed = (p,k,gid) => {
    if (p.mode==='off' || !p.enabled.includes(k)) return false;
    const level = gid && Object.hasOwn(p.groups,gid) ? p.groups[gid] : '';
    return level!=='off' && (level!=='main'||major.includes(k));
  };
  const mm = s => Number(s.slice(0,2))*60+Number(s.slice(3));
  function quietAt(p, at) {
    if (!p.quiet) return false;
    const d=new Date(at), t=d.getHours()*60+d.getMinutes(), a=mm(p.from), b=mm(p.to);
    return a<b ? t>=a && t<b : t>=a || t<b;
  }
  function local(at) {
    const d=new Date(at);
    return ymd(d)+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
  }
  function dateAt(date, clock) {
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) return 0;
    const d=pd(date);
    if (!d || ymd(d)!==date) return 0;
    d.setHours(Math.floor(mm(clock)/60),mm(clock)%60,0,0);
    return d.getTime();
  }
  let account='', prefs=defaults(), active=null, scheduleTimer=0, pendingOpen=false, pendingKey='', known=false;
  let denied=false, delivery='', lastArm='', lastDevice='', clockTimer=0, priorTick=Date.now();
  const persistSettings=()=>{
    if (!account || account!==bucket()) return;
    saveLS(prefKey(account),prefs);
    if(!loadLS(prefKey(account),null)) toast('이 기기에 설정을 저장하지 못했어요.',{type:'error'});
  };
  function readSettings(id) {
    const saved=loadLS(prefKey(id),{}), p={...defaults(),...saved};
    if (!Array.isArray(p.enabled) || !p.groups || !p.read || !Array.isArray(p.notes)) return defaults();
    // 0.1.14까지는 기기 알림을 한 번이라도 연결해야 내용 표시를 고를 수 있었다.
    // 연결 전 자동 저장된 옛 기본값만 갱신하고, 끊었던 기기의 선택도 그대로 둔다.
    if (!p.device && !p.since && !p.previewSet) p.preview=true;
    if (!p.mute || typeof p.mute!=='object') p.mute={};
    // 한 번만 옮긴다. 기기 알림이 연결돼 있으면 다음 연결 때 pushPolicy가 서버에도 남긴다.
    if (saved.enabled && !saved.chatSet) { p.enabled=withChat(p.enabled);p.chatSet=true;saveLS(prefKey(id),p); }
    // 전체와 중요만은 이름으로 고른 것: 나중에 생긴 종류(chat)만 빠졌으면 지금의 목록을 따른다.
    // 예전부터 있던 종류가 빠졌으면 끈 것이다. 열려 있던 0.1.15 탭은 개수만 세어 하나를 끄고도 전체로 저장한다.
    const set=p.mode==='all'?all:p.mode==='main'?major:null, left=set?set.filter(k=>!p.enabled.includes(k)):[];
    if (left.some(k=>k!=='chat')) p.mode='custom';
    else if (set) p.enabled=[...p.enabled.filter(k=>set.includes(k)),...left];
    return p;
  }
  function bind() {
    const id=bucket();
    if (!id || FB.wiping) return false;
    if (account!==id) {
      account=id; prefs=readSettings(id); known=false; priorTick=Date.now(); lastArm=lastDevice='';
      if (prefs.device) void reconnect();
    }
    return true;
  }
  const enabled=(k,gid)=>!bind() || allowed(prefs,k,gid);
  const groupNameOf=g=>g.이름 || gWord(g);
  const stamp = (k,gid,id,at)=>JSON.stringify([k,gid,id,at]);
  const presented=new Set();
  function assemble(now=Date.now()) {
    const current=[], future=[], available=S.data.여행.filter(g=>!isArchived(g));
    const add=(k, id, at, title, detail, target, g=null, read=false, planned=false)=>{
      const gid=g?.id || '';
      if (!allowed(prefs,k,gid)) return;
      const key=stamp(k,gid,id,at), next=planned && at>now;
      (next ? future : current).push({key,k,at,title,detail,target,g,planned,unread:!next && !read && !prefs.read[key]});
    };
    if (MODE==='live') {
      for (const r of FR.reqs) add('friend',r.uid,r.at,'친구 요청',`${r.name}님이 친구 요청을 보냈어요`,{friends:true});
      for (const i of FR.inbox) if(!groupById(i.gid)) add('invite',i.gid,i.at,i.groupName||'새 모임',`${i.fromName}님의 모임 초대`,{inv:'ib-'+i.gid});
      for (const i of shownInvs()) add('invite',i.cid,i.at,i.name||'새 그룹','그룹 초대가 도착했어요',{inv:'cib-'+i.cid});
      for (const c of circlesAsked()) add('request','c:'+c.id+':'+waitCount(c),0,c.name,waitText(c),{circle:c.id});
      for (const n of prefs.notes) if(n.at>now-30*86400000 && ['gift','friend'].includes(n.k))
        add(n.k,n.id,n.at,n.k==='gift'?'AI 잔액 선물':'친구가 됐어요',n.text,{friends:true});
    }
    // 한 번 순회해서 모임별 일정만 묶는다.
    const sets=new Map(available.map(g=>[g.여행,{}]));
    for(const tab of ['일정','항공','숙소','투어','준비','투표']) for (const r of S.data[tab]||[]) {
      const group=sets.get(tripOf(r));
      if(group) (group[tab] ||= []).push(r);
    }
    for (const g of available) {
      const gid=g.id, title=groupNameOf(g), rows=sets.get(g.여행);
      if (MODE==='live') {
        if(FR.pending[gid] && canManage(g)) add('request','join'+FR.pending[gid],0,title,`참여 요청 ${FR.pending[gid]}개를 확인해 주세요`,{join:gid},g);
        if (FB.seenLoaded && !FB.fresh.has(gid)) for(const mod of newsMods(g)){
          const at=g.activity?.[mod];
          if(!at || SELF_ACT.has(`${gid}|${mod}`) || !types[mod]) continue;
          const key=stamp(mod,gid,'change',at), read=at<=seenAt(gid,mod);
          if (read && !prefs.read[key] && !presented.has(key)) continue;
          if(!read) presented.add(key);
          add(mod,'change',at,title,`${newsLabel(mod,g)}에 새 소식이 있어요`,{tab:mod},g,read);
        }
      }
      const reminder=(kind,tab,id,at,end,text,seg='')=>{
        if(!(at>0) || at<now-86400000 || end<now-3600000) return;
        add(kind,id,at,title,text,{tab,seg,id},g,false,true);
      };
      const morning = d => dateAt(d,prefs.day);
      if (pd(g.시작일)) reminder('dates','home','start',morning(addDays(g.시작일,-prefs.eve)),morning(g.시작일),`${mdShort(g.시작일)} 모임 시작`);
      if (hasMod(g,'plan')) for(const r of rows.일정||[]) {
        if(isHeld(r)) continue;
        const at=dateAt(r.날짜,r.시간);
        if(at) reminder('events','plan',r.id,at-prefs.lead*60000,at,`${r.시간} ${r.제목||'일정'}`);
      }
      if(hasMod(g,'book')) for (const seg of ['항공','숙소','투어']) for (const r of rows[seg]||[]){
        const date=seg==='숙소'?r.체크인:r.날짜;
        const time=seg==='항공'?r.출발시각:seg==='투어'?r.시간:'';
        const at=dateAt(date,time);
        const title=bookTitle(seg,r)||LABEL[seg];
        const text=[at?time:'',title,seg==='숙소'?'체크인':seg==='항공'?(modeOf(r).go||'출발'):''].filter(Boolean).join(' ');
        reminder('bookings','book',r.id,at?at-prefs.depart*60000:morning(date),at||morning(date),text,seg);
        if(seg==='항공' && modeOf(r).end){
          const d=dateAt(arrDay(r)||date,r.도착시각);
          if(d) reminder('bookings','book',r.id+'-end',d-prefs.depart*60000,d,`${r.도착시각} ${title} ${modeOf(r).end}`,seg);
        }
      }
      if(hasMod(g,'prep') && rows.준비?.length) {
        const heads=rows.준비.filter(isGroupHead).map(head=>({head,name:groupName(head)}));
        for (const r of myPendingTodos(g,rows.준비.filter(r=>!isGroupHead(r)),heads)) {
          const at=morning(r.기한);
          if(at) reminder('tasks','prep',r.id,at,dateAt(r.기한,'23:59'),`${mdShort(r.기한)}까지 · ${r.할일||'내 할 일'}`);
        }
      }
      if(hasMod(g,'poll')) for(const r of rows.투표||[]) {
        const d=pollDeadline(r);
        if(d && pollOpenNow(r) && !myVotes(r).length) reminder('deadline','poll',r.id,d-prefs.lead*60000,d,`투표 마감 · ${r.질문||'응답해 주세요'}`);
      }
    }
    current.sort((a,b)=>b.at-a.at);
    future.sort((a,b)=>a.at-b.at);
    return {current,future,unread:current.filter(x=>x.unread)};
  }


  // 기기용 푸시는 명시적으로 켰을 때만 등록한다. 예약에는 날짜와 일반 문구만 저장한다.
  let syncVersion=0, remoteToken='', permissionBusy=false, deviceTimer=0;
  const real=()=>MODE==='live' && !EMU && !!myUid();
  const newID=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
  const canDevice=()=>!!native || (typeof Notification!=='undefined' && window.isSecureContext && ('serviceWorker' in navigator || typeof Notification==='function'));
  function planLabel(k) {
    return {dates:'모임이 다가와요',events:'곧 시작하는 일정이 있어요',bookings:'다가오는 예약을 확인해 주세요',tasks:'오늘까지 해야 할 일이 있어요',deadline:'투표 마감이 다가와요'}[k];
  }
  // 1개 모임당 하나의 작은 사진만 보관하고 설정 해제와 탈퇴 시 지운다.
  const portraits=new Map();
  const profile=g=>validArt(g?.feedPhoto,'feedPhoto')||validArt(g?.coverPhoto,'coverPhoto')||kindOf(g);
  function artId(g){
    if(!g)return '';
    const src=profile(g);
    return src.startsWith('data:')?portraits.get(src)?.id||'':src;
  }
  function updatePhotos(allowed){
    const needed=new Set();
    if(allowed)for(const g of S.data.여행){
      if(isArchived(g)||prefs.groups[g.id]==='off')continue;
      const src=profile(g);
      if(src.startsWith('data:'))needed.add(src);
    }
    for(const src of portraits.keys())if(!needed.has(src))portraits.delete(src);
    const result={};
    for(const src of needed){
      if(!portraits.has(src)){
        const entry={};
        portraits.set(src,entry);
        TripPortrait.upload(src).then(data=>{
          if(portraits.get(src)!==entry)return;
          Object.assign(entry,data);
          queue();
        }).catch(()=>{});
      }
      const photo=portraits.get(src);
      if(photo?.id)result[photo.id]=photo.small;
    }
    return result;
  }
  async function notifyWeb(title,tag,kind='',group=null) {
    const device=prefs.device, preview=prefs.preview;
    const art=preview && timeTypes.includes(kind)?await TripPortrait.icon(kind,artId(group),updatePhotos(true)):'icons/icon-192.png';
    if(!device||device!==prefs.device||preview!==prefs.preview)return;
    const opt={body:title,tag,icon:art,badge:'icons/badge.png',data:{trip:true}};
    if(SW_OK) {
      const reg=await navigator.serviceWorker.getRegistration();
      if(reg?.active && reg.showNotification) return reg.showNotification(APP_NAME,opt);
    }
    const note=new Notification(APP_NAME,opt);
    note.onclick=()=>{ window.focus();note.close();OPEN(); };
  }
  const deviceRef=uid=>FB.F.doc(FB.db,'users',uid,'private','notify');
  function unlink(id,uid) {
    if(!id || !real() || !uid || uid!==myUid()) return;
    FB.F.updateDoc(deviceRef(uid),new FB.F.FieldPath('devices',id),FB.F.deleteField()).catch(()=>{});
  }
  function pushPolicy() {
    const list=gid=>all.filter(k=>!timeTypes.includes(k)&&allowed(prefs,k,gid));
    const groups=Object.fromEntries(S.data.여행.filter(g=>isArchived(g)||prefs.groups[g.id]).map(g=>[g.id,isArchived(g)?[]:list(g.id)]));
    return {allow:list(''),groups,mute:prefs.mute,preview:prefs.preview,quiet:prefs.quiet,from:prefs.from,to:prefs.to,
      zone:Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Seoul',pause:prefs.pause};
  }
  async function applyDevice(model) {
    const id=prefs.device, uid=account, policy=pushPolicy();
    const photos=updatePhotos(id && prefs.mode!=='off' && prefs.preview);
    const jobs=model.future.filter(r=>r.at>prefs.pause && !quietAt(prefs,r.at)).slice(0,64)
      .map(r=>({local:local(r.at),kind:r.k,art:prefs.preview?artId(r.g):'',label:planLabel(r.k),key:'a'+fnv(r.key)}));
    const state={photos,device:prefs.mode==='off'?'':id,quiet:prefs.quiet,from:mm(prefs.from),to:mm(prefs.to),preview:prefs.preview,pause:prefs.pause};
    const arm=JSON.stringify([state,native?jobs:[]]);
    if(lastArm!==arm) {
      lastArm=arm;
      try {
        if(native) await native.sync({...state,jobs});
        else if(SW_OK && window.caches) {
          const c=await caches.open('uritrip-alerts');
          await c.put('/__alert_state',new Response(JSON.stringify(state)));
        }
      } catch {
        if(account===uid && id===prefs.device) { lastArm=''; delivery='기기 설정을 반영하지 못했어요.';draw(); }
      }
    }
    if(!id || account!==uid || prefs.device!==id || !remoteToken || !real()) return;
    const sig=JSON.stringify([id,policy]);
    if(lastDevice===sig) return;
    lastDevice=sig;
    const v=++syncVersion;
    try {
      const data={...policy,token:remoteToken,updated:FB.F.serverTimestamp(),since:prefs.since||Date.now()};
      await FB.F.setDoc(deviceRef(uid),{devices:{[id]:data}},{mergeFields:[new FB.F.FieldPath('devices',id)]});
      if(v===syncVersion) {delivery='';draw();}
    } catch {
      if(v===syncVersion) {lastDevice='';delivery='새 소식 알림 설정을 동기화하지 못했어요.';draw();}
    }
  }
  // 대화방마다 끄기. 방 열쇠는 g_<모임>, c_<그룹>, d_<상대>. 서버의 푸시 key와 같은 식으로 방을 찾는다.
  const muted=room=>bind() && prefs.mute[room]===true;
  async function mute(room,on) {
    if(!room || !bind()) return false;
    const next={...prefs.mute};
    if(on) next[room]=true;else delete next[room];
    prefs.mute=next;
    persistSettings();
    if(prefs.device) {clearTimeout(deviceTimer);void applyDevice(assemble());}
    return (loadLS(prefKey(account),{}).mute?.[room]===true)===!!on;
  }
  const roomTag=async (room,id)=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(room+'|'+id)))]
    .map(x=>x.toString(16).padStart(2,'0')).join('').slice(0,24);
  async function clear(room) {
    if((!native && !SW_OK) || !room || !bind() || !prefs.device) return;
    try {
      const tag=await roomTag(room,prefs.device);
      if(native) { await native.clear({key:tag});return; }
      const reg=await navigator.serviceWorker.getRegistration();
      for(const n of await reg?.getNotifications({tag})||[]) n.close();
    } catch { /* 떠 있는 알림을 다룰 수 없는 브라우저, clear가 없는 예전 앱 */ }
  }
  // 보고 있는 방의 알림은 서비스 워커나 앱이 띄운 직후 닫는다.
  async function shown(key) {
    const room=window.TripChat?.viewing?.();
    if(room && prefs.device && await roomTag(room,prefs.device)===key) void clear(room);
  }
  // 누른 알림이 대화면 그 방을, 아니면 알림함을 연다.
  async function openRoom(key) {
    const uid=account, id=prefs.device;
    try {
      for(const room of id && await window.TripChat?.roomKeys?.()||[])
        if(await roomTag(room,id)===key) {
          if(account!==uid || pendingKey) return;
          if(window.TripChat.openKey(room)) return;
          break;
        }
    } catch { /* 방을 못 찾으면 알림함 */ }
    if(account===uid && !pendingKey) OPEN();
  }
  let registeredAt=0;
  async function registration(id) {
    if(!real()) return;
    if(remoteToken && Date.now()-registeredAt<3600000 && !delivery)return;
    const owner=account;
    delivery='기기 알림을 연결하고 있어요.';draw();
    try {
      let token;
      if(native) token=(await Promise.race([native.registration(),new Promise((_,reject)=>setTimeout(reject,18000))])).token;
      else {
        if(!SW_OK || !('PushManager' in window)) throw Error();
        const api=await import(`${FIREBASE_SDK}/firebase-messaging.js`);
        const reg=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(reject,15000))]);
        const msg=api.getMessaging(FB.auth.app);
        token=await api.getToken(msg,{serviceWorkerRegistration:reg});
      }
      if(prefs.device!==id || account!==owner || !real()) return;
      if(!token) throw Error();
      remoteToken=token;registeredAt=Date.now();
      lastDevice='';
      await applyDevice(assemble());
    } catch {
      if(prefs.device===id && account===owner) {delivery='새 소식 푸시 연결이 안 됐어요. 다시 연결해 주세요.';draw();}
    }
  }
  async function reconnect() {
    const id=prefs.device;
    if(!id) return;
    try {
      const granted=native ? (await native.status()).granted : window.Notification?.permission==='granted';
      if(prefs.device!==id) return;
      if(!granted) { denied=true;disconnect();refresh();draw();return; }
      denied=false; delivery=''; void registration(id);
    } catch { delivery='알림 권한을 확인하지 못했어요.';draw(); }
  }
  function disconnect() {
    const uid=account,id=prefs.device;
    prefs.device=''; lastDevice='';remoteToken='';delivery='';syncVersion++;
    if(!id) return;
    persistSettings(); unlink(id,uid);
    void applyDevice({future:[]});
    if(!native && SW_OK) navigator.serviceWorker.getRegistration().then(async r=>{
      for(const n of await r?.getNotifications()||[]) if(n.data?.trip) n.close();
    }).catch(()=>{});
  }
  async function toggleDevice() {
    if(permissionBusy) return;
    if(prefs.device) {disconnect();refresh();draw();return;}
    const uid=account;
    permissionBusy=true;
    try {
      const granted=native ? (await native.ask()).granted : await Notification.requestPermission()==='granted';
      if(account!==uid || !bind()) return;
      denied=!granted;
      if(!granted) return;
      prefs.device=newID(); prefs.since=Date.now();
      if(prefs.mode==='off') preset('main'); else changed();
      void registration(prefs.device);
    } catch { denied=true; }
    finally { permissionBusy=false;draw(); }
  }
  async function testDevice() {
    try {
      if(native) await native.test();
      else await notifyWeb('알림이 잘 도착했어요. 눌러서 알림함을 열어 보세요.','test');
      toast('테스트 알림을 보냈어요.');
    } catch {toast('알림 권한을 확인해 주세요.',{type:'error'});}
  }
  function tick(model) {
    const now=Date.now(), before=priorTick, uid=account;priorTick=now;
    if(known && prefs.device && !native && !quietAt(prefs,now) && now>=prefs.pause){
      const due=model.unread.filter(r=>r.planned && r.at>before && r.at>now-1800000 && r.at>=prefs.pause && !quietAt(prefs,r.at));
      if(due.length) void notifyWeb(prefs.preview?planLabel(due[0].k):'새 알림이 있어요','reminder-'+due[0].at,due.length===1?due[0].k:'',due.length===1?due[0].g:null).catch(()=>{});
    }
    known=true;
    clearTimeout(clockTimer);
    const next=Math.min(model.future[0]?.at||Infinity,prefs.pause>now?prefs.pause:Infinity,now+60000);
    clockTimer=setTimeout(refresh,Math.max(500,next-now+100));
    clearTimeout(deviceTimer);
    if(prefs.device) deviceTimer=setTimeout(()=>{if(uid===account && bucket()===uid) void applyDevice(model);},150);
  }
  function drop() {
    const uid=account;
    presented.clear();portraits.clear();
    disconnect();
    if(uid) delLS(prefKey(uid));
    account='';prefs=defaults();syncVersion++;lastArm='';pendingOpen=false;pendingKey='';active=null;known=false;denied=false;
    clearTimeout(clockTimer);clearTimeout(deviceTimer);clearTimeout(scheduleTimer);
    if(native) void native.sync({device:'',jobs:[]}).catch(()=>{});
    else if(SW_OK && window.caches) void caches.delete('uritrip-alerts').catch(()=>{});
  }
  function remember(k,id,at,text) {
    if(!bind() || !allowed(prefs,k))return;
    prefs.notes=[{k,id,at,text},...prefs.notes.filter(n=>n.id!==id||n.at!==at)].slice(0,30);
    persistSettings();queue();
  }


  let filter='all', limit=45, lastSig='';
  const todayKey=(at,now)=>!at?'기다리는 요청':ymd(new Date(at))===ymd(new Date(now))?'오늘':
    ymd(new Date(at))===addDays(ymd(new Date(now)),-1)?'어제':mdShort(ymd(new Date(at)));
  function mark(items) {
    const now=Date.now();
    for (const r of items) {
      prefs.read[r.key]=now;
      if(r.g && !r.planned && r.target.tab) markSeen(r.g,r.target.tab);
    }
    prefs.read=Object.fromEntries(Object.entries(prefs.read).sort((a,b)=>b[1]-a[1]).slice(0,500));
    persistSettings(); render(); refresh();
  }
  function jump(row) {
    const {target:t,g}=row;
    if(t.friends) {openFriends();return;}
    if(t.inv){
      if (!S.hub || S.circle) showHub();
      const card=$$('#view .inv-card').find(x=>x.dataset.key===t.inv);
      if(card){card.scrollIntoView({block:'center'});card.querySelector('button')?.focus({preventScroll:true});}
      else openFriends();
      return;
    }
    if(t.circle){showCircle(t.circle);return;}
    if(!g || !groupById(g.id)){toast('이 모임을 더 이상 볼 수 없어요.');return;}
    if(t.join){openJoinMode(t.join);return;}
    if(t.seg) S.seg=t.seg;
    if(t.tab==='feed') FEED_MODE='posts';
    openGroup(g.여행,{tab:t.tab==='feed' ? feedTabs(g)[0]||'home' : t.tab});
    if(!t.id) return;
    const id=t.seg && t.id.endsWith('-end')?t.id.slice(0,-4):t.id;
    if(t.tab==='prep') {
      const task=rowsOf('준비').find(r=>r.id===id);
      if(task) {prepFilter='all';setClosedGroups(closedGroups().filter(n=>n!==groupName(task)));render();}
    }
    const el=$$('#view [data-id],#view [data-key],#view [data-pid]').find(b=>b.dataset.pid===id||b.dataset.id===id||b.dataset.key==='todo-'+id);
    if(el){el.scrollIntoView({block:'center'});(el.matches('button')?el:el.querySelector('button'))?.focus({preventScroll:true});}
  }
  function badge(model) {
    const b=$('#alert-btn'), n=model.unread.length;
    b.hidden=false;
    b.setAttribute('aria-label',n?`알림, 안 읽은 소식 ${n}개`:'알림');
    b.classList.toggle('has-news',n>0);
    b.classList.toggle('paused',prefs.mode==='off'||prefs.pause>Date.now()||quietAt(prefs,Date.now()));
    const dot=$('#alert-count'); dot.hidden=!n;dot.textContent=n>99?'99+':String(n);
  }
  const shortcut = () => `<button class="al-text" data-al="settings">${icon('sliders','sm')}알림 설정</button>`;
  const glyph=(name,tone='')=>`<span class="al-glyph ${tone}">${icon(name)}</span>`;
  const sticker=k=>`<img class="al-sticker" alt="" width="44" height="44" src="icons/alerts/${k}.png">`;
  function centerView(model) {
    const {current,unread,future}=model;
    const now=Date.now(), upcoming=filter==='future', list=upcoming?future:filter==='unread'?unread:current;
    const snoozing=prefs.pause>now, night=quietAt(prefs,now);
    const tabs=[['all','전체',0],['unread','안 읽음',unread.length],['future','예정',future.length]];
    let heading='', lines='';
    for (const [i,r] of list.slice(0,limit).entries()){
      const section=todayKey(r.at,now);
      if (heading!==section) {
        heading=section;
        lines+=`<div class="al-section"><h4>${section}</h4>${!i&&!upcoming&&unread.length?`<button class="al-text" data-al="read">${icon('check','sm')}모두 읽음</button>`:''}</div>`;
      }
      const art=r.g?`<span class="al-profile">${groupArt(r.g,true)}${sticker(r.k)}</span>`:sticker(r.k);
      const time=r.at?(upcoming?local(r.at).slice(-5):ago(r.at)):'';
      const silent=upcoming && (r.at<prefs.pause || quietAt(prefs,r.at));
      lines+=`<button class="al-line${r.unread?' fresh':''}" data-kind="${r.k}" data-al="view" data-index="${i}" data-key="${esc(r.key)}">
        ${art}<span class="al-body"><span class="al-meta"><span>${types[r.k][0]}</span>${time?`<small>${esc(time)}</small>`:''}
        ${r.unread?'<i class="al-new" aria-label="안 읽음"></i>':''}</span>
        <span class="al-top"><b>${esc(r.title)}</b></span>
        <span class="al-detail">${esc(r.detail)}</span>${silent?`<span class="al-silent">${icon('moon','sm')}방해 금지 중</span>`:''}</span></button>`;
    }
    let empty='';
    if(!list.length){
      const [title,desc]=prefs.mode==='off'?['알림을 꺼 두었어요','원하는 소식만 다시 켤 수 있어요.']:
        upcoming?['예정된 알림이 없어요','모임에 일정을 넣거나 할 일에 기한을 정하면 여기에 보여요.']:
        filter==='unread'?['모두 읽었어요','새 소식이 오면 종에 숫자가 표시돼요.']:['아직 새 소식이 없어요','모임 초대와 공지, 일정 변경을 여기서 확인할 수 있어요.'];
      empty=`<div class="al-empty"><span class="al-blank">${icon(prefs.mode==='off'?'moon':upcoming?'reminder':filter==='unread'?'check-square':'inbox')}</span><b>${title}</b><p>${desc}</p>
        ${!upcoming && future.length ? `<button class="btn primary" data-al="future">예정된 알림 ${future.length}개 보기</button>`:shortcut()}</div>`;
    }
    return `<div class="al-tabs" role="group" aria-label="알림 보기">${tabs.map(([key,t,n])=>`<button data-al="${key}" aria-pressed="${filter===key}">${t}${n?`<b>${n}</b>`:''}</button>`).join('')}</div>
      ${prefs.mode!=='off' && (night||snoozing)?`<button class="al-snooze" data-al="${snoozing?'pause':'settings'}">${icon('moon','sm')}${snoozing?`${local(prefs.pause).slice(-5)}까지 일시정지 · 해제`:`${prefs.to}까지 방해 금지`}</button>`:''}
      ${upcoming&&list.length?`<p class="al-hint">이 기기에서 확인한 모임의 알림 예정 시각이에요. ${prefs.device?'':'기기 알림이 꺼져 있어요.'}</p>`:''}
      ${lines}${list.length>limit?`<button class="al-text al-more" data-al="more">알림 더 보기</button>`:''}${empty}`;
  }
  function updateCenter(model,force=false) {
    if(!active?.isConnected) return;
    const html=centerView(model);
    if(!force && html===lastSig)return;
    lastSig=html;
    const box=active.querySelector('.sheet-b');
    morphInner(box,html);
    if(force) box.scrollTop=0;
  }
  function refresh(){
    if(!bind())return;
    const model=assemble();badge(model);tick(model);updateCenter(model);
    if (!S.landed || $('#app').hidden || document.hidden) return;
    if (pendingKey) {const key=pendingKey;pendingKey='';void openRoom(key);}
    else if (pendingOpen && !overlays.length) {pendingOpen=false;open();}
  }
  function queue(){clearTimeout(scheduleTimer);scheduleTimer=setTimeout(refresh,65);}
  function OPEN(key){
    if(/^[a-f0-9]{24}$/.test(key)) pendingKey=key;else pendingOpen=true;
    queue();
  }
  function open(){
    if(!bind()||active?.isConnected)return;
    const uid=account;
    if(real()){void refreshPending();void refreshCircleCounts();}
    filter='all';limit=45;
    const model=assemble();lastSig=centerView(model);
    const ov=active=openOverlay(sheetShell('알림',lastSig,'',shortcut()),{label:'알림',cls:'al-sheet al-center',onClose:()=>{if(active===ov){active=null;lastSig='';}}});
    ov.addEventListener('click',e=>{
      const b=e.target.closest('[data-al]');if(!b||account!==uid)return;
      const action=b.dataset.al, data=assemble();
      if(action==='settings') {settings();return;}
      if(action==='read') {mark(data.unread);toast('알림을 모두 읽었어요.',{symbol:'check'});return;}
      if(action==='pause') {prefs.pause=0;changed();return;}
      if(action==='view'){
        const r=[...data.current,...data.future].find(x=>x.key===b.dataset.key);
        if(!r){refresh();return;}
        if(r.unread) mark([r]);
        closeOverlay();setTimeout(()=>{if(account===uid)jump(r);},330);return;
      }
      if(action==='more')limit+=45;
      else {filter=action;limit=45;}
      updateCenter(data,action!=='more');
    });
  }


  let panel=null;
  function changed() {
    persistSettings();refresh();draw();
    if(prefs.device) {clearTimeout(deviceTimer);void applyDevice(assemble());}
    if(S.landed)render();
  }
  function preset(mode) {
    prefs.mode=mode;
    if(mode!=='off')prefs.enabled=[...(mode==='main'?major:all)];
    changed();
  }
  const row=(attr,symbol,label,detail,end='',tone='')=>`<button class="al-option" ${attr}>
    ${symbol.startsWith('<')?symbol:glyph(symbol,tone)}<span class="al-body"><b>${esc(label)}</b>${detail?`<span>${esc(detail)}</span>`:''}</span>${end||icon('chev','sm al-chev')}</button>`;
  const toggle=(id,on,symbol,label,detail,tone='')=>row(`data-set-alert="${id}" role="switch" aria-checked="${!!on}"`,symbol,label,detail,'<i class="al-toggle" aria-hidden="true"></i>',tone);
  const heading=t=>`<h4 class="al-sub">${t}</h4>`;
  const options=(key,label,items)=>`<label class="al-choice"><span>${label}</span><select data-field="${key}">${items.map(([k,t])=>`<option value="${k}"${prefs[key]===k?' selected':''}>${t}</option>`).join('')}</select></label>`;
  const clock=(key,label)=>`<label class="al-choice"><span>${label}</span><input type="time" data-field="${key}" value="${esc(prefs[key])}" required></label>`;
  const cta=(key,t)=>`<button class="al-text" data-set-alert="${key}">${t}</button>`;
  const section=(...items)=>`<div class="al-set">${items.join('')}</div>`;
  const modesLine=(selected,key='mode')=>`<div class="al-choices" role="group" aria-label="간편 설정">${Object.entries(modes).map(([mode,label])=>
    `<button data-set-alert="${key}-${mode}" aria-pressed="${selected===mode}">${selected===mode?icon('check','sm'):''}${label}</button>`).join('')}</div>`;
  function settingsView() {
    const paused=prefs.pause>Date.now(), off=prefs.mode==='off', on=!!prefs.device;
    const groupN=Object.keys(prefs.groups).filter(k=>groupById(k)).length;
    const state=denied?'권한이 꺼져 있어요. 기기 설정에서 알림을 허용해 주세요.':
      on?(off?'알림을 꺼 두었어요. 다시 켜면 기기로 받아요.':delivery|| (native?'앱을 닫아도 예약한 알림을 받아요.':'일정 미리 알림은 웹을 열어 둔 동안 받아요.')):
      !canDevice()?'이 환경에서는 앱 안에서 알림을 확인할 수 있어요.':'알림을 켤 때 이 기기의 권한을 요청해요.';
    const modeDesc={all:'모든 종류의 소식을 받아요.',main:'초대, 대화, 참여 신청, 공지, 투표, 정산, 회비, 선물과 미리 알림을 받아요.',off:'알림함과 기기 알림을 쉬어요. 모임별 설정은 유지돼요.',custom:`직접 고른 ${prefs.enabled.length}가지 소식만 받아요.`};
    return `<div class="al-intro">
      <div class="al-banner">${glyph('bell')}<div><strong>간편 설정</strong><p>이 기기에서 받을 소식을 골라요.</p></div></div>
      ${modesLine(prefs.mode)}
      <p>${modeDesc[prefs.mode]}${groupN && !off?' 모임별 설정도 적용돼요.':''}</p></div>
      ${!off || on ? section(
        canDevice()?toggle('device',on,'bell','기기 알림',state):row('data-set-alert="unsupported"','bell','기기 알림',state,'<span></span>'),
        denied&&native?cta('os','기기 설정 열기'):on?`<div class="al-actions">${cta('test','테스트 알림')}${delivery?cta('retry','다시 연결'):''}${native?cta('os','기기 설정'):''}</div>`:'',
        canDevice()?toggle('preview',prefs.preview,prefs.preview?'eye':'eye-off','알림 내용 표시',prefs.preview?'알림에 모임 사진과 소식 종류를 표시해요.':'사진과 내용을 숨기고 새 알림이 있다는 것만 알려요.'):'',
        row('data-set-alert="pause"','clock',paused?'일시정지 해제':'1시간 쉬기',paused?`${local(prefs.pause).slice(-5)}까지 기기 알림을 쉬어요.`:'알림함에는 계속 쌓여요.',paused?'<span class="al-value">해제</span>':icon('chev','sm al-chev')),
        toggle('quiet',prefs.quiet,'moon','방해 금지 시간',prefs.quiet?`${prefs.from} ~ ${prefs.to} 기기 알림 끄기`:'매일 조용히 지낼 시간을 정해요.','gold'),
        prefs.quiet?`<div class="al-times">${clock('from','시작')}${clock('to','종료')}</div>`:''
      ):''}
      ${heading('세부 설정')}
      ${section(row('data-set-alert="kinds"','sliders','알림 종류',off?'다시 켤 소식을 직접 선택해요.':`${all.length}개 중 ${prefs.enabled.length}개 켜짐`),
      row('data-set-alert="groups"','users','모임별 알림',groupN?`${groupN}개 모임을 따로 설정했어요.`:'필요한 모임만 조용히 해요.','','green'),
      row('data-set-alert="times"','calendar','미리 알림 시간',`일정 ${leadName(prefs.lead)} · 예약 ${leadName(prefs.depart)}`,'','gold'))}
      <p class="al-hint">설정과 읽음 표시는 이 기기에서 관리해요. 모임 활동의 읽음 표시는 같은 계정에 반영돼요. 참여 요청과 할 일 자체는 사라지지 않아요.</p>`;
  }
  function kindsView() {
    return `<p class="al-hint">전체 설정을 바꾸면 종류별 선택이 새로 적용돼요.</p>`+
      sections.map(([name,keys])=>heading(name)+section(...keys.map(k=>toggle(`type-${k}`,allowed(prefs,k),sticker(k),types[k][0],types[k][1])))).join('');
  }
  function groupsView() {
    const groups=trips().filter(g=>!isArchived(g));
    return `<p class="al-hint">전체 설정에서 켠 소식 중 이 모임에서 받을 범위를 정해요. 보관한 모임은 알림을 쉬어요.</p>`+
      (!groups.length?'<p class="al-hint">알림을 설정할 모임이 없어요.</p>':'')+
      groups.map(g=>{
        const v=prefs.groups[g.id]||'base';
        return `<section class="al-family"><div>${groupArt(g,true)}<b>${esc(groupNameOf(g))}</b></div>
          <div class="al-choices" role="group" aria-label="${esc(groupNameOf(g))} 알림">${[['base','기본 설정'],['main','중요만'],['off','끄기']].map(([k,t])=>`<button data-set-alert="group" data-gid="${esc(g.id)}" data-level="${k}" aria-pressed="${k===v}">${t}</button>`).join('')}</div></section>`;
      }).join('');
  }
  function leadName(m){return !m?'정시':m%60?`${m}분 전`:`${m/60}시간 전`;}
  function timesView() {
    const opts=[0,5,10,15,30,60,120,180,360,720,1440].map(t=>[t,leadName(t)]);
    return `${heading('시각이 정해진 일정')}${section(options('lead','일정 시작과 투표 마감',opts),options('depart','교통 출발과 투어',opts))}
      ${heading('날짜만 있는 일정')}${section(options('eve','모임 시작일',[[0,'당일'],[1,'하루 전'],[2,'이틀 전'],[7,'일주일 전']]),clock('day','하루 알림 시각'))}
      <p class="al-hint">모임 시작, 숙소 체크인, 시간 없는 예약, 내 할 일 마감일에는 하루 알림 시각을 사용해요. 보류 일정과 완료한 할 일은 제외해요.</p>
      <p class="al-hint">기기에 표시된 현지 시각을 기준으로 해요. 모임을 열어 변경된 일정을 받아 주세요. ${native?'가까운 알림 64개까지 예약하며 절전 모드에서는 조금 늦을 수 있어요.':IS_IOS?'':'웹에서는 이 페이지를 열어 둔 동안 미리 알림을 받을 수 있어요.'}</p>`;
  }
  const panels={base:['알림 설정',settingsView],kinds:['알림 종류',kindsView],groups:['모임별 알림',groupsView],times:['미리 알림 시간',timesView]};
  function draw() {
    if(!panel?.ov.isConnected)return;
    const box=panel.ov.querySelector('.sheet-b');
    morphInner(box,panels[panel.key][1]());
    for(const f of box.querySelectorAll('[data-field]')) if(f!==document.activeElement) f.value=prefs[f.dataset.field];
  }
  function settings(key='base'){
    if(!bind())return;
    const prev=panel, owner=account;
    const [title,html]=panels[key];
    const ov=openOverlay(sheetShell(title,html(),''),{label:title,cls:'al-sheet al-settings',onClose:()=>{panel=prev;draw();}});
    panel={key,ov};
    ov.addEventListener('click',e=>{
      const b=e.target.closest('[data-set-alert]'); if(!b||owner!==account)return;
      const what=b.dataset.setAlert;
      if (Object.hasOwn(panels,what)) {settings(what);return;}
      if (what.startsWith('mode-')) {preset(what.slice(5));return;}
      if (what==='test') {void testDevice();return;}
      if (what==='retry') {void reconnect();return;}
      if (what==='device') {void toggleDevice();return;}
      if (what==='os') {native.settings().catch(()=>toast('기기 설정에서 알림을 확인해 주세요.'));return;}
      if (what==='unsupported') {toast(IS_IOS?'아이폰 앱은 아직 기기 알림이 없어요. 알림함에서 확인해 주세요.':'이 브라우저에서는 알림함을 이용해 주세요.');return;}
      if (what.startsWith('type-')) {
        const t=what.slice(5), next=new Set(prefs.mode==='off'?[]:prefs.enabled);
        if(next.has(t)) next.delete(t);else next.add(t);
        prefs.enabled=[...next];
        prefs.mode=next.size===all.length?'all':!next.size?'off':major.length===next.size&&major.every(x=>next.has(x))?'main':'custom';
      } else if(what==='group'){
        const {level,gid}=b.dataset;
        if(level==='base')delete prefs.groups[gid];
        else prefs.groups={...prefs.groups,[gid]:level};
      } else if(what==='pause') prefs.pause=prefs.pause>Date.now()?0:Date.now()+3600000;
      else if(what==='preview') {prefs.preview=!prefs.preview;prefs.previewSet=true;}
      else if(what==='quiet') prefs.quiet=!prefs.quiet;
      else return;
      changed();
    });
    ov.addEventListener('change',e=>{
      const f=e.target, k=f.dataset.field;
      if(!k||owner!==account)return;
      if(f.type==='time' && (!f.validity.valid||!f.value || (k!=='day'&&f.value===prefs[k==='from'?'to':'from']))) {
        f.value=prefs[k];toast('시작과 종료 시각을 다르게 선택해 주세요.');return;
      }
      prefs[k]=f.type==='time'?f.value:Number(f.value);
      changed();
    });
  }


  window.TripAlerts={open,settings,queue,drop,remember,enabled,muted,mute,clear};
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden && bind()){
      if(prefs.device) void reconnect();
      if(denied && native) native.status().then(r=>{if(r.granted){denied=false;draw();}}).catch(()=>{});
      refresh();draw();
    }
  });
  window.addEventListener('online',()=>{if(bind()&&prefs.device)void reconnect();});
  window.addEventListener('storage',e=>{
    if(account && e.key===`${STORE}:${prefKey(account)}`) {
      const prev=prefs.device;
      prefs=readSettings(account);
      if(prev!==prefs.device){remoteToken='';if(prefs.device)void reconnect();}
      refresh();draw();
    }
  });
  if(native){
    native.addListener('openAlerts',e=>OPEN(e?.key));
    native.addListener('alertShown',e=>void shown(e?.key).catch(()=>{}));
    native.opened().then(r=>{if(r.tapped)OPEN(r.key);}).catch(()=>{});
  } else if (SW_OK) {
    navigator.serviceWorker.addEventListener('message',e=>{
      if(e.data?.type==='open-alerts')OPEN(e.data.key);
      else if(e.data?.type==='alert-shown')void shown(e.data.key).catch(()=>{});
    });
    const tapped=/^#alerts(?:=(\w+))?$/.exec(location.hash);
    if(tapped) {OPEN(tapped[1]);history.replaceState(history.state,'',location.pathname+location.search);}
  }
  queue();

})();
