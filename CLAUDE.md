# 우리 모임 — 여행도, 정기 모임도 함께 쓰는 모바일 앱

친구들과의 여행이나 모임을 모두가 폰으로 보고 각자 추가·수정·삭제하는 정적 웹앱. **모임(그룹) + 템플릿** 구조(`로드맵.md`, 1~4단계 완료). 사용자 최우선 요구는 **폰에서의 UI/UX 완성도**.
- **앱 이름은 ‘우리 모임’**(4b, 예전 ‘우리 여행’) — 화면 글자만(`APP_NAME`·manifest·로고). **내부 이름은 그대로 둔다**: localStorage 접두어 `uritrip:v1` · IndexedDB `uritrip-photos` · SW 캐시 `uritrip-*` · ICS UID `@uritrip`·PRODID · Firestore 경로(`groups`…) · 에뮬레이터 `demo-uritrip` · 호스팅 `uri-trip-yeongno`. 바꾸면 사용자의 저장 데이터·캐시·캘린더 항목이 끊긴다.
백엔드는 **Firebase 무료(Spark) 요금제**: Firestore(데이터·사진) + Authentication(구글 로그인). 서버 코드는 없다. AI는 각자 자기 API 키로 브라우저에서 직접 호출(BYOK).

## 구조
- `index.html` — 앱 본체(HTML+CSS+바닐라 JS, 빌드 없음). `FIREBASE_CONFIG.projectId`가 비면 **데모 모드**(예시 데이터, localStorage에만). 설정이 있어도 ‘로그인 없이 둘러보기’(`?demo`, 이 탭의 sessionStorage)는 같은 데모. 초대 링크(`?join=`)가 둘러보기보다 먼저.
- 첫 화면 **내 모임**(카드: 진행 중·다가오는 순 → 날짜 없음 → 보관함). 모임이 딱 하나면 그 모임을 바로 엶, 같은 탭 새로고침은 보던 화면 그대로. 모임 안의 맨 위 ‘‹’가 내 모임으로(안드로이드 ‘뒤로’도).
- **템플릿(KINDS)**: 여행(`trip`) · 간단 모임(`meetup`) · 행사(`event`, 문장에선 ‘모임’). **기능(MODULES)**: plan·book·feed·money·prep + 모임 기능 notice(공지)·poll(투표)·rsvp(참석)·share(공유함)·dues(회비) — 탭바(6칸 넘으면 `KINDS.bar` 4개 + 더보기)·추가 버튼·홈 칸·다시 그릴 조건(`tabs`+`uses`)이 모두 이 표에서 나옴. 새 기능은 표에 한 줄 + 화면 함수.
- 로그인 화면: 브랜드 티켓(앱 이름 + 앱 미리보기 5장: 둘러보기 예시로 그린 여행 D-day · 고정 공지+참석 · 날짜 투표 · 정산 · AI, 누를 수 없음, 볼 차례인 장만 그림) + Google 버튼 + 이 기기 계정 기억 + 개인정보·데이터 안내. 새 계정은 ‘일행에게 보일 이름’ 단계를 한 번. 로고는 인라인 SVG(세 사람), 아이콘 PNG 는 그 로고를 headless Chrome 으로 그린 불투명 RGB.
- **친구**(3단계): 내 모임 맨 위 친구 버튼(배지 = 받은 요청 + 받은 초대) → 친구 창(내 코드·QR·링크 `?friend=`, 코드로 찾기, 요청·수락·끊기). 같은 모임 멤버에서 ‘친구 추가’, 초대 창의 ‘친구 초대’(→ 받은 초대), 모임 설정 ‘친구에게 보이기’(끄기·비밀번호·승인) → 친구의 내 모임에 ‘친구의 모임’. 이메일 검색은 없음. QR 은 `index.html` 안의 인코더(바깥 스크립트 없음).
- `ai.js` — AI 도우미. `index.html`의 전역 헬퍼를 쓰는 일반 스크립트(`<script src="ai.js">`). 종류별 빠른 질문 · 모임 초안(`AI.draft()`, 새 모임 알림·거의 빈 모임) · 영수증 → 비용 제안(`AI.receipt()`, 대화의 카메라 버튼 · 비용 폼).
- **일정 지도**: 일정 행의 `위치`(구글 `{lat,lng,placeId,at}` · 구글 지도의 빈 곳 `{lat,lng}` · Photon `{lat,lng,이름,주소}`, 없으면 `''`, 규칙 `placeOk`) · 일정 폼 ‘지도에서 고르기’(장소 찾기 Photon 공개 서버: 2글자 · 450ms · 한 번에 하나 · `lang=default`) · 날마다 ‘지도로 보기’(번호 핀 + 순서대로 선, 핀 ↔ 줄, ‘구글 지도에서 길찾기’ `maps/dir/?api=1`). 지도 그림은 **MapLibre GL JS 5.24.1 을 `vendor/maplibre/`에 직접 둠**(제3자 라이브러리 금지의 의도된 예외: AI 키가 있는 페이지라 바깥 CDN 스크립트 대신 같은 출처 · 버전 고정 · 지도를 열 때만 `<script>` 한 번) + OpenFreeMap 타일(키 없음). 지도가 안 열려도 한 줄 안내, 목록·저장은 그대로. **구글 지도**: `index.html` 의 `GOOGLE_MAPS_KEY`(Firebase 와 따로 만든 Cloud 프로젝트의 리퍼러 제한 브라우저 키) · `GOOGLE_MAP_ID`(비면 `DEMO_MAP_ID`)가 있으면 그림 · 찾기(Places API (New) 자동완성 + 세션 토큰, 고를 때만 `fetchFields([formattedAddress, location])`) · 지도 누르기(장소 아이콘 = 그 장소, 아니면 Geocoder) · 경로(AdvancedMarkerElement + Polyline)가 모두 구글, 키가 비면 위의 MapLibre 길, 키가 있는데 못 불러오면(`gm_authFailure` · 오프라인 · 10초) 지도는 한 줄 안내 · 찾기만 Photon. **구글 약관(https://cloud.google.com/maps-platform/terms/maps-service-terms · https://developers.google.com/maps/documentation/javascript/policies): 구글 콘텐츠를 구글이 아닌 지도와 같이 쓰지 않음, 저장은 place_id(무기한)와 Places 좌표(30일)뿐** → 구글 콘텐츠를 MapLibre 에 그리지 않음(키가 없으면 placeId 위치는 핀 없이 ‘구글 지도에서 고른 곳’), 구글 이름 · 주소는 고르기 창에서만 보여 줌, 30일 지난 좌표는 구글 지도를 열 때 `fetchFields([location])` 로 다시 받아 조용히 저장. 구글 스크립트는 Firebase SDK 와 같은 Google 출처라 같은 신뢰 범위(공식 inline bootstrap, 지도를 열 때 한 번). 테스트는 가짜 `google.maps`(`tests/smoke.map.mjs`).
- `sw.js` — 서비스 워커(오프라인 앱 껍데기): index.html·ai.js·화면 열기는 네트워크 먼저, 아이콘·manifest·글꼴(`fonts/`)·`vendor/`(`?v=버전`)·Firebase SDK(버전 주소)는 보관본 먼저, Firestore·로그인·AI·지도 타일·Photon·구글 지도 요청은 가로채지 않음. 새 버전은 ‘업데이트가 있어요 · 새로고침’. https·localhost 에서만, 자동화 브라우저는 `?sw` 일 때만.
- `firestore.rules`(권한의 유일한 방어선) · `firebase.json` · `tests/`(규칙 · 정산 계산 · 화면 스모크 · AI 테스트, 에뮬레이터 `demo-uritrip`). 화면 테스트는 늘 `?emu`/`?demo`로 열고 `tests/guard.mjs`가 진짜 서버 요청(Firebase · Google · OpenFreeMap · Photon)을 막고 실패시킴. 지도 흐름은 `tests/smoke.map.mjs`(가짜 스타일 · 가짜 장소 결과), 진짜 지도 그림 캡처는 손으로 한 번 `node tests/map.realtiles.mjs`.
- 디자인: `디자인.md`(컨셉 A ‘탑승권’ — 토큰·버튼·부품·쓰지 않는 문구). 색·모서리·간격·그림자·글꼴 크기는 `index.html` 맨 앞의 CSS 변수로만. 글꼴은 IBM Plex Sans KR 자체 호스팅(`fonts/` woff2 조각 + `plex.css`, OFL), 바깥 글꼴 CDN 없음.
- 디자인: `디자인.md`(컨셉 A ‘탑승권’). 티켓(`.tk`)은 홈 D-day · 안 보낸 송금 · 초대 · 항공 · 로그인 브랜드에만, 나머지는 줄과 구분선. 화면 글은 ‘쓰지 않는 문구’(`·` 잇기 · 대시 · 이모지 · 설명 문단 등)를 따름.
- 영역 전담 에이전트: `.claude/agents/firebase-data.md`(데이터·로그인·규칙), `.claude/agents/ai-assistant.md`(AI), `.claude/agents/group-modules.md`(모임 기능·템플릿), `.claude/agents/design-system.md`(디자인·공통 부품).

## 데이터 (Firestore)
- `groups/{id}` — 모임 정보(이름·날짜·멤버 이름·정산단위·환율·메모·토픽) + `kind` · `modules[]` · `owner` · `admins[]` · `memberUids[]` · `people{uid:{name,photo}}` · `inviteCode` · `joinMode{friends: off|password|approval}` · `passHash`(SHA-256(모임id:비밀번호)). 화면 코드에서는 예전 이름 그대로 `S.data.여행`이 모임 목록, 행의 `여행` 칸이 모임 키.
- `groups/{id}/rows/{id}`(일정·숙소·항공·투어·비용·준비·피드·댓글·공지·투표·참석·공유·회비·송금, `tab`으로 구분, 한국어 필드, 내용 쓰기마다 `수정자`(uid)·`수정시각`(서버 시각) — 최근 변경 · 되돌리기) · `photos/{id}`(사진 한 장 = 문서 하나, 필요할 때 하나씩) · `joins/{uid}`(초대 코드 `code` · 비밀번호 시도 `pass`·`passAt`, 30초에 1번) · `requests/{uid}`(승인제 참여 요청).
- 친구: `profiles/{uid}{name,photo}`·`friendCodes/{코드}{uid}`(uid·코드를 알 때만 get, 목록 없음) · `users/{uid}/requests/{보낸 uid}` · `friends/{uid}` · `inbox/{모임}` · `cards/{모임}`(주인 기기가 쓰는 친구 공개 카드). 원칙: "B 가 A 의 것에 X" = `exists(users/A/friends/B)` — 내 친구 목록은 남에게 내 것만 열어 줌.
- 여럿이 누르는 것은 자기 키만: 투표 `표.<uid>`(선택지 글자 배열) · 공지 `읽음.<uid>`(서버 시각) · 참석은 사람마다 행 `rsvp-<일정id|g>-<uid>`. 공지·회비는 주인·관리자만 씀. 모임 문서 `next{date,time,title}` = 내 모임 카드의 다음 일정(간단 모임·행사, 일정이 바뀔 때 값이 달라지면 같은 batch로).
- `users/{uid}`(닉네임·사진·보관함 `archived[]` · 본 시각 `seen.{모임}.{기능}`) · `users/{uid}/private/*` · `templates/*`(내 템플릿, 나만). 예전 `trips` 컬렉션은 쓰지 않음.
- 새 소식: 모임 문서 `activity{기능: 서버 시각}`을 내용 쓰기와 같은 batch 로(기기·기능마다 1분에 한 번), 내 것은 같은 batch 의 `seen` 으로 → 내 모임 카드 ‘새 소식’ · 탭 점 · 홈 칸 점. 알림함 `inbox` 는 `type`(없음 = 초대 · `friendAccepted`).
- 역할: **주인**(전부, 나가려면 먼저 넘김) · **공동 관리자**(정보·기능·멤버 내보내기·초대 링크·친구 공개·승인·글 정리 — 지우기·넘기기·관리자 지정은 못 함) · **멤버**(정보·내용 고치기, 자기 글·댓글, 나가기).
- 정산: `지불=완료` 비용을 나눔(계산은 `index.html` 의 `SETTLE-CORE` 순수 함수, `tests/settle.test.mjs`). **정산 팀**: 모임 문서 `teams{id:{name,members[멤버 키],o}}`(6개까지, 한 사람은 한 팀) · `정산방식`(팀 = 팀마다 한 몫 · 사람 = 사람마다, 송금만 팀끼리) · 고친 사람 `teamsBy`·`teamsAt`. 팀에 없는 사람은 혼자 한 몫. 비용마다 `나누기`(기본 · 팀 · 사람 · 직접) + `대상`(t:<팀id> · 멤버 키) — 원 단위 정수, 남는 원은 낸 사람 몫 먼저. 팀도 고른 방식도 없거나 예전 `정산단위` 글자만 있으면 예전 계산 그대로(그 비율 · 참석이 켜져 있으면 관련 일정의 ‘참석’자끼리). 간단 모임·행사는 원만, 멤버는 지금 함께하는 사람. 회비 장부는 따로. 송금 완료 표시는 쌍마다 행(`tab: 송금`, 금액·쪽이 바뀌면 풀림, 두 사람(팀이면 그 팀원 — 행의 `보낸팀`·`받는팀`)·주인·관리자만). 시드 결과 **세윤 측 → 민아 측 700,517원** 유지.
- 회원 탈퇴: 주인인 모임에 다른 멤버가 있으면 막음 → 혼자인 모임 삭제 → 나머지에서 나감(선택: 내 글·댓글·사진 삭제) → 친구 정리(상대 목록의 나·요청·초대·카드·보낸 요청·코드·프로필) → `users` 문서 → `deleteUser`(필요하면 Google 재확인). 이 기기에 진행 표시를 남겨 다음 로그인 때 이어서.

## 클라이언트 규칙
- Firebase SDK는 gstatic CDN ESM `import()`(로그인 모드에서만). 번들러·프레임워크 없음. 바깥 라이브러리는 `vendor/maplibre`(같은 출처, Hosting 1년 immutable, 주소에 `?v=`) 하나뿐. 구글 지도 JS 는 키가 있을 때만, 지도를 열 때 공식 로더로(Firebase SDK 와 같은 Google 신뢰 범위).
- 실시간: 내 모임 목록 + 지금 연 모임의 `rows` + 받은 친구 요청·받은 초대(작은 컬렉션 둘)만. 친구 목록·친구의 모임·승인 요청 수는 필요할 때 읽고 기억(30초~5분). 스냅샷 → 탭별 비교 → 바뀐 화면만 `morph`(입력 값·`<img>`·스크롤 유지).
- 쓰기는 낙관적 반영 후 기록, 거절되면 되돌림. batch는 10개씩(규칙 조회 한도). 배열 칸(기능 등)은 `arrayUnion/Remove`로. 고치기·지우기·묶음은 알림의 ‘되돌리기’(8초, 바꾸기 전 행을 같은 저장 길로 — 기록 컬렉션 없음).
- 시트는 history를 쌓아 ‘뒤로’로 닫힘. AI 키는 기본 이 기기·계정별(`ai:<uid>`), 동기화는 본인이 켰을 때만. AI는 제안만(공지·공유함 고치기/지우기 · 투표 마감 · 비용의 나누기까지, 투표하기·참석 응답·정산 팀 구성은 절대 안 바꿈), 꺼진 기능엔 제안 못 함. 영수증 사진은 보낼 때마다 묻고, 제공사가 받으면 바로 기록에서 지움(어디에도 저장 안 함).
- 품질: 한국어, 터치 44px+, 입력 16px+, safe-area, 라이트/다크, 360~430px 가로 스크롤 없음.

## 작업 순서 · 하지 말 것
- 에뮬레이터(`firebase emulators:start --project demo-uritrip`, `http://127.0.0.1:5000/?emu`, `?emu&as=alice`로 테스트 계정 바로 로그인, Java 21+) → 개발용 → 운영. 규칙을 바꾸면 규칙 테스트부터.
- 운영 데이터 삭제·배포·요금제 전환은 먼저 사용자에게. 프레임워크·Blaze 기능·지어낸 사실·임의 환율·사진을 목록/로컬저장소에 넣기·규칙 없이 화면에서만 권한 막기 금지.
