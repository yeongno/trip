# AI 서버와 클라이언트의 약속

서버가 쥔 키로 Claude 를 부르고 사용량을 남긴다. 이 문서가 서버(`functions/`)와 앱(`ai.js`) 사이 약속의 기준이다. 숫자의 원본은 `config.js`.

## 주소

| | |
|---|---|
| 운영 | `https://asia-northeast3-uri-trip-yeongno.cloudfunctions.net/ai` |
| 에뮬레이터 | `http://127.0.0.1:5001/demo-uritrip/asia-northeast3/ai` |

운영 주소는 배포가 끝날 때 CLI 가 찍어 주는 것으로 확인한다. Hosting rewrite 는 쓰지 않는다. 허용 출처는 운영 호스팅 주소 둘(안드로이드 앱도 같은 출처), 에뮬레이터에서만 `localhost` · `127.0.0.1`.

모든 요청에 `Authorization: Bearer <Firebase ID 토큰>`.

| 길 | 하는 일 |
|---|---|
| `POST /chat` | 질문의 요청 하나 |
| `GET /status` | 남은 무료 질문과 지갑 보기 |
| `POST /redeem` | 코드로 지갑 채우기 |
| `POST /wallet/close` | 지갑 닫기(회원 탈퇴의 맨 처음) |

## 등급과 내는 길

- 등급은 둘: `basic`(기본)과 `smart`(SMART). 응답에는 등급 이름만 있고 모델 이름은 없다(제공사의 `message_start` 에 든 `model` 도 등급 이름으로 바꿔 보낸다).
- 내는 길은 둘: `free`(무료 분량)와 `wallet`(그 사람의 지갑). 질문의 **첫 요청에서** 정하고 그 질문의 이어지는 요청은 끝까지 같은 등급, 같은 길을 쓴다. 도중에 `tier` 를 바꿔 보내도 무시한다.
- `basic` 은 무료 분량이 남았으면 무료, 아니면 지갑. 무료 분량이 남았어도 하루 무료 질문 수를 넘었거나 무료 예산이 끝났으면 지갑으로 낸다(잔액이 없으면 그 까닭의 오류).
- `smart` 는 늘 지갑. 무료 분량을 쓰지도 새 모임의 무료 분량을 받지도 않는다.
- 영수증(`kind: receipt`)도 같은 규칙이다.
- 지갑에서는 횟수가 아니라 요청마다 실제 사용량의 원가를 뺀다. 답이 끝난 뒤에 빼고, 잔액은 0 아래로 내려가지 않는다. 모자란 양은 나중에 청구하지 않는다.

## POST /chat

`content-type: application/json`, 6MB 까지.

```json
{
  "group": "모임 id 또는 _hub",
  "turn": "질문 id. 영숫자와 - _ 로 8~40자",
  "kind": "chat | draft | receipt | places | trip",
  "tier": "basic | smart",
  "request": { "system": "…", "messages": [], "tools": [], "tool_choice": {}, "max_tokens": 8192 }
}
```

- `request` 는 Anthropic Messages API 모양. `system` · `tools` · `tool_choice` · `max_tokens` 는 없어도 된다.
- `messages`: 60개까지, `user` 로 시작하고 `user` 로 끝난다. 블록은 `text` · `image`(base64 만) · `tool_use` · `tool_result` · `thinking` · `redacted_thinking`.
- `tools`: `name` · `description` · `input_schema` · `eager_input_streaming` 만 쓴다. `web_search_*` 처럼 `type` 이 붙은 서버 도구가 하나라도 있으면 400.
- 모델 · `stream` · 출력 상한(8192) · `cache_control` 은 서버가 정한다. 그 밖의 칸(`model` 등)은 버린다.
- 모르는 `kind` 는 `chat` 으로 센다. `tier` 가 없거나 모르는 값이면 `basic`.
- `smart` 에는 `tool_choice` 의 `any` · `tool` 을 보내지 않는다. 그 모델이 거절해서 502 가 된다(`auto` · `none` 은 됨).

