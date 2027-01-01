import {onDocumentCreated, onDocumentUpdatedWithAuthContext, onDocumentWritten} from 'firebase-functions/firestore';
import {getMessaging} from 'firebase-admin/messaging';
import {getFirestore, FieldPath, FieldValue} from 'firebase-admin/firestore';
import {createHash} from 'node:crypto';
import {REGION} from './config.js';
import {changed, deliveries, inboxKind, portrait} from './alert-policy.js';

export const options = document => ({document, region:REGION, maxInstances:5, concurrency:8, retry:false});
const eligible = id => typeof id === 'string' && /^[\w-]{1,128}$/.test(id);
const digest = x => createHash('sha256').update(x).digest('hex').slice(0,24);
const members = g => (Array.isArray(g?.memberUids) ? g.memberUids : []).filter(eligible);
const latestGroup = id => getFirestore().doc('groups/'+id).get().then(s => s.data());
async function clearInvalid(doc, id, token) {
  await getFirestore().runTransaction(async tx=>{
    const latest=(await tx.get(doc)).data()?.devices?.[id];
    if (latest?.token===token) tx.update(doc,new FieldPath('devices',id),FieldValue.delete());
  });
}
// room: 대화방의 열쇠(받는 사람 쪽). 있으면 그 방의 알림이 기기에서 하나로 겹치고, 그 방을 끈 기기에는 보내지 않는다.
// by: 이 일을 한 사람. 그 사람을 차단한 받는 사람(users/{받는 사람}/blocks/{by})에게는 보내지 않는다. 보낼 기기가 있을 때만 읽는다.
// 한 사람의 일이 실패하면(차단했는지 모르는 것도) 그 사람만 건너뛰고, 나머지를 다 보낸 뒤 분류만 담아 던진다: 로그에 남기거나 다시 돌지는 부른 쪽이 정한다.
export async function dispatch(event, people, kinds, group='', activity=null, art='', room='', by='') {
  const at=Date.parse(event.time), now=Date.now();
  if (!Number.isFinite(at) || now-at>3600000 || !kinds.length) return;
  const db=getFirestore(), recipients=[...new Set(people.filter(eligible))].filter(uid=>uid!==event.authId);
  let failed=null;
  for (let i=0;i<recipients.length;i+=20) {
    const refs=recipients.slice(i,i+20).map(uid=>db.doc('users/'+uid+'/private/notify'));
    const snaps=await db.getAll(...refs);
    const done=await Promise.allSettled(snaps.map(async snap=>{
      const devices=snap.data()?.devices;
      if (!devices) return;
      const account=await snap.ref.parent.parent.get();
      if (!account.exists) return;
      const targets=deliveries({devices, kinds, group, room, activity, seen:account.data().seen, at, now});
      if (targets.length && eligible(by) && (await snap.ref.parent.parent.collection('blocks').doc(by).get()).exists) return;
      for(const d of targets){
        // FCM 데이터 전용. 설치 식별자가 일치하는 기기에서만 표시한다.
        const data={type:'trip', device:d.id, key:digest((room||event.id)+'|'+d.id), title:d.title};
        // 내용 숨김일 때는 알림 그림으로도 종류를 알 수 없게 한다. 이전 버전은 kind를 무시한다.
        if(d.picture) {
          data.kind=d.picture;
          if(art) data.art=art;
        }
        try{
          await getMessaging().send({token:d.token, data, android:{priority:'high', ttl:3600000}, webpush:{headers:{TTL:'3600'}}});
        }catch(e){
          if (['messaging/invalid-registration-token','messaging/registration-token-not-registered'].includes(e.code))
            await clearInvalid(snap.ref,d.id,d.token);
          else console.warn('notify delivery failed',String(e.code||'unknown').slice(0,64));
        }
      }
    }));
    failed??=done.find(r=>r.status==='rejected');
  }
  if(failed) throw Object.assign(new Error('notify recipient skipped'),{code:'notify-skipped-'+String(failed.reason?.code||'unknown').slice(0,40)});
}
export const notifyActivity=onDocumentUpdatedWithAuthContext(options('groups/{gid}'),async event=>{
  const before=event.data?.before.data(),after=event.data?.after.data(), id=event.params.gid;
  const kinds=changed(before,after);
  if(!kinds.length || members(after).length<2) return;
  const current=await latestGroup(id), allowed=new Set(members(current));
  const fresh=kinds.filter(k=>current?.activity?.[k]?.isEqual?.(after.activity[k]));
  await dispatch(event,members(after).filter(u=>allowed.has(u)),fresh,id,after.activity,portrait(current));
});
export const notifyInbox=onDocumentWritten(options('users/{uid}/inbox/{id}'),async event=>{
  const x=event.data?.after.data();
  if(!x || x.fromUid===event.params.uid) return;
  const k=inboxKind(x.type);
  if (!k) return;
  let art='';
  if(k==='invite' && x.type!=='circleInvite' && eligible(event.params.id)){
    const g=await latestGroup(event.params.id);
    if(x.code && members(g).includes(x.fromUid) && g.inviteCode===x.code) art=portrait(g,false);
  }
  await dispatch(event,[event.params.uid],[k],'',null,art,'',x.fromUid);
});
export const notifyFriend=onDocumentCreated(options('users/{uid}/requests/{from}'),async event=>{
  if(event.params.uid!==event.params.from) await dispatch(event,[event.params.uid],['friend'],'',null,'','',event.params.from);
});
export const notifyJoin=onDocumentCreated(options('groups/{gid}/requests/{uid}'),async event=>{
  const g=await latestGroup(event.params.gid);
  if(g) await dispatch(event,members(g).filter(u=>u!==event.params.uid && (g.owner===u||g.admins?.includes(u))),['request'],event.params.gid,null,portrait(g));
});
async function circleRequest(event, sender) {
  const c=(await getFirestore().doc('circles/'+event.params.cid).get()).data();
  if(c) await dispatch(event,members(c).filter(u=>u!==sender && (c.owner===u||c.admins?.includes(u))),['request']);
}
export const notifyCircle=onDocumentCreated(options('circles/{cid}/requests/{uid}'),event=>circleRequest(event,event.params.uid));
export const notifyCircleAsk=onDocumentCreated(options('circles/{cid}/asks/{gid}'),event=>circleRequest(event,event.data?.data().by));
