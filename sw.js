/* 우리 모임 — 서비스 워커: 인터넷이 없어도 앱 껍데기(index.html · ai.js · 아이콘)가 열리게.
 * 모임 데이터는 여기서 다루지 않는다 — Firestore 가 기기에 따로 보관(persistentLocalCache)하고, 로그인 상태는 Firebase Auth 가 보관.
 *   index.html · ai.js · 화면 열기(navigate): 네트워크 먼저 → 실패(오프라인)하면 보관본. 새 배포가 늘 바로 보이게
 *   아이콘 · manifest · 그림(img/: 시작 화면 · 모임 커버 · 프로필 기본 그림 6장 · 빈 화면 그림): 보관본 먼저 (바뀌면 VERSION 을 올림). 시작 화면 · 커버 · 기본 그림은 설치 때 미리 받음(오프라인 얼굴), 빈 화면 그림은 처음 볼 때
 *   글꼴(fonts/): Pretendard Variable을 설치할 때 보관. 파일 이름의 버전을 바꿔 업데이트한다.
 *   Firebase SDK(gstatic, 버전이 주소에 박힌 파일): 보관본 먼저 — 같은 주소의 내용은 바뀌지 않아서 안전, 오프라인 시작에 필요
 *   vendor/(지도 라이브러리 MapLibre · 고효율 사진을 여는 libheif, 주소에 ?v=버전): 보관본 먼저. 지도를 처음 열 때, HEIC 사진을 처음 고를 때만 받음 (앱 껍데기에 넣지 않음)
 *   그 밖(Firestore · Google 로그인 · AI 제공사 · 프로필 사진 · 에뮬레이터 · 지도 그림 OpenFreeMap · 장소 찾기 Photon · 구글 지도 maps.googleapis.com/maps.gstatic.com · 환율 open.er-api.com · 장소 사진과 소개 위키미디어(*.wikipedia.org · *.wikimedia.org · www.wikidata.org) · 카카오맵 장소 화면 place.map.kakao.com)은 가로채지 않음
 *   카카오맵은 따로 된 사이트(uri-trip-map.web.app, 저장소 mapsite/)의 iframe 이라 이 서비스 워커의 범위 밖(다른 출처) · 카카오 SDK · 타일도 가로채지 않고 보관하지 않음(카카오: 리소스를 따로 저장하지 않음)
 * 새 버전이 설치되면 바로 바꾸지 않고 기다림 → 앱이 ‘업데이트가 있어요 · 새로고침’을 보여 주고, 누르면 skip-waiting */