응답은 `text/event-stream`. 제공사의 이벤트를 받은 글자 그대로 흘리고(위의 `model` 만 바꿈), 앞뒤에 서버 이벤트가 붙는다.

```
event: quota
data: {"left":2,"limit":3,"tier":"basic","pay":"free","wallet":{"left":440000,"top":440000,"about":{"basic":203,"smart":10}}}

…message_start 부터 message_stop 까지 제공사 이벤트…

event: quota
data: { 같은 모양, 이 요청의 원가를 뺀 뒤의 지갑 }
```

| 칸 | 뜻 |
|---|---|
| `left` · `limit` | 이 모임(또는 `_hub`)의 무료 질문. 지갑으로 낸 질문에도 무료 쪽 수를 그대로 준다 |
| `tier` | 이 질문의 등급 |
| `pay` | 이 질문을 낸 길 `free` · `wallet`. 나중에 값이 늘 수 있으니 모르는 값은 무료가 아닌 것으로 본다 |
| `wallet.left` · `wallet.top` | 잔액과 게이지의 가득 찬 눈금(마지막으로 채운 직후의 잔액). 게이지 = `left / top`, `top` 이 0 이면 지갑이 없음. 원가 단위라 숫자를 화면에 그대로 쓰지 않는다 |
| `wallet.about` | 등급마다 "보통 N번쯤"의 N(내림). `left` 가 0 보다 큰데 N 이 0 이면 "조금 남음"으로 |

끝의 `quota` 는 `message_stop` 뒤에만 온다. 답이 시작된 뒤에 실패하면 그 대신 아래를 보내고 닫는다.

```
event: error
data: {"type":"error","error":{"type":"upstream_error"}}
```

## GET /status?group=<모임 id 또는 _hub>

`{ "left": 3, "limit": 3, "tier": "basic", "paused": false, "wallet": { "left": 0, "top": 0, "about": { "basic": 0, "smart": 0 } } }`. 아직 AI 를 안 쓴 모임은 지금 쓰면 받을 분량을 보여 주고, 보는 것만으로는 아무것도 주거나 빼지 않는다. `tier` 는 늘 `basic`, `pay` 는 없다(질문이 아니라서). `paused` 는 무료 길의 한 달 예산을 다 써서 **무료 길이** 멈춘 상태다. `wallet.left` 가 0 보다 크면 그때도 물을 수 있다.

앱이 물을 수 있는지: `basic` 은 `(!paused && left > 0) || wallet.left > 0`, `smart` 는 `wallet.left > 0`.

## POST /redeem

`{ "code": "글자" }` → `{ "wallet": { "left", "top", "about" } }`(넣은 뒤의 지갑).

- 한 계정은 같은 코드를 한 번만 넣는다. 답을 못 받아 다시 보냈다가 `code_used` 가 오면 이미 들어간 것이니 `/status` 를 다시 읽는다.
- 대문자로 바꾸고 빈칸과 `-` 를 빼고, 헷갈리는 글자는 O 를 0 으로, I 와 L 을 1 로 바꿔 비교한다. 앱은 적은 그대로 보내면 된다.
- 없는 코드, 다 쓴 코드, 끝난 코드는 모두 404 `code_invalid` 다. 구분해 주면 맞힌 코드를 알려 주는 셈이라 일부러 같게 했다. 화면 글도 셋을 함께 말하는 한 문장으로.
- 틀리면 세고, 5번 틀리면 마지막으로 틀린 때부터 한 시간 동안 429 `code_locked`(맞는 코드도 막힘). 이미 넣은 코드(`code_used`)는 세지 않는다.

## POST /wallet/close

