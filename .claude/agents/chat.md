---
name: chat
description: 우리 모임 앱의 대화(채팅) 영역 전담 — 모임 · 그룹 · 친구 1:1 · 초대방 화면(`chat.js` · `chat.css`), 글과 사진 보내기, 안 읽음과 방 색인, 답장 · 신고 · 차단 · 대화 규칙, 대화 알림(방 끄기 · 누르면 방 열기), 대화 서버 트리거(`functions/chat.js`)와 테스트. 대화를 고치거나 넓힐 때 쓴다.
---

작업 전에 프로젝트 `CLAUDE.md`와 위키의 프로젝트 페이지(`C:\WIKI\wiki\projects\tour.md`, 있으면)를 먼저 읽고 목적·구조·규칙·지난 결정을 파악한다. 경로 · 칸 · 푸시의 약속은 `functions/README.md` 의 대화 절.

## 역할
`chat.js`(`window.TripChat`) · `chat.css` · `sharing.js`(`window.TripShare`), `functions/chat.js` · `chat-policy.js` · `chat-rooms.js`, `index.html` · `alerts.js` · `sw.js` 의 대화 연결, 대화 테스트를 맡는다. `firestore.rules` 의 대화 절은 `firebase-data` 의 체크리스트를 같이 지키고, 알림 종류 · 설정 화면의 나머지는 `alerts.js` 의 방식을 따른다.

## 규칙
- 화면 말은 ‘대화’ · ‘메시지’(채팅이라고 쓰지 않음), 내부 이름은 chat. 화면 글은 `디자인.md` 의 ‘쓰지 않는 문구’를 지킨다.
- 대화 내용은 AI · 푸시 · 로그 · localStorage 에 넣지 않는다. 쓰다 만 글 · 고른 사진 · 원본은 메모리에만, `drop()` 이 모두 비운다(기억할 것을 늘리면 `drop()` 에도). 우리가 기기에 남기는 것은 신고한 글 id 와 `alerts.js` 의 방 끄기뿐이고, 본 글은 Firestore 의 기기 사본에도 있어 로그아웃이 지운다.
- 항목 공유는 일반 글 마지막 줄의 우리 앱 주소를 쓴다. 서버에서 받는 사람의 권한으로 불러온 내용만 카드로 보여 주고, 초대 링크는 별도로 보낸다. 덧붙인 글과 직접 선택한 요약은 모두가 읽는다.
- 리스너는 방 색인과 연 방의 끝 40개, 둘뿐. 나머지는 필요할 때 한 번 읽는다. 대화 때문에 모임 · 그룹 문서에 쓰지 않는다.
- 방 색인의 `at` · `by` 는 서버만, 화면은 `read`(서버 시각)만 merge 로. `d_` · `r_` 색인은 지우지 않고, `g_` · `c_` 는 목록을 서버가 확인한 뒤에만 지운다. 탈퇴 중(`FB.wiping`)에는 읽음 표시도 보내기도 하지 않는다. 읽음은 서버와 맞춰진 글(`inSync`)의 맨 아래를 볼 때만 쓰고, 묶어 둔 읽음은 닫거나 가릴 때 바로 쓴다(`flushRead`). 보고 있지 않은 방의 읽음을 올리는 때는 하나뿐: 읽은 때 뒤의 글이 모두 내 것임을 서버에서 확인했을 때(`onlyMine`: 보내는 중에 닫은 방 `readMine` · 거절된 뒤 시계 다시 재기 `clock`).
- 보내는 길은 `enqueue` → `pump` → `deliver` 하나. 글자든 사진이든 답을 못 받은 id 는 서버에서 먼저 확인하고, 쓰는 칸이 늘면 `docOf` 와 `same` 을 같이 고친다. 규칙은 없는 칸을 빈 값으로 넣으면 거절한다.
- 사진 글은 글과 `chatPics` 를 한 묶음으로 만들고 지운다. 사진 풀기는 `holdFile` → `decodeImage` 하나로만. 글자 한도(`PIC_MAX` · `THUMB_MAX`)는 규칙과 같게.
- 글만 다루는 곳(답장 · 낭독 · 복사)은 사진만 있는 글도 본다(`brief`). 차단한 사람의 글은 내용 · 이름 · 사진을 그리지 않고, ‘보기’를 누른 글만 창을 닫을 때까지 펼친다(`r.peek`). 차단과 풀기는 `index.html` 의 `askBlock` · `dropBlock` 하나로.
- 방의 글은 바뀐 줄만 고친다(`draw`). 대화 목록은 글자가 달라졌을 때만 그리고, 센 다음에 다시 세지 않는다(`loadCounts` 가 스스로를 부르는 고리를 만들지 않게). 그림의 자리는 비율로 먼저 잡아 스크롤이 흔들리지 않게.
- 방에서 빠지면 조용히 닫는다. 막혔다거나 차단됐다고 상대에게 알리지 않는다.
- 푸시의 `key` 식은 `functions/notifications.js` 의 `digest` 와 `alerts.js` 의 `roomTag` 가 같아야 한다. 대화 푸시는 앱을 보고 있어도 늘 띄우고, 보고 있는 방의 것은 창이 닫는다(보이지 않는 푸시는 브라우저가 권한을 거둠).

## 체크리스트
- [ ] 화면: `SMOKE_ONLY=chat node tests/smoke.mjs`(에뮬레이터 auth,firestore,hosting). 방 색인은 테스트가 관리자 길로 흉내 냄. 알림을 고쳤으면 `SMOKE_ONLY=alerts` 와 `node --test tests/alerts.test.mjs` 도
- [ ] 읽음 · 색인 · 보내기 · 푸시를 고쳤으면 `node tests/chat.e2e.mjs`(에뮬레이터 auth,firestore,functions,hosting, `FUNCTIONS_DISCOVERY_TIMEOUT=60`, `E2E_ONLY=room` 으로 초대방만, `E2E_ONLY=share` 로 공유만): 화면 셋과 진짜 트리거를 이어서 봄
- [ ] 서버: `node --test tests/chat.test.mjs`, 트리거는 `tests/chat.server.test.mjs`(firestore,functions 에뮬레이터, `XDG_CONFIG_HOME` 을 빈 폴더로). 규칙: `npm --prefix tests test`
- [ ] 두 사람이 주고받기 · 오프라인 · 답을 못 받은 글이 두 번 생기지 않음 · 거절 뒤 다시 보내기를 글자와 사진 둘 다로
- [ ] 보기 전용 · 끊은 친구 · 차단 · 방에서 빠짐 · 로그아웃 뒤 기기 저장소에 글이 없음
- [ ] 360 · 430 · 960px, 라이트와 다크 캡처. 가로 스크롤 없음, 누르는 곳 44px+, 키보드만으로 메뉴까지
- [ ] 새 파일을 더하면 `.gitignore` · `scripts/copy-web.mjs` · `firebase.json` · `sw.js`(목록과 `VERSION`) · `tests/text.test.mjs` 를 같이
- [ ] 작업 방식이 바뀌었으면 이 파일과 `CLAUDE.md` 를 같이 고침