const VERSION = '2027-01-02.2'; // 장보기 담당자와 묶음 화면, 도움말 버튼, 할 일의 그룹 묶기(같은 재료를 한 줄로), 레시피 순서의 새 모양과 사이트 사진 · 다른 사이트 링크, 챗봇의 레시피 · 영화 · 운동 카드와 영역 표시, 주제별 그림과 메뉴 아이콘, 일상 맞춤 템플릿과 주제별 메뉴, 대화 목록과 말풍선, 항목 공유, 대화방 전환과 초대방, 대화(chat.js · chat.css · 알림을 누르면 그 방), 알림 내용 표시 기본 켜짐, 모임 프로필과 알림 종류별 그림, 알림함, 알림 설정과 푸시, 홈, 예약, 피드, 정산, 준비, 일정과 보류 목록, 모임별 커버와 피드 사진, 화면 개편(Pretendard 글꼴 · 색 · 시작 화면 · 모임 커버 img/cover-*.webp · 피드 바로가기 · 사진 중심 피드), 글의 폭(그룹 전체로 올린 피드 글 · 새 글 점), 범위와 모집(그룹 내 공개 카드 · 참여 요청 · 새 모집 점), 모아 보기(그룹 화면의 일정 · 피드), 있던 모임을 그룹에 넣기, 그룹 안의 모임, 그룹(내 모임의 그룹 줄 · 그룹 화면 · 신청 · 초대 · 멤버 관리), 탭바 한 면, 홈 화면 아이콘 · 앱 안 로고(Higgsfield), 내 모임 종류 탭 · 즐겨찾기, 예약 비용 구역 · 첨부 · 링크, 프로필 사진 · 닉네임 · 빈 화면 그림(img/) · 스크롤바. 캐시 이름 접두어 uritrip- 는 그대로
const SHELL = `uritrip-shell-${VERSION}`;
const STATIC = `uritrip-static-${VERSION}`;
const SDK = 'uritrip-firebase-sdk';
const VENDOR = 'uritrip-vendor'; // 바깥 라이브러리(주소에 ?v=버전): 버전이 바뀌면 주소가 바뀌어서 VERSION 과 따로 둠
const FONTS = 'uritrip-fonts-pretendard-1.3.9';
const BASE = new URL('./', self.location).href;               // 이 앱의 주소 (끝에 /)
const INDEX = new URL('index.html', BASE).href;
const SHELL_FILES = [INDEX, ...['ai.js','alert-art.js','alerts.js','alerts.css','chat.js','chat.css','daily.js','daily.css','sharing.js'].map(f=>new URL(f,BASE).href)];
importScripts('alert-art.js');
const STATIC_FILES = [
  'icons/badge.png', ...TripPortrait.samples.map(k=>'icons/profiles/'+k+'.png'), ...TripPortrait.kinds.map(k=>'icons/alerts/'+k+'.png'),
  'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'img/welcome.webp', 'img/cover-trip.webp', 'img/cover-meetup.webp', 'img/cover-event.webp', 'img/cover-daily.webp',
  'img/cover-coast.webp', 'img/cover-camp.webp', 'img/cover-rail.webp', 'img/plan-stamps.webp', 'img/travel-kit.webp', 'img/chat-trail.svg',
  ...[0, 1, 2, 3, 4, 5].map(n => `img/avatars/a${n}.webp`),
].map(p => new URL(p, BASE).href);
const SDK_RE = /^https:\/\/www\.gstatic\.com\/firebasejs\/\d+\.\d+\.\d+\/firebase-[a-z-]+\.js$/;
const NAV_WAIT = 4000; // 느린 연결: 이만큼 기다려도 안 오면 보관본을 먼저 보여 주고, 받은 새 것은 다음에

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const shell = await caches.open(SHELL);
    await shell.addAll(SHELL_FILES.map(u => new Request(u, { cache: 'reload' })));
    const st = await caches.open(STATIC);
    const fonts = await caches.open(FONTS);
    const font = new URL('fonts/PretendardVariable-1.3.9.woff2', BASE).href;
    await Promise.all([st.addAll(STATIC_FILES.map(u => new Request(u, { cache: 'no-cache' }))), (await fonts.match(font)) || fonts.add(font)]); // 이름이 그대로인 그림은 서버에 물어서 받음 (브라우저 보관본의 예전 그림이 새 판에 박히지 않게)
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keep = [SHELL, STATIC, SDK, FONTS, VENDOR, 'uritrip-alerts'];
    for (const k of await caches.keys()) if (k.startsWith('uritrip-') && !keep.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', e => {
  if (e.data && e.data.type === 'skip-waiting') self.skipWaiting();
});

/** 네트워크 먼저: 받으면 보관본도 바꿈, 못 받으면 보관본 */
async function networkFirst(req, key, wait = 0) {
  const cache = await caches.open(SHELL);
  const net = fetch(req).then(res => {
    if (res && res.ok && res.type === 'basic') cache.put(key, res.clone()).catch(() => { });
    return res;
  });
  const fallback = async () => (await cache.match(key)) || (await caches.match(key, { ignoreSearch: true }));
  if (!wait) {
    try { return await net; } catch (err) { return (await fallback()) || Response.error(); }
  }
  // 화면 열기: 보관본이 있으면 너무 오래 기다리지 않음 (받는 중인 새 것은 계속 받아서 보관)
  const saved = await fallback();
  if (!saved) { try { return await net; } catch (err) { return Response.error(); } }
  return Promise.race([
    net.catch(() => saved),
    new Promise(r => setTimeout(() => r(saved), wait)),
  ]);
}
/** 보관본 먼저: 없으면 받아서 보관 (정상 응답만) */
async function cacheFirst(name, req) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && res.ok && (res.type === 'basic' || res.type === 'cors')) cache.put(req, res.clone()).catch(() => { });
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (SDK_RE.test(url.href)) { e.respondWith(cacheFirst(SDK, req)); return; }
  if (url.origin !== self.location.origin || !url.href.startsWith(BASE)) return; // 다른 곳(Firestore · 로그인 · AI · 글꼴 …)은 건드리지 않음
  const rel = url.pathname.slice(new URL(BASE).pathname.length);
  if (rel.startsWith('__/')) return; // Firebase Hosting 예약 경로
  if (req.mode === 'navigate' && /^(vendor|fonts|img|icons)\//.test(rel)) return; // 파일을 주소창으로 바로 연 것: 앱 화면의 보관본을 덮어쓰지 않게
  if (req.mode === 'navigate' || rel === '' || rel === 'index.html') { e.respondWith(networkFirst(req, INDEX, req.mode === 'navigate' ? NAV_WAIT : 0)); return; }
  if (['ai.js','alert-art.js','alerts.js','alerts.css','chat.js','chat.css','daily.js','daily.css','sharing.js'].includes(rel)) { e.respondWith(networkFirst(req, new URL(rel,BASE).href)); return; }
  if (rel === 'manifest.webmanifest' || rel.startsWith('icons/') || rel.startsWith('img/')) { e.respondWith(cacheFirst(STATIC, req)); return; }
  if (rel.startsWith('fonts/')) { e.respondWith(cacheFirst(FONTS, req)); return; }
  if (rel.startsWith('vendor/')) { e.respondWith(cacheFirst(VENDOR, req)); return; }
  // 그 밖(sw.js 자신 등)은 가로채지 않음
});