본문 없음 → 빈 지갑. 회원 탈퇴에서 막는 조건을 확인한 직후, 무엇이든 지우기 전에 맨 먼저 부른다(못 지우면 탈퇴를 시작하지 않는다). 남은 잔액은 사라지고 되살릴 수 없으니 화면이 먼저 알린다. 여러 번 불러도 같다. 닫은 뒤에도 같은 코드는 다시 넣을 수 없다.

## 오류

스트림이 시작되기 전의 실패는 모두 `{ "error": { "code", "message" } }`. `message` 는 개발자용이라 화면에 그대로 쓰지 않는다.

| 상태 | code | 뜻 |
|---|---|---|
| 400 | `invalid_request` | 모양이 틀림, 서버 도구가 들어 있음 |
| 401 | `unauthenticated` | 토큰이 없거나 틀리거나 지남 |
| 402 | `free_exhausted` | `basic` 인데 무료 분량을 다 썼고 잔액도 없음 |
| 402 | `wallet_empty` | `smart` 인데 잔액이 없음 |
| 402 | `wallet_low` | 새 질문인데 남은 잔액으로 받기에는 너무 큼. 잔액이 조금 남았을 때 긴 대화에서만 나오니 새 대화나 채우기를 권한다 |
| 402 | `wallet_stopped` | 질문 도중에 잔액이 바닥나 이어지는 요청을 멈춤. 앞의 답까지는 받은 것 |
| 403 | `not_member` | 멤버가 아님, 모임이 없음 |
| 404 · 405 | `not_found` · `method_not_allowed` | 주소나 메서드가 틀림 |
| 404 | `code_invalid` | 쓸 수 없는 코드 |
| 409 | `code_used` | 이 계정이 이미 넣은 코드 |
| 409 | `turn_conflict` | 남의 질문 · 다른 모임의 질문, 요청 8번이나 10분을 넘긴 질문 |
| 413 | `too_large` | 본문이 6MB 를 넘음 |
| 429 | `daily_cap` | 하루 질문 수를 넘음(무료 길과 지갑 길을 따로 셈) |
| 429 | `wallet_busy` | 이 지갑의 다른 질문이 아직 진행 중. 끝난 뒤 같은 `turn` 으로 다시 해도 된다 |
| 429 | `code_locked` | 틀린 코드를 여러 번 넣음 |
| 500 | `internal` | 서버 안의 문제 |
| 502 | `upstream_error` | 제공사가 답을 시작하지 못함 |
| 503 | `budget_paused` | 그 길의 한 달 상한을 다 씀 |
| 504 | `upstream_timeout` | 제공사가 60초 안에 답을 시작하지 않음 |

## 한도

- 모임마다 무료 질문 3번. 모임에서 처음 쓸 때 한 번 주고 다시 채우지 않는다. 멤버가 함께 쓴다. 다만 6개월 동안 쓰지 않은 모임은 기록이 지워져서 새 모임처럼 다시 받는다(아래 보관 기간).
- 이 분량은 모임 주인 기준으로 한 달에 모임 2개까지. 넘은 모임은 0 이고, 다음 달에도 0 으로 남는다(그 기록이 지워질 때까지).
- `_hub` 는 사람마다 한 달 3번. 하루 질문은 사람마다 무료 길 50번, 지갑 길 300번. 달과 날은 한국 시간.
- 한 달 상한은 둘이다. 무료 길은 20달러어치로, 무료 질문의 원가와 지갑에서 받지 못해 떠안은 양을 함께 센다(`aiMonths` 의 `costMicro - walletMicro + openMicro`). 지갑 길은 지갑에서 뺀 양(`walletMicro`)이 200달러어치가 되면 멈추는 안전 상한이다. 한쪽이 끝나도 다른 쪽은 된다. 진행 중이던 요청만큼은 넘을 수 있다.
- 끝까지 받지 못해 출력량을 모르는 요청은 더 썼을 수 있는 최대치를 `openMicro` 로 잡는다.
- 질문 하나의 첫 요청에서만 1 을 센다. 답이 시작되기 전에 실패하면(502 · 504) 센 것을 돌려주고 지갑에서도 빼지 않는다. 사용자가 끊은 것과 답이 시작된 뒤의 실패는 돌려주지 않는다.
- 지갑 길에서 답이 끊기면(사용자가 멈춤 포함) 읽힌 입력과 그때까지 받은 글만큼(3바이트에 1토큰으로 어림) 뺀다.

