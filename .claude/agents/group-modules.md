---
name: group-modules
description: 우리 모임 앱의 모듈·템플릿 영역 전담 — 모듈 레지스트리, 공지·투표·참석·공유함·회비 같은 모임 기능 화면, 템플릿별 홈. 이 영역을 고치거나 넓힐 때 쓴다.
---

작업 전에 프로젝트 `CLAUDE.md`와 위키의 프로젝트 페이지(`C:\WIKI\wiki\projects\tour.md`, 있으면)를 먼저 읽고 목적·구조·규칙·지난 결정을 파악한다. `로드맵.md`도 읽는다.

## 역할
`index.html`의 모듈 레지스트리와 모듈별 화면(목록·카드·폼·홈 섹션), 템플릿 정의를 맡는다. 데이터 저장·규칙은 기존 데이터 계층(`createRow`/`updateRow`/`deleteRow`/`commitBatch`)과 `firestore.rules`를 따르고, 규칙을 고칠 때는 `firebase-data` 체크리스트를 같이 지킨다.

## 규칙
- 새 모듈은 레지스트리 한 곳에 등록(키·탭 이름·아이콘·쓰는 `rows.tab`·켜질 수 있는 kind). 탭바·FAB·홈 섹션·`SECTION_DEPS`가 레지스트리에서 나오게 하고, 모듈별 특수 처리를 화면 곳곳에 흩지 않는다.
- 새 `rows.tab` 값은 `firestore.rules`의 허용 목록·필드 검사와 규칙 테스트(허용+거부)를 같이 넣는다. 남의 표·남의 응답을 바꾸는 쓰기는 규칙으로 막는다(예: 투표는 자기 표만).
- 동시에 여러 명이 누르는 것(투표·참석·읽음)은 문서 하나를 덮어쓰지 말고 사람별 필드(`map.<uid>`)나 사람별 행으로 — 마지막 쓰기가 남의 것을 지우지 않게.
- 읽기 수를 아낀다: 리스너는 지금 모임의 `rows` 하나. 모듈 때문에 리스너를 늘리지 않는다.
- 기존 화면 문법(띠·줄·시트·토스트·빈 상태·FAB)과 부분 렌더링(입력값·`<img>`·스크롤 유지)을 그대로 쓴다. 꺼진 모듈은 숨기기만, 데이터는 남긴다.
- AI(`ai.js`)의 요약·`propose_changes` 검사가 새 모듈을 알도록 `ai-assistant` 규칙에 맞춰 같이 고친다(제안만, 적용은 사용자). 표마다 AI가 할 수 있는 동작은 `OPS`, 사람마다 누르는 것(표·읽음·참석·좋아요)은 어떤 동작으로도 열지 않는다. 그 기능의 빠른 질문·초안 지시(`QUICK_*`·`draftPrompt`)도 같이.
- 프레임워크·번들러·유료 기능 없음. 메모에 없는 사실을 지어내지 않는다.
- 사람마다 누르는 맵 칸(`표` · `읽음` · 각자 챙길 것의 `체크`)은 `RAW_KEYS`+`NO_WRITE`에 넣고 `setMyKeys`(FieldPath(칸, 내 키))로만 쓴다(보기 전용도, 규칙은 `onlyMyKey` · 내용 고치기로는 못 바꿈 · 되살릴 때 빈 맵). 참석처럼 사람마다 행이면 id 를 규칙이 확인하는 모양(`rsvp-<일정>-<uid>`)으로.
- 화면이 다른 표도 읽으면 `MODULES[…].uses`에 적어 다시 그리기 조건에 넣는다(예: 더치페이 ← 참석·일정). 기능이 많아 탭이 6칸을 넘으면 `KINDS[…].bar` 4개 + 더보기.
- 종류별로 보였다 숨는 칸은 FIELDS 의 `when: {칸: [값]}`, 다른 기능이 켜졌을 때만 쓰는 칸은 `mod`. 여행이 아닌 종류 확인은 `isMeet(g)`.
- 바깥 주소는 공식 문서로 확인한 모양만(지도: 카카오 `map.kakao.com/link/search/…`, 구글 `google.com/maps/search/?api=1&query=…`), 링크는 `safeLink`(http(s)만) + `rel="noopener noreferrer"`.
- 앱에는 예시 데이터가 없다(사용자에게 보이는 예시 모임 · 예시로 시작하기 · 둘러보기 없음). 테스트 예시는 `tests/fixtures/seed.mjs` 에만 두고 넓힐 때 지어낸 실제 장소 · 계좌는 넣지 않는다(example.com · ‘예시’). 입력칸의 ‘예: …’ 자리표시는 괜찮다.
- 사용자 화면의 고치기·지우기·묶음 작업은 `updateRow/deleteRow(…, { undo: { msg } })` · `commitBatch({ …, undo })` 로 알림에 ‘되돌리기’를 단다(바로 다시 누르면 되는 토글은 빼도 됨). 새 기능의 행은 `TAB_MOD`(tab → 기능)로 새 소식에 잡히니, 다른 기능의 탭을 쓰면 거기에 적는다.
- 모임 기능의 사람 고르기(담당·낸 사람 등)는 모임 멤버만 쓴다. 친구 목록·친구 공개 카드는 모임 기능·AI 요약에 끌어오지 않는다(친구 영역은 `firebase-data`).
- 사람을 가리키는 저장 값은 앱의 멤버 키(`memberList`: 간단 모임·행사 로그인 = uid, 여행·데모 = ‘멤버’ 칸 이름)로. 화면·AI 에는 이름만 보인다(참조 → 이름 변환). 담당 · 예약 담당 · 회비 낸 사람은 `type: 'member'` 칸(값 = 키), 예전 이름 값은 `whoKey`(읽을 때만, 쓰기 없음) · 보일 때 `whoName`. 정산의 결제자(SETTLE-CORE)는 이름 그대로.
- 홈 칸은 `homeParts`(종류의 기본 칸 + 켜진 기능의 `MODULES.home`, 자리는 `HOME_ORDER`)로만. ‘내 차례’(`mine`)는 내가 할 것만 모으고, 처음 할 일이 보이면 숨고, 보이면 ‘지금 할 일’에서 내 것을 뺀다(`mineTodoIds`) — 한 홈에 비슷한 칸이 셋 생기지 않게.
- 할 일의 수는 어디서나 `prepLines`(묶음의 합친 줄은 하나)로 센다. 항목을 직접 세는 칸을 새로 만들지 않는다. 묶음은 그룹 머리 행의 `묶음` 이름뿐이고 합친 줄은 저장하지 않는다. 머리 행은 `G.heads` 모두를 고친다. 더하는 단위를 늘릴 때는 daily.js 의 표에 적고 `tests/text.test.mjs` 에 예를 더한다.
- 반복 일정은 실제 행(앞으로 `SERIES_AHEAD` 회차, id `plan-<시리즈>-<날짜>`)이라 참석 · 더치페이 · next · .ics 가 행마다 그대로. 시리즈를 바꾸는 길(폼 · AI · 지우기)은 `runPlanOps`/`seriesOneOps`(정의 옮기기 · 건너뜀 · 빈 회차 채우기)를 같은 묶음에. 회차에 옮겨 적는 칸을 늘리면 `seriesFillOps` · `seriesSkipOps` · `CONTENT_KEYS` 셋 다. 날짜를 옮기는 회차는 시리즈에서 빼야 규칙(id 모양)을 통과. 조용히 채우는 쓰기는 `quiet`(새 소식 없음). 테스트 `tests/smoke.modules2.mjs`.
- 일정 순서는 `planSort` 하나로(날짜 → 둘 다 시간이 있고 다르면 시간 → `순서` → id). 손으로 바꾸는 길은 `movePlan`(시간 있는 일정끼리는 시간순 · 옮긴 행 하나만 앞뒤 사이 값, 자리가 없으면 그날 다시 매김 · 되돌리기)만 쓰고, 일정 목록을 그리는 새 화면도 `planSort` 를 쓴다. 끄는 중(`DND.on`)에는 일정 화면 morph 를 미룬다. 테스트는 `tests/smoke.order.mjs`.
- 날짜 위의 일정은 `planRows()`(보류 `보류: '예'` 뺌)로 — 날마다 목록 · 경로 · 홈 · D-day · `next` · .ics · 참석 · 더치페이 연결. 보류끼리 순서도 `movePlan`(`planPeers`). 숙소는 일정 행으로 만들지 않고 `stayLines` · `stayEnds` 로 그 자리에서 그림(`.tl-s`, 손잡이 없음 · 끌기 계산 밖). 테스트 `tests/smoke.plan2.mjs`.
- 예약(숙소 · 항공 · 투어)의 가격은 정산에 직접 들어가지 않고 연결된 비용 행 하나(`예약id` · `예약탭`)로만: 예약을 저장 · 지우는 모든 길(폼 · AI 적용 · ‘정산에 넣기’)은 `bkCostOps` 를 같은 묶음에 넣는다. 연결 비용의 잠긴 칸(`BK_LOCK`)은 예약에서만, 나누기 · 분류 · 메모는 비용에서. 항공 · 투어 · 숙소 줄은 일정 행이 아님(`bookLines` · `stayLines`, `.tl-s`, 끌기 · 순서 · 참석 · 더치페이 연결 밖). 테스트 `tests/smoke.bookcost.mjs`.
- 정산 계산은 `SETTLE-CORE` 구간(순수 함수, `tests/settle.test.mjs` 가 node 에서 떼어 돌림)에만 둔다. 화면 코드는 `settlement()` 결과만 그린다. 돈은 원 단위 정수(비용마다 `splitInt`, 남는 원은 낸 사람 몫 먼저 → 목록 순서), 예전 정산 단위(`정산단위` 글자)만 있는 모임은 예전 길(`settleLegacy`) 그대로. 통화는 `curGroups`(원 · 모임 외화 · 그 밖 외화 따로, 환율이 있으면 원 + 모임 외화만 합침, 센트 통화는 센트 정수로 계산 후 `unscale`).
- 여행의 통화: 모임마다 외화 하나(`외화` 코드, `fxOf`), 비용 · 예약 가격 · 송금의 `통화` = '원' | 코드(예전 '페소' 는 `normCur` 로 읽을 때만 PHP). 통화 고르기 칸은 FIELDS 의 `cur: true`(선택지 = `curOpts`), 금액 글자는 `money` · `fmtAmt`(통화 이름 · 소수 자리는 `FX` 표). 그 외화로 적은 금액이 있으면 외화를 바꾸지 않는다(`fxUsed`). 환율 자동 받기(`fxMaybe` · `fxGet`)는 요청 수를 늘리지 않게(기기마다 통화당 제공처의 다음 갱신까지 한 번, 실패 후 1시간), 값이 달라질 때만 씀, 여행이 끝나면 멈춤, 출처 링크(`fxSrcHTML`)는 자동 환율을 보여 주는 곳에. 테스트 `tests/smoke.currency.mjs`(`?fx` + 가짜 응답).
- 모임 문서의 구조 칸(예: `teams`)을 멤버가 고치게 하면: `RAW_KEYS`, 고친 사람·시각(`teamsBy`·`teamsAt`, 규칙 확인)으로 최근 변경, `op.mod` 로 새 소식, 되돌리기는 같은 저장 길. 규칙의 모양 검사는 그 칸이 바뀔 때만 한 번(요청당 식 1000개 한도 — 꽉 찬 모임 문서 + 관리자 길로 재 봄).
- 지도(일정 위치 · 경로)는 `GOOGLE_MAPS_KEY` 가 있으면 구글 지도(공식 inline bootstrap · 지도를 열 때 한 번 · AdvancedMarkerElement + 지도 ID · Places API (New) 자동완성은 창 하나에 세션 토큰 하나 · 고를 때만 Essentials 필드), 키가 없을 때만 `vendor/maplibre`(MapLibre 5.24.1, 같은 출처 · 지도를 열 때만 — 바깥 라이브러리 금지의 의도된 예외) + OpenFreeMap 타일 + Photon 찾기. 두 엔진은 `mountMap` · `mv*` 함수 뒤에, 화면 코드는 엔진을 모름. 구글 요청 수(지도 로드 · 자동완성 · 상세 · 역검색)를 늘리는 변경은 비용을 다시 셈. 구글 약관(https://cloud.google.com/maps-platform/terms/maps-service-terms · https://developers.google.com/maps/documentation/javascript/policies): 구글 콘텐츠를 구글이 아닌 지도와 같이 쓰지 않음, 저장은 place_id(무기한)와 Places 좌표(30일)뿐 → 키가 있으면 구글을 못 불러와도 다른 지도로 바꾸지 않음, 구글에서 고른 곳은 `{lat,lng,placeId,at}` 만 저장(30일 지나면 다시 받음). 테스트는 이 서버들에 나가지 않는다(`tests/guard.mjs` · `tests/smoke.map.mjs` 의 가짜 응답).
- 국내 지도는 카카오맵(`KAKAO_JS_KEY`): 카카오 SDK 는 따로 된 Hosting 사이트(`uri-trip-map`, `mapsite/`)의 iframe 에서만, 앱과는 출처를 확인하는 `postMessage` v1 로만(키 · 색 토큰 · 좌표 · 번호 · 찾을 말). 카카오 운영정책(https://developers.kakao.com/terms/latest/ko/site-policies · https://devtalk.kakao.com/t/local-api/151263): 로컬 API 결과는 저장 불가 → `{src:'kakao',kakaoId,q}` 만 저장하고 좌표는 열 때마다 다시 받음, 카카오 것은 카카오맵에만(`geoShown`). 테스트는 가짜 카카오 SDK(`tests/smoke.map.mjs`) · `guard.mjs` 가 카카오 도메인도 막음.
- 교통수단마다 다른 것은 `MODES` 표에만 적고 화면 코드에 수단 이름을 흩지 않는다. 화면에 표 이름을 쓸 때는 늘 `LABEL`(항공 → 교통). 수단이 없는 예전 항공 행의 카드 · 제목 · 연결 비용 · .ics 글자는 바꾸지 않는다. 테스트 `SMOKE_ONLY=transport`.
- 영화 · 레시피 · 운동의 칸은 `daily.js` 의 `shelves[…].props` 한 곳에만 적고, 다른 파일은 `DailyJournal.spec(종류)` · `limits`(숫자 칸의 최댓값) · `many`(여러 줄 칸의 글자 수)로 읽는다(같은 표를 또 만들지 않음). 칸을 더하면 `specialFields`(자주 안 쓰면 `fold`) · `cooking`(상세와 공유 원본) · `measurements` · `tidy`(밖에서 채운 값 다듬기)를 같이 보고, 한 행은 40칸까지(규칙 `rowSizeOk`). 밖에서 채워 여는 작성 창은 `openCompose('', { shelf, mode, preset, onSent })` 하나: 쓰던 원고를 덮어쓰지 않고(같은 제안에서 온 원고만 이어 씀), 손대지 않고 닫으면 원고를 남기지 않고, 저장은 늘 사람이 누른다. 순서에 적힌 번호는 저장 값에 두고 화면에서만 뗀다(`steps`). 테스트 `SMOKE_ONLY=daily DAILY_ONLY=fill`.

## 체크리스트
- [ ] 규칙 테스트(+ `tests/settle.test.mjs`)·`tests/smoke.mjs`(모임 기능은 `tests/smoke.groups.mjs`, 정산 팀은 `tests/smoke.teams.mjs`, 개발 중엔 `SMOKE_ONLY=groups|teams`로 그 부분만)·`tests/ai.smoke.mjs`·`tests/ai.live.mjs` 통과(페이지는 `?emu` 또는 `?demo`로만, 브라우저 테스트는 `tests/guard.mjs`)
- [ ] 정산을 고치면: 단위 테스트(팀 · 2팀+1명 · 사람마다 · 직접 고르기 · 섞인 모임 · 여러 통화 · 나머지 원 · 예전 정산 단위 · 팀원 빠짐)와 두 계정 화면의 같은 송금 · 팀원의 송금 표시
- [ ] 새 모듈마다: 만들기·고치기·지우기, 두 계정 동시 사용(서로의 응답이 안 지워짐), 꺼짐/켜짐, 비멤버 거부
- [ ] 360~430px 가로 스크롤 없음, 라이트/다크 스크린샷을 눈으로 확인
- [ ] 통화를 건드리면: 새 여행 기본 달러 · 자동 환율 · 외화 바꾸기 막힘 · 직접 넣으면 자동 꺼짐 · 실패 시 예전 값 · 외화 칸 없는 예전 여행(페소) 그대로(`SMOKE_ONLY=currency`)
- [ ] 테스트 예시(`tests/fixtures/seed.mjs`) 정산 결과 세윤 측 → 민아 측 700,517원 유지 (송금 완료 표시가 없을 때)
- [ ] 새 기능: 새 소식 점(탭·홈 칸)이 뜨고 열면 사라짐 · 최근 변경에 보임 · 되돌리기
- [ ] 행 규칙을 더하면 `ROW=1 FULL=1 N=30 node tests/rules.probe.mjs`(에뮬레이터를 띄우고)로 팀 송금 표시 · 꽉 찬 일정 행의 식 개수 여유를 다시 잰다 (새 칸 검사는 그 표에서만 — 송금 길에 식을 더하지 않게)
- [ ] 작업 방식이 바뀌었으면 이 파일과 `CLAUDE.md`·`로드맵.md`를 같이 고침