const appWindows = async () => (await self.clients.matchAll({type:'window',includeUncontrolled:true}))
  .filter(c => new URL(c.url).pathname === '/' || new URL(c.url).pathname === '/index.html');
// 데이터 전용 FCM. 본문과 바로가기 주소는 이 앱이 정한다. 로그아웃한 기기의 늦은 전송은 무시한다.
// 대화는 앱을 보고 있어도 늘 띄운다: 보이지 않는 푸시는 Safari가 권한을 거두고 Chrome은 자기 문구를 띄운다. 보고 있는 방의 알림은 창(alerts.js)이 닫는다.
// https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers · https://web.dev/articles/push-notifications-handling-messages
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let data;
    try { data = e.data.json().data; } catch { return; }
    if (data?.type !== 'trip' || !data.device || typeof data.title !== 'string') return;
    const cache = await caches.open('uritrip-alerts');
    const state = await cache.match('/__alert_state');
    if (!state) return;
    const p = await state.json(), now = new Date(), t = now.getHours() * 60 + now.getMinutes();
    if (data.device !== p.device || p.pause > Date.now() || (p.quiet &&
      (p.from < p.to ? t >= p.from && t < p.to : t >= p.from || t < p.to))) return;
    const art=p.preview?await TripPortrait.icon(data.kind,data.art,p.photos):'icons/icon-192.png';
    // 그리는 도중 로그아웃하거나 내용 표시를 끈 경우 예전 사진을 보여 주지 않는다.
    const latest=await (await caches.match('/__alert_state'))?.json();
    if(!latest || latest.device!==p.device || latest.preview!==p.preview || latest.pause>Date.now())return;
    const chat=!data.kind||data.kind==='chat'; // 내용을 숨긴 기기에는 종류가 오지 않아 대화일 수 있다고 본다.
    const seen=(await appWindows()).filter(c=>c.visibilityState==='visible');
    await self.registration.showNotification('우리 모임', {
      body:p.preview ? data.title.slice(0,80) : '새 알림이 있어요', tag:data.key, icon:art, badge:'icons/badge.png', data:{trip:true,chat},
      // 같은 방의 다음 글도 다시 알린다(Chromium만 구분한다). 앱을 쓰는 중이면 소리 없이 띄운다.
      ...(chat && data.key ? seen.some(c=>c.focused) ? {silent:true} : {renotify:true} : {}),
    });
    if(chat) for(const c of seen) c.postMessage({type:'alert-shown',key:data.key});
  })());
});
self.addEventListener('notificationclick', e => {
  if (!e.notification.data?.trip) return;
  const key=e.notification.data.chat?e.notification.tag:'';
  e.notification.close();
  e.waitUntil((async () => {
    const [client] = await appWindows();
    if (!client) return self.clients.openWindow(new URL('#alerts'+(key?'='+key:''),BASE).href);
    await client.focus();
    client.postMessage({type:'open-alerts',key});
  })());
});