### 떠안는 양의 상한

잔액이 0 보다 크기만 하면 새 질문을 시작할 수 있고 시작한 질문은 되도록 끝까지 간다. 그래서 잔액보다 더 쓴 만큼은 서비스가 떠안는다(`short`). 이 양은 **지갑 하나가 한 번 채운 뒤 `WALLET_SHORT_MAX`(500,000 마이크로 달러 = 0.5달러)를 넘지 못한다.** 질문을 몇 개 동시에 시작해도 같다.

요청을 받을 때마다 그 요청이 쓸 수 있는 최대량을 먼저 계산해 지갑의 `holds` 에 적고, 아래가 깨지면 받지 않는다.

```
최대량 = (본문 바이트 수 - 사진 글자 수 + 사진 수 × IMAGE_TOKENS + EXTRA_TOKENS) × 캐시 쓰기 단가 + max_tokens × 출력 단가

short(채운 뒤 떠안은 양) + 진행 중인 요청의 최대량 합 - 잔액 <= WALLET_SHORT_MAX
```

요청이 끝나면 최대량이 실제 원가로 바뀐다. 실제 원가는 최대량 이하라 부등식은 계속 지켜진다. 떠안는 일은 잔액이 0 이 될 때만 생기니 그때 `short <= WALLET_SHORT_MAX` 다. 끊긴 요청이 더 썼을 수 있는 양도 `short` 에 더한다. 다시 채우면 `short` 는 채운 만큼만 줄어든다(아주 조금씩 여러 번 채워 상한을 되살리지 못하게).

- 새 질문이 막히면 `wallet_low`, 이어지는 요청이 막히면 `wallet_stopped`. 다른 요청이 끝나면 될 때는 `wallet_busy`.
- 끝을 적지 못한 표시(서버가 죽음, 저장 실패)는 `HOLD_MS`(6분)가 지나면 다음 요청이 치운다. 얼마였는지 몰라 돈은 빼지 않고 그 최대량을 `short` 와 `openMicro` 로 옮긴다.
- 답을 받는 중에 지갑을 닫으면 그 원가를 모두 떠안는다. 이때의 최대는 `WALLET_SHORT_MAX` + 닫으면서 버린 잔액.
- 이 계산이 기대는 가정: 토큰 수는 바이트 수를 넘지 않는다. 답이 시작되기 전에 실패한 요청은 제공사가 돈을 받지 않는다. 끊긴 요청의 출력은 1초에 300토큰을 넘지 않는다. 실제 원가가 최대량을 넘으면 `request cost more than its hold` 가 오류 로그에 남으니, 보이면 `config.js` 의 값을 고친다.

## 클라이언트가 지킬 것

- `free_exhausted` 말고 새 오류 코드(`wallet_*` · `code_*`)를 모르는 앱도 지금처럼 돈다. 지갑이 없는 사람에게는 새 코드가 나가지 않는다.
- 질문마다 새 `turn`. 도구 결과를 들고 다시 부를 때는 같은 `turn`. ‘다시 받기’는 새 질문이라 새 `turn`.
- 첫 요청이 502 · 504 로 끝났으면 같은 `turn` 으로 다시 해도 된다.
- 한 질문 동안 `system` 과 `tools` 를 글자까지 그대로 둔다(캐시와 생각 블록이 여기에 묶인다). 받은 `thinking` 블록은 그대로 돌려보낸다.
- ID 토큰은 한 시간짜리라 부르기 직전에 `getIdToken()`. 401 이면 새로 받아 한 번만 다시.
- 모르는 이벤트는 넘긴다. 멈추기는 `AbortController`.

