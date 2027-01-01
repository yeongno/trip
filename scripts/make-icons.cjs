// 알림용 아이콘만 생성한다. 기존 런처와 앱 로고 파일은 변경하지 않는다.
// 개발용 sharp가 있는 환경에서 node scripts/make-icons.cjs. 앱에는 생성 결과만 포함한다.
const fs=require('node:fs'), path=require('node:path'), sharp=require('sharp');
const root=path.resolve(__dirname,'..'), res='android/app/src/main/res/';
const file=p=>path.join(root,p);
function write(p,data) {
  fs.mkdirSync(path.dirname(file(p)),{recursive:true});
  fs.writeFileSync(file(p),data);
}
function svg(content,view='0 0 100 100') {
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+view+'" width="600" height="600">'+content+'</svg>';
}
async function png(p,art,w) {
  write(p,await sharp(Buffer.from(art),{density:180}).resize(w,w).png({palette:true,colours:256,effort:8}).toBuffer());
}
// 기존 로고의 종이비행기를 알림 상태바용 단색으로 단순화한다.
const mono='M3,11 L20.4,2.6 Q22,1.9 21.6,3.8 L17.2,20.4 Q16.9,21.9 15.6,20.9 L11.6,17.1 L8.7,20 Q7.8,20.9 7.8,19.5 L7.8,14.5 L3,12.7 Q1.6,12.1 3,11 Z M8.9,13.2 L9.1,16.7 L10.6,14.5 L18.1,6.8 Z';
async function build(){
  const html=fs.readFileSync(file('index.html'),'utf8');
  write(res+'drawable/ic_notification.xml',`<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#FFFFFFFF" android:fillType="evenOdd" android:pathData="${mono}"/>
</vector>
`);
  await png('icons/badge.png',svg('<path fill="white" fill-rule="evenodd" d="'+mono+'"/>','0 0 24 24'),96);
  // 원형 피드와 동일한 초점으로 기본 그림을 잘라 둔다.
  for(const [name,focus] of Object.entries({trip:.7,meetup:.56,event:.5,daily:.5,camp:.89,coast:.81,rail:.81})){
    const image=sharp(file('img/cover-'+name+'.webp'));
    const {width,height}=await image.metadata(),side=Math.min(width,height);
    const square=image.extract({left:Math.round((width-side)*focus),top:Math.floor((height-side)/2),width:side,height:side});
    write('icons/profiles/'+name+'.png',await square.resize(144).png({palette:true,colours:256}).toBuffer());
  }
  await notices(html);
}
build().catch(err=>{console.error(err);process.exitCode=1});
// 인덱스의 같은 선 도안을 사용해 앱과 운영 웹에서 알림 이미지를 오프라인으로 공유한다.
async function notices(html){
  const palette={
    violet:['#F1E9FF','#DED0FF','#5022BC','#AC84FF'],
    coral:['#FFECE3','#FFD4CC','#A32643','#FF815F'],
    sun:['#FFF4CF','#FFE094','#823B09','#FFB329'],
    sea:['#D9FBF2','#ABEFDF','#005B58','#27CCA7'],
    blue:['#E4F4FF','#B8DAFF','#133F9C','#5EA1FF'],
    rose:['#FFEAF6','#FFC8DF','#A41961','#FA6CA4']
  };
  const kinds={
    invite:['invite','violet'],friend:['users','coral'],chat:['comment','rose'],request:['user-plus','blue'],notice:['megaphone','sun'],
    poll:['vote','violet'],rsvp:['user-check','sea'],plan:['calendar','blue'],book:['ticket','coral'],
    prep:['check-square','sea'],money:['wallet','sea'],dues:['coins','sun'],feed:['image','rose'],
    share:['box','blue'],gift:['gift','rose'],dates:['pin','violet'],events:['clock','blue'],
    bookings:['plane','coral'],tasks:['note','sea'],deadline:['reminder','sun']
  };
  for(const [name,[sym,color]] of Object.entries(kinds)) {
    const [paper,low,ink,paint]=palette[color];
    const source=html.split('<symbol id="i-'+sym+'" viewBox="0 0 24 24">')[1]?.split('</symbol>')[0].split('<g class="i-art"')[0]; // 선 그림만
    if(!source)throw Error('missing '+sym);
    const drawing=source.replaceAll('class="i-surface"','fill="'+paint+'"').replaceAll('currentColor',ink);
    const tilt=['invite','calendar','wallet','image','gift','note'].includes(sym)?-8:0;
    const art=`<defs><linearGradient id="base" x2=".24" y2="1"><stop stop-color="${paper}"/><stop offset="1" stop-color="${low}"/></linearGradient></defs>
      <rect width="100" height="100" rx="32" fill="url(#base)"/>
      <path d="M76 10l2.5 6.8L85 19l-6.5 2.5L76 28l-2.6-6.5L67 19l6.4-2.2Z" fill="${ink}" opacity=".75"/>
      <circle cx="17" cy="68" r="3" fill="${paint}"/>
      <g transform="translate(15.2 17) scale(2.9) rotate(${tilt} 12 12)" stroke="${ink}" stroke-width="1.72" fill="none" stroke-linejoin="round" stroke-linecap="round">${drawing}</g>`;
    await png('icons/alerts/'+name+'.png',svg(art),144);
  }
}
