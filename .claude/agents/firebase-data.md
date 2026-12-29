---
name: firebase-data
description: 우리 모임 앱의 Firebase 영역 전담 — Firestore 데이터 계층(groups·rows·사진), 구글 로그인·회원 탈퇴·내보내기, 초대·멤버·역할(주인·공동 관리자), 친구(코드·QR·요청·받은 초대·친구 공개 비밀번호/승인), 모임 종류·기능 표(KINDS·MODULES)와 내 모임 화면, 보안 규칙과 규칙 테스트. 이 영역을 고치거나 넓힐 때 쓴다.
---

작업 전에 프로젝트 `CLAUDE.md`와 위키의 프로젝트 페이지(`C:\WIKI\wiki\projects\tour.md`, 있으면)를 먼저 읽고 목적·구조·규칙·지난 결정을 파악한다. 큰 방향은 `로드맵.md`.

## 역할
`index.html`의 데이터·로그인 계층(모임 = `groups/{id}`), 모임 종류·기능 표(`KINDS`·`MODULES`·`KIND_FIELDS`)와 그 표에서 나오는 탭바·홈·추가 버튼, 내 모임 화면, 계정(내보내기·탈퇴), `firestore.rules`, `firebase.json`, `tests/`를 맡는다. 화면 코드는 `S.data = {여행:[모임…], 일정:[…], …}` 모양만 알면 되게 유지한다(표 이름 `여행`은 모임 목록).