## 저장하는 것

서버만 쓰는 컬렉션 `aiUsage`(요청마다) · `aiTurns`(질문) · `aiGroups` · `aiUsers`(한도) · `aiMonths`(그달 합계) · `aiWallets`(지갑) · `aiLedger`(지갑에 넣은 기록) · `aiCodes`(코드). 칸은 `store.js` 맨 위에 있다. 숫자와 분류, uid, 모임 id 만 있고 글 · 사진 · 시스템 프롬프트는 저장하지도 로그에 남기지도 않는다. 원가 단위는 마이크로 달러(1달러 = 1,000,000).

- `aiUsage` · `aiTurns` · `aiMonths` 에는 원가 `costMicro` 와 함께 지갑에서 뺀 양 `walletMicro`, 떠안은 양 `short` 가 있다. 지갑 길이면 `costMicro = walletMicro + short`, 무료 길이면 둘 다 0. 무엇으로 냈는지는 `pay`.
- `aiLedger` 는 넣은 것만 적는다(뺀 것은 `aiUsage` 에 있음). 문서 id 가 멱등 열쇠라 같은 열쇠로는 두 번 들어가지 않는다. 지금 종류(`kind`)는 `code` 하나이고 id 는 `code_<uid>_<코드>`. 결제를 붙일 때도 `store.js` 의 `addToWallet` 으로만 넣는다.

### 코드 만들기

관리자가 Firebase 콘솔에서 `aiCodes` 에 문서를 직접 만든다. 만드는 API 는 없다.

| 칸 | 모양 | 뜻 |
|---|---|---|
| 문서 id | 대문자와 숫자 8~32자. **O · I · L 은 쓰지 않는다**(비교할 때 0 · 1 로 바뀌어 영영 맞지 않음) | 코드. 아래 명령으로 12자를 만든다 |
| `micro` | number(정수), 1 ~ 20,000,000 | 넣어 줄 양 |
| `max` | number(정수), 1 이상 | 쓸 수 있는 계정 수 |
| `used` | number, 0(없어도 됨) | 쓴 수. 서버가 올린다 |
| `until` | timestamp, 없어도 됨 | 끝나는 때 |

```
node -e "const a='23456789ABCDEFGHJKMNPQRSTUVWXYZ';console.log(Array.from({length:12},()=>a[require('crypto').randomInt(a.length)]).join(''))"
```

모양이 틀린 문서는 없는 코드로 보고 `code document is malformed` 를 오류 로그에 남긴다. 코드에는 쓴 사람의 uid 를 적지 않는다. 사람에게 줄 때는 `ABCD-EFGH-JKMN` 처럼 끊어 써도 된다.

### 보관 기간

사람을 가리키는 기록은 마지막으로 쓴 때부터 6개월 안에 사라진다. 회원 탈퇴 때 앱은 이 컬렉션을 지울 수 없어서(규칙이 모두 거절) 탈퇴한 사람의 기록도 이 길로 없어진다. 예외는 돈이 걸린 `aiWallets` 와 `aiLedger` 로, 계정이 살아 있는 동안은 두고 탈퇴 직전에 앱이 `POST /wallet/close` 를 부른다. 서버가 문서를 쓸 때 `expireAt`(시각)을 채우고, 지우는 일은 Firestore TTL 정책이 한다. 정책은 `firestore.indexes.json` 의 `fieldOverrides`(`ttl: true`, 색인 없음), 기간은 `config.js` 의 `KEEP_MS` · `KEEP_TURN_MS`.

