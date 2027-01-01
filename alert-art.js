/* 알림용 프로필. 창과 서비스 워커에서 같은 그림을 쓴다. */
globalThis.TripPortrait=(()=>{
  'use strict';
  const samples=['trip','coast','camp','rail','meetup','event','daily'];
  const kinds=['invite','friend','chat','request','notice','poll','rsvp','plan','book','prep','money','dues','feed','share','gift','dates','events','bookings','tasks','deadline'];
  const url=async blob=>new Promise((resolve,reject)=>{
    const f=new FileReader();
    f.onload=()=>resolve(f.result);
    f.onerror=reject;
    f.readAsDataURL(blob);
  });
  async function upload(src){
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(src));
    const id='u'+Array.from(new Uint8Array(bytes).slice(0,12),v=>v.toString(16).padStart(2,'0')).join('');
    const img=new Image();
    img.src=src;
    await img.decode();
    const w=img.naturalWidth,h=img.naturalHeight,side=Math.min(w,h);
    if(!side || w*h>12000000) throw Error('invalid photo');
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=144;
    const ctx=canvas.getContext('2d');
    ctx.drawImage(img,(w-side)/2,(h-side)/2,side,side,0,0,144,144);
    return {id,small:canvas.toDataURL('image/jpeg',.78)};
  }
  function source(art,photos){
    if(samples.includes(art)) return 'icons/profiles/'+art+'.png';
    const local=photos?.[art];
    if(/^u[a-f0-9]{24}$/.test(art) && typeof local==='string' && local.startsWith('data:image/jpeg;base64,'))return local;
    return '';
  }
  async function bitmap(src){
    const cached=src.startsWith('icons/') && 'caches' in globalThis ? await caches.match(src) : null;
    return createImageBitmap(await (cached||await fetch(src)).blob());
  }
  async function icon(kind,art,photos){
    if(!kinds.includes(kind)) return 'icons/icon-192.png';
    const badge='icons/alerts/'+kind+'.png',profile=source(art,photos);
    if(!profile) return badge;
    if(!globalThis.OffscreenCanvas || !globalThis.createImageBitmap) return profile;
    try{
      const canvas=new OffscreenCanvas(144,144),ctx=canvas.getContext('2d');
      const [photo,mark]=await Promise.all([bitmap(profile),bitmap(badge)]);
      ctx.save();ctx.beginPath();ctx.arc(66,66,66,0,2*Math.PI);ctx.clip();
      ctx.drawImage(photo,0,0,132,132);ctx.restore();
      ctx.fillStyle='white';ctx.beginPath();ctx.arc(111,111,33,0,2*Math.PI);ctx.fill();
      ctx.clip();ctx.drawImage(mark,82,82,58,58);
      photo.close();mark.close();
      return await url(await canvas.convertToBlob());
    }catch{return profile;}
  }
  return {samples,kinds,upload,icon};
})();