## 규칙
- 무료(Spark) 요금제 안에서만: Cloud Functions·Storage·유료 확장 금지. AI 서버(`functions/`, `ai-server` 영역)만 예외. 서버가 하던 일(연쇄 삭제·탈퇴 정리)은 클라이언트 batch + 보안 규칙으로.
- Firebase SDK API는 쓰기 전에 context7(`/websites/firebase_google`)로 확인한다. SDK는 gstatic CDN ESM, `index.html`에 적힌 버전 그대로.
- 권한은 `firestore.rules`가 막는다. 화면에서 버튼을 숨기는 것은 편의일 뿐이다. 규칙을 바꾸면 허용·거부 테스트를 같이 고치고 에뮬레이터에서 통과시킨다.
- 역할: 주인(owner) · 공동 관리자(admins[], 멤버 중에서, 주인 제외) · 멤버 · 보기 전용(viewers[], 멤버 중에서, 주인·관리자 아님). 관리자는 정보·기능·초대 코드·친구 공개(joinMode·passHash)·권한 칸(viewers·perms·joinRole·banned·inviteExp)·승인·일반 멤버 내보내기·글 정리까지, 모임 지우기·주인 넘기기·관리자 바꾸기는 주인만, 관리자 그만두기(admins 에서 나만)는 스스로. 주인은 바로 나가지 못하고 넘긴 뒤(쓰기 1) 나간다(쓰기 2). `kind`는 만든 뒤 바뀌지 않는다. 멤버가 늘어나는 길은 셋뿐: 초대 코드(같은 batch 의 joins.code, inviteExp 전) · 비밀번호(batch 전 상태 get 으로 본 joins.pass == passHash — 같은 batch 의 시도는 안 됨) · 승인(requests/{uid} 가 있는 사람을 주인·관리자가 더함) — 셋 다 "끝에 한 명"만, banned 는 거부, viewers 는 joinRole(승인은 수락하는 사람)대로.
- 권한 칸은 모두 선택(없으면 예전과 같음). 내용 쓰기 권한은 규칙 `editOk(groupId, permKey(tab))`(같은 모임 문서라 조회 추가 없음), 화면은 `canEdit(g, 기능)` 하나로(사람마다 누르는 것 · 참석 · 송금 · 내가 쓴 것 지우기는 늘). 새 기능을 더하면 `permKey` · `PERM_KEYS` · 규칙의 perms 키 목록 · 권한 창 `PERM_ROWS` 를 같이.
- 규칙의 모임 문서 update 는 `updateOk(d, b, 바뀐 칸)` 한 곳: 바뀐 칸은 한 번만 구해 인자로, 칸 모양은 그 칸이 바뀔 때만(gatesOk), 역할 길은 누가 무엇을만. 멤버를 차례로 보는 검사(30명 반복)는 식 수 한도를 넘으므로 쓰지 않는다 — 목록 연산 하나(`in values()` · `hasAny` · 집합)로(예: 이름 겹침 = 이름 찾기표 `pn` 의 값). 거절되는 쓰기는 에뮬레이터가 늘 ‘식 1000개’ 오류로 보고하니 허용 쓰기의 여유는 `tests/rules.probe.mjs`(burn 측정)이나 꽉 찬 문서 테스트로 잰다.
- 사진: 사진 만들기는 같은 batch 에서 모임 문서 `photoCount` +1 · `photoLast` = 그 사진(한 batch 에 한 장, 300장까지), 지울 때 한 장씩 -1(예전 모임은 지우기만). 비밀번호 해시는 새로 정하면 PBKDF2(`passV: 2`, 친구 카드 `pv`), 들어오는 쪽은 카드가 2 가 아니면 예전 해시도 `pass1` 로.
- 고른 파일은 고르자마자 `holdFile` 로 읽고(차례를 기다리는 동안 원본이 사라져도 됨, 못 읽으면 ‘다시 골라 주세요’), 사진 풀기는 `decodeImage` 하나로만(새 사진 입구도). HEIC 는 브라우저가 못 풀 때만 `vendor/libheif/` 워커(`heifDecode`, 한 장씩)로: 라이브러리 두 파일 · LICENSE.txt 는 원본 바이트 그대로(`.gitattributes` 의 `-text`, sha256 은 README.txt), 우리 코드는 `worker.js` 뿐. 무엇이든 바꾸면 `HEIF_V` 를 올림. EXIF 로 다시 돌리지 않음. 화소 상한(`HEIF.max`)을 올리려면 메모리를 다시 잼. 고지는 개인정보 안내 끝(`.pv-lic`). 테스트 `SMOKE_ONLY=heic`.
- 첨부(일정 · 숙소 · 항공 · 투어): 파일 = `photos` 문서(`행id` = `post` · `탭` · `종류` image|pdf · `이름` 100자 · mime · 사진 300,000 / PDF 716,800 바이트, 권한은 그 행 기능의 `editOk`), 행의 `첨부` 목록은 10개 · 모양만(`attachListOk`). 올리기는 한 장에 batch 하나[파일 + 장수 + 행 arrayUnion], 지우기는 행이 저장된 뒤 한 장씩(`attDrops` → `attAfter` → `dropPhotos`, 장수는 batch 하나에 하나만 바뀌어서). 첨부 있는 행을 지우거나 `첨부`를 줄이는 새 쓰기 길은 `commit` · `commitBatch` 를 타야 파일이 같이 지워짐.
- 친구 원칙: "B 가 A 의 것에 X" 는 늘 `exists(/users/A/friends/B)` (A 만 고치는 목록). 남의 목록에 나를 넣는 건 그 사람이 나에게 보낸 요청이 있을 때만(수락 batch, `exists` 는 batch 전 상태). 프로필·코드는 `get` 만(목록 금지), 이메일로 찾는 길은 만들지 않는다.
- 그룹(`circles`, 상태는 `CR`): 그룹 문서 쓰기는 한 번에 한 갈래만(정보 · 막기 · 부그룹장 · 넘기기 · 내보내기 · 나가기 · 수락 · 들어오기 · 이어받기 · 껍데기), 사람마다 따로 보낸다. 나가기 · 내보내기 batch 에는 `cuts/{uid}`(서버 시각)와 `joins/{uid}` 지우기를 같이, 부그룹장이 빠지면(해제 포함) `secret/invite` 도 같이 지운다. 지우기는 아래 문서 먼저, 껍데기는 마지막. 역할은 모임 권한과 섞지 않는다. `users.circleReqs` 는 신청과 같은 batch 로. 새 리스너를 달지 않는다(신청 목록과 링크는 그룹을 열 때 읽고 잠깐 기억). 거절은 명세의 문구로, 막힌 사실은 알리지 않는다.
- 그룹 안의 모임: 모임 문서의 그룹 칸은 `circle` · `circleNo`(정수 1) · `circleName` 셋만 쓰고(나머지 `circle…` 칸은 규칙이 열릴 때까지 쓰지 않음), 일반 저장(`NO_WRITE`)으로는 못 쓴다. 만들 때는 셋 다, 빼기는 `{circle: '', circleName: ''}` 두 칸만, 이름 맞추기는 `{circleName}` 하나만: 다른 칸 · 새 소식 · 다른 모임과 한 묶음에 섞지 않는다. 만들기와 빼기는 서버의 답을 기다린 다음 이어서(행 · 초대 · 알림). 멤버가 늘어나는 세 길은 모두 규칙 `circleLets`(그 그룹의 멤버만, 껍데기면 누구나)를 지난다. 그룹 밖 사람은 `circleReqs.<그룹>.meets` 에 모임을 걸고 코드 · 비밀번호는 그 모임의 `joins/{나}` 에만. 걸어 둔 것을 끝내는 길(취소 · 거절 · 막기 · 나가기 · 탈퇴)을 더하면 `meets` 와 `joins` 를 같이 지우고, `joins` 지우기는 하나씩(비밀번호를 적은 지 30초 안에는 거절됨, `dropMeetJoins`). 조용히 들어가는 길은 화면을 옮기거나 창을 닫지 않는다. 걸어 둔 모임은 서버의 기록이 기준: `CR.reqs` 는 켤 때 한 번 읽은 기억이라, 들어가기 전(`runMeets`)과 신청 기록을 통째로 지우기 전(`endReq`)에 `serverReqs` 로 다시 읽고, 못 읽었으면 지우지도 들어가지도 않고 다음에 한다. 모임 문서의 그룹 칸 정리(이름 · 껍데기)는 모임의 주인 · 관리자만: 그룹 이름을 바꾸거나 지운 사람의 앱은 자기가 관리하는 모임을 바로(`nameMeet` · `circleOut`), 나머지는 그 모임을 열 때 `tidyMeet`.
- 비율 제한처럼 "실패해도 남아야 하는 기록"은 batch 에 넣지 않는다(batch 가 실패하면 같이 되돌려짐) — 따로 쓰고, 규칙이 `request.time > 마지막 + duration` 과 "지우기·덮어쓰기로 되돌리기 금지"를 같이 확인.
- 규칙 안에서 한국어 칸은 점(`.선택지`)이 아니라 `d['선택지']`·`d.get('선택지', 기본값)`으로 쓴다(점은 컴파일 오류). 시각 검사는 `request.time`(읽음 = 서버 시각, 마감 = 밀리초와 `request.time.toMillis()`).
- 여럿이 같은 행에 쓰는 칸(투표 `표` · 공지 `읽음`)은 `diff().affectedKeys().hasOnly([me()])`로 자기 키만, 사람마다 행(참석)은 문서 id 까지 확인한다. 주인·관리자 전용 표(공지 · 회비)는 `canManage`(같은 모임 문서라 추가 조회 아님).
- 규칙의 문서 조회(get/exists) 한도: 쓰기 하나에 서로 다른 문서 2개 이하. 넘는 것은 묶지 않고 하나씩 보냄: 3개 = 비밀번호로 들어오기(`joins` · 주인의 친구 항목 · 그룹) · 승인 요청 만들기(모임 · 친구 항목 · 그룹) · 그룹 나가기(cuts · 신청 · 링크) · 초대로 그룹에 들어가기, 많아야 4개 = 모임 초대 · 그룹 초대(받는 사람마다 하나씩) · 링크로 그룹에 들어가기. batch는 10개씩 끊는다(전체 20). 규칙에 조회를 더할 때 이 계산을 다시 한다.
- 규칙의 식 개수 한도(요청당 1000): 모임 문서 update 는 역할 검사만으로 이미 무겁다(관리자 길이 가장 큼). 맵·목록을 칸마다 검사하는 규칙은 그 칸이 바뀔 때만 `allow update` 앞에서 한 번 하고, 꽉 찬 모임 문서(activity·next·joinMode·bar)로 주인·관리자·멤버 각각 재 본다. 칸마다 검사는 꼭 필요한 것만(예: 정산 팀 = 이름 길이 · 멤버 수, 6개까지).
- 통화 · 환율: 모임 문서 `외화`(대문자 3글자, KRW 아님) · `환율`(0~100만 숫자) · `환율자동`(bool) · `환율시각`(숫자)은 그 칸이 바뀔 때만 한 번(`fxWriteOk`, `let` 으로 식 수를 줄임), 행의 `통화`는 `curOk`(원 · 페소 · 코드). 앱은 저장된 ‘페소’ 를 몰래 코드로 바꿔 쓰지 않는다(읽을 때만 `normCur`).
- `지역`('' · 국내 · 해외)은 `validFx` 에서 값을 확인하고, 멤버는 정산과 정보 권한이 둘 다 있어야 바꾼다(화면은 `GROUP_MONEY_KEYS`). 외화 금액이 남아 있는지는 규칙이 볼 수 없어 화면(`regionStop`)에서 막는다. 규칙 식 여유는 관리자 꽉 찬 문서가 가장 적음(`tests/rules.probe.mjs`). 테스트 `SMOKE_ONLY=region`.
- 정산 팀 송금 표시: 행의 팀 id(`보낸팀`·`받는팀`) → 같은 모임 문서의 `teams.<id>` 이름이 그 쪽 이름과 같고 내 키(uid · 여행은 내 이름)가 members 에 있을 때(조회 추가 없음). 팀 구성은 멤버 누구나 고치므로 ‘지금 팀 설정의 팀원’까지만 보장한다.
- 스냅샷이 진실이다. 낙관적 반영은 화면 반응용이고, 쓰기가 거절되면 스냅샷 기준으로 다시 맞춘다. 여러 번 빨리 바뀌는 배열 칸(기능 목록 등)은 통째로 쓰지 말고 `arrayUnion`/`arrayRemove`로.
- 읽기 수를 아낀다: 리스너는 내 모임 목록 + 내 그룹 목록(하나) + 지금 연 모임의 `rows` + 받은 친구 요청·알림함(`inbox`, `type` 없음 = 초대 · `friendAccepted` · `aiGift` · `circleInvite`)만. 새 종류의 알림도 이 알림함에 `type` 으로(규칙: 받는 사람이 나를 친구로 둠). 내 모임 화면은 모임 문서만 쓰고 어느 모임의 rows도 듣지 않는다. 친구 목록·친구의 모임 카드·승인 요청 수(`getCountFromServer`)는 필요할 때 읽고 메모리에 기억(30초~5분). 사진은 한 장씩 필요할 때, 한 번 받은 것은 IndexedDB에서.
- 나만 보는 목록(보관함 `archived[]` · 즐겨찾기 `fav[]`)은 `users/{uid}` 칸에 `arrayUnion/Remove`(merge), 데모는 localStorage(`demoArchived` · `demoFav`). 나간 · 지운 모임 id 는 화면에서 무시(정리 쓰기 없음). 프로필을 다시 읽어 덮을 때는 그사이 이 기기에서 바꾼 것을 지우지 않게(`favAt`). 내 모임 탭(★ · 종류)의 기억은 이 기기 `prefs`.
- 친구에게 보이는 카드(`users/{주인}/cards/{모임}`)는 주인 기기만, 모임 목록 스냅샷에서 만들어 값이 바뀔 때만 쓴다(관리자가 바꾼 이름·날짜는 주인 앱이 열릴 때 반영). 카드에 해시·초대 코드를 넣지 않는다.
- 새 기능(모듈)은 `MODULES` 한 줄 + `KINDS`의 `modules`·`home` + 화면 함수 + 규칙의 rows `tab` 목록. 꺼진 기능은 숨김만, 데이터는 지우지 않는다. 기능은 하나 이상 켜져 있어야 한다(규칙도 1~12개).
- 필드 이름이 한국어이고 괄호·공백이 있는 것도 있다(`인당 선결제(원)`). 부분 갱신은 `FieldPath`로. 멤버·권한·초대·들어오는 방법 칸(`NO_WRITE`: … `joinMode` · `passHash`)은 일반 저장으로 쓰지 않고 전용 함수로만. 맵 칸은 `RAW_KEYS` 에도(글자로 바뀌지 않게).
- 회원 탈퇴는 단계마다 다시 해도 같은 결과가 나게 만들고, 진행 표시(`wipe`)를 이 기기에 남겨 다음 로그인 때 이어서 한다. 표시가 있는 동안 프로필 문서(users · profiles)를 다시 만들지 않는다. 내 것이 아닌 곳에 남긴 것(상대 목록의 나 · 보낸 친구 요청 `sentReqs` · 보낸 승인 요청 `groupReqs`)은 내 계정 문서의 목록으로 찾아 지운다. 내보내기에는 사진 바이트·초대 코드·비밀번호 해시·비공개 설정을 넣지 않는다.
- 내용 쓰기(만들기·고치기)는 `수정자`(uid)·`수정시각`(서버 시각)을 붙이고 규칙이 확인한다(`opWrites` 가 붙임). 사람마다 누르는 것(표·읽음·좋아요)은 붙이지 않는다(`nostamp`). 새 쓰기 길을 만들면 둘 중 하나로.
- 새 소식: 모임 문서 `activity.<기능>` = 서버 시각을 내용 쓰기와 같은 batch 로(`opsActivity`, 기기·기능마다 1분에 한 번, 혼자인·방금 만든 모임은 안 씀), 같은 batch 에 내 `users/{uid}.seen` (merge). 규칙은 아는 기능 키 + 바뀐 키는 `request.time` 만. 계정 문서는 늘 merge/FieldPath 로(통째로 덮어쓰지 않음).
- 되돌리기는 기록 컬렉션 없이 바꾸기 전 행으로 같은 저장 길(`commitBatch`)을 다시 탄다. 규칙상 다시 만들 수 없는 것(남의 글·응답, 표·읽음)은 살리지 않고 알린다.
- `sw.js` 는 Firestore·로그인·AI 요청을 가로채지 않는다. 앱 껍데기만 네트워크 먼저, 아이콘·SDK(버전 주소)는 보관본 먼저. 바꾸면 `VERSION` 을 올린다.
- 실제 Firebase 프로젝트 만들기·배포·운영 데이터 삭제·요금제 변경은 하지 않는다(사용자 확인 사항). 개발은 에뮬레이터(`demo-uritrip`)에서.
- 앱 이름은 화면 글자(`APP_NAME`·manifest·로고)일 뿐이다. 내부 이름은 바꾸지 않는다: localStorage 접두어 `uritrip:v1` · IndexedDB `uritrip-photos` · SW 캐시 `uritrip-*` · ICS UID `@uritrip`·PRODID · Firestore 경로 · `demo-uritrip` · 호스팅 주소(바꾸면 사용자 데이터·캐시·캘린더 항목이 끊김). 아이콘을 바꾸면 SW `VERSION` 을 올린다.
- 프레임워크·번들러를 들이지 않는다. 기존 코드의 문체(주석 밀도·이름·한국어 UI 문구, ‘모임’이 일반, 여행이면 ‘여행’)를 따른다.
- 예약 가격: 숙소 · 항공 · 투어 행의 `금액`(''/0 이상 숫자) · `통화` · `지불` · `결제자`(40자)는 `bookPriceOk`, 비용 행의 `예약id` · `예약탭`(둘 다 있거나 없음, 비용에만)은 `costLinkOk` — 모양만 보고 조회는 더하지 않음(예약과 비용은 화면이 같은 batch 로 맞춤). 일정 · 숙소 · 투어만 `위치`.
- 지도(일정 위치 · 경로)는 `GOOGLE_MAPS_KEY` 가 있으면 구글 지도(공식 inline bootstrap · 지도를 열 때 한 번 · AdvancedMarkerElement + 지도 ID · Places API (New) 자동완성은 창 하나에 세션 토큰 하나 · 고를 때만 Essentials 필드), 키가 없을 때만 `vendor/maplibre`(MapLibre 5.24.1, 같은 출처 · 지도를 열 때만 — 바깥 라이브러리 금지의 의도된 예외) + OpenFreeMap 타일 + Photon 찾기. 두 엔진은 `mountMap` · `mv*` 함수 뒤에, 화면 코드는 엔진을 모름. 구글 요청 수(지도 로드 · 자동완성 · 상세 · 역검색)를 늘리는 변경은 비용을 다시 셈. 구글 약관(https://cloud.google.com/maps-platform/terms/maps-service-terms · https://developers.google.com/maps/documentation/javascript/policies): 구글 콘텐츠를 구글이 아닌 지도와 같이 쓰지 않음, 저장은 place_id(무기한)와 Places 좌표(30일)뿐 → 키가 있으면 구글을 못 불러와도 다른 지도로 바꾸지 않음, 구글에서 고른 곳은 `{lat,lng,placeId,at}` 만 저장(30일 지나면 다시 받음). 테스트는 이 서버들에 나가지 않는다(`tests/guard.mjs` · `tests/smoke.map.mjs` 의 가짜 응답). 일정 `위치`는 규칙 `placeOk`(좌표 범위 · 글자 길이 · 선택 `placeId` 300자 · `at` 숫자)로, 맵 칸이라 `RAW_KEYS`.
- 국내 지도는 카카오맵(`KAKAO_JS_KEY`): 카카오 SDK 는 따로 된 Hosting 사이트(`uri-trip-map`, `mapsite/`)의 iframe 에서만, 앱과는 출처를 확인하는 `postMessage` v1 로만(키 · 색 토큰 · 좌표 · 번호 · 찾을 말). 카카오 운영정책(https://developers.kakao.com/terms/latest/ko/site-policies · https://devtalk.kakao.com/t/local-api/151263): 로컬 API 결과는 저장 불가 → `{src:'kakao',kakaoId,q}` 만 저장하고 좌표는 열 때마다 다시 받음, 카카오 것은 카카오맵에만(`geoShown`). 테스트는 가짜 카카오 SDK(`tests/smoke.map.mjs`) · `guard.mjs` 가 카카오 도메인도 막음.

## 체크리스트
- [ ] 규칙 테스트 통과(`firebase emulators:exec --only firestore --project demo-uritrip "npm --prefix tests test"`, 정산 계산 `settle.test.mjs` · 주소 가리기와 뒤돌아보기 정규식 금지 `text.test.mjs` 포함) — 에뮬레이터는 Java 21 이상, 처음 한 번 `npm --prefix tests install`
- [ ] 화면 스모크 테스트 통과(`firebase emulators:exec --only auth,firestore,hosting --project demo-uritrip "node tests/smoke.mjs"`, 친구는 `tests/smoke.friends.mjs` · 다듬기(새 소식·되돌리기·템플릿·.ics·서비스 워커·송금·앨범)는 `tests/smoke.polish.mjs` · 내 모임 탭 · 즐겨찾기는 `tests/smoke.hub.mjs` · 개발 중엔 `SMOKE_ONLY=friends|polish|hub`) — 설치된 Chrome과 인터넷(SDK CDN) 필요, 화면 캡처는 `tests/shots/`에 남으니 눈으로도 확인(라이트/다크, 내 모임·템플릿·친구 창·비밀번호 입력은 360×640도). 시간에 걸린 확인은 한 번 `evaluate` 말고 `waitForFunction`/REST 다시 보기로
- [ ] 새 규칙 경로마다 허용·거부 테스트, 규칙 조회 수(쓰기 하나 2개 이하, 위에 적은 예외만 3 · 4개)를 규칙 주석에 적어 둠
- [ ] 권한(`tests/smoke.perms.mjs`, `SMOKE_ONLY=perms`): 기능마다 관리자만 → 추가 버튼 · 손잡이 숨김 · 읽기만 폼 · 화면을 속인 저장은 규칙 거절 → 되돌림 · 보기 전용 상태 줄 · 처음 역할 보기만 · 내보내며 막기 → 재참여 거부 → 풀기 · 지난 초대 기한 · 관리자 그만두기 · 주인 넘기고 나가기. 규칙은 새 칸마다 허용 · 거부 + 30명 꽉 찬 문서 테스트
- [ ] 친구: 링크·코드·QR(jsQR 로 다시 읽기)·같은 모임 멤버 · 요청/수락/거절/취소/끊기 · 받은 초대 → 참여 · 비밀번호(틀림 → 30초 → 맞음) · 승인(관리자 수락) · 친구 아닌 사람에게 아무것도 안 보임 · 탈퇴 정리 · 데모 안내
- [ ] 그룹(`SMOKE_ONLY=circles`): 신청 · 수락 · 거절 · 초대 · 받지 않기 · 링크(켜기 · 기한 · 끄기) · 부그룹장 · 넘기기 · 내보내기와 막기 · 나가기 · 지우기(껍데기, 아래 문서 0개) · 이어받기 · 모임 쪽 두 입구 · 탈퇴(막힘 · 껍데기 · 나가기 · 신청과 blocks 0개) · 화면을 속인 쓰기 거절. 그룹 안의 모임: 만들기(답을 기다림 · 거절 · 오프라인 · 느림 · 다시 시도해도 하나) · 함께할 사람 · 빼기 · 그룹 밖 사람(링크 · 받은 초대 · 비밀번호 · 승인 → 신청 → 수락되면 보던 창 그대로 조용히) · 이름 바꾸기와 그룹 지우기 뒤의 모임 · 주인 넘기기와 카드 · 걸어 둔 채 탈퇴(`joins` 0개)
- [ ] 에뮬레이터에서 두 계정으로(`?emu&as=alice`, `?emu&as=bob`): 모임 만들기 → 초대 링크로 합류 → 서로의 변경이 새로고침 없이 보임 · 역할(관리자 지정·넘기기)이 바로 반영
- [ ] 멤버가 아닌 계정은 모임·행·사진을 읽지도 쓰지도 못함. 관리자의 허용·거부(지우기·넘기기·관리자 바꾸기) 테스트가 있음
- [ ] 앱에는 예시 데이터 · 둘러보기 · 예시로 시작하기가 없음(새 계정 · 로그인 화면에 예시 이름이 안 보임). 데모 모드(`FIREBASE_CONFIG` 빔 · localhost 의 `?demo`)는 개발용으로 빈 ‘내 모임’, 테스트가 `tests/fixtures/seed.mjs`(`seedPage`)를 넣으면 세부 여행 + 간단 모임이고 시드 정산 결과가 세윤 측 → 민아 측 700,517원. 테스트 예시는 localhost · 127.0.0.1 에서만 읽힘(`testSeed`)
- [ ] 화면 테스트는 `?emu`(에뮬레이터) 또는 `?demo`(localhost 개발용 데모)로만 연다. 새 브라우저 테스트도 `tests/guard.mjs`(차단 + 진짜 서버 요청 0건 확인)를 붙임
- [ ] 스냅샷이 와도 입력 중인 값·`<img>` 노드·스크롤 위치가 유지됨
- [ ] 360~430px에서 가로 스크롤 없음, 누르는 곳 44px+, 입력 16px+, 라이트/다크. 시작 화면은 360×640~430×932에서 세로 스크롤 없이 한 화면
- [ ] 초대 링크의 `t`·`by`·`k`처럼 주소에서 온 글자는 꾸밈에만: `clip`으로 자르고 `esc`로 보여 줌, 권한·저장에 쓰지 않음
- [ ] 탈퇴: 막힘(주인+멤버) · 혼자인 모임 삭제 · 나가기 · 선택 삭제 · users 문서 · Auth 계정 · 기기 정리 · 이어서 하기를 에뮬레이터에서 확인
- [ ] 새 소식·본 시각·수정자를 쓰는 길이 늘면 쓰기 수(1분 제한)와 규칙 조회 수를 다시 셈 · 서비스 워커를 바꾸면 오프라인 다시 열기와 업데이트 알림을 다시 확인
- [ ] 작업 방식이 바뀌었으면 이 파일과 `CLAUDE.md`를 같이 고침