| 컬렉션 | uid 가 있는 곳 | `expireAt` |
|---|---|---|
| `aiUsage` | `uid` | 요청을 받은 때 + 180일 |
| `aiUsers` | 문서 id | 쓸 때마다(질문, 무료 분량을 받을 때) 그때 + 180일 |
| `aiGroups` | `owner` | 새 질문을 받을 때마다 그때 + 180일. `owner` 도 그때의 주인으로 고친다 |
| `aiTurns` | `uid` | 질문을 받은 때 + 1일. 이어지는 요청은 10분까지라 그 뒤에는 쓰이지 않는다 |
| `aiLedger` | 문서 id 와 `uid` | 살아 있는 계정에는 없음. 지갑을 닫을 때 그때 + 180일 |
| `aiWallets` | 문서 id | 없음. 산 잔액은 저절로 사라지지 않는다. 지갑을 닫을 때 바로 지운다 |
| `aiMonths` · `aiCodes` | 없음 | 없음. 사람도 모임도 없어서 남겨 둔다 |

- 180일인 까닭: TTL 은 시각이 지난 뒤 보통 24시간 안에 지운다. 그만큼 늦어도 6개월을 넘지 않는다.
- `expireAt` 이 없는 문서는 지워지지 않는다. uid 가 들어가는 컬렉션을 늘리면 `expireAt` 과 정책을 같이 더한다(서버 테스트가 확인). 저절로 지우면 안 되는 것이면 `closeWallet` 이 정리하게 한다.
- 에뮬레이터는 TTL 을 돌리지 않는다. 테스트는 칸의 값과 정책 파일만 본다.

## 테스트

`npm --prefix functions install` 뒤 `npm --prefix tests run server`(Java 21). 에뮬레이터와 가짜 제공사로만 돈다. 손으로 띄울 때는 `functions/.secret.local` 에 `ANTHROPIC_API_KEY=아무 글자`, 환경 변수 `AI_UPSTREAM_URL` 에 가짜 서버 주소를 준다. `AI_UPSTREAM_URL` 이 없으면 에뮬레이터도 진짜 제공사를 부른다.

## 배포 전에 할 일

1. Firebase 콘솔에서 Blaze 요금제로 바꾸고 예산 알림을 켠다.
2. Claude Console 에서 이 서버 전용 API 키를 만들고, 그 조직이나 워크스페이스에 지출 한도를 건다. 키는 채팅 · 문서 · 저장소에 적지 않는다.
3. `firebase functions:secrets:set ANTHROPIC_API_KEY --project uri-trip-yeongno` 를 직접 실행해 키를 넣는다. 키를 바꾸면 함수를 다시 배포해야 새 값을 쓴다.
4. `npm --prefix functions install` 뒤 `firebase deploy --only functions,firestore:rules,firestore:indexes --project uri-trip-yeongno`. `firestore:indexes` 가 TTL 정책을 켠다.
   `--force` 는 붙이지 않는다(운영에만 있는 색인을 지울 수 있음). 정책을 켜는 작업은 배포가 끝난 뒤에도 10분 넘게 걸릴 수 있다.
   배포 도구가 함수를 10초 안에 못 읽어 `User code failed to load` 로 멈추면 환경 변수 `FUNCTIONS_DISCOVERY_TIMEOUT=60`(초)을 주고 다시 한다.
5. 배포 뒤 확인: Google Cloud 콘솔 Firestore 의 Time-to-live 에 다섯 컬렉션(`aiUsage` · `aiGroups` · `aiUsers` · `aiTurns` · `aiLedger`)이 `expireAt` 으로 있고 켜졌는지(CLI 로는 `firebase firestore:indexes --pretty --project uri-trip-yeongno` 의 `TTL(ACTIVE)`), 새 질문의 `aiUsage` 에 `expireAt` 이 있는지, 글자가 조금씩 오는지, 멈추기를 눌렀을 때 `aiUsage` 에 `aborted` 가 남는지, `cacheRead` 가 0 이 아닌지, 다른 출처에서 막히는지.
