# AI 서버와 클라이언트의 약속

서버가 쥔 키로 Claude 를 부르고 사용량을 남긴다. 이 문서가 서버(`functions/`)와 앱(`ai.js`) 사이 약속의 기준이다. 숫자의 원본은 `config.js`.

## 주소

| | |
|---|---|
| 운영 | `https://asia-northeast3-uri-trip-yeongno.cloudfunctions.net/ai` |
| 에뮬레이터 | `http://127.0.0.1:5001/demo-uritrip/asia-northeast3/ai` |

운영 주소는 배포가 끝날 때 CLI 가 찍어 주는 것으로 확인한다. Hosting rewrite 는 쓰지 않는다. 허용 출처는 운영 호스팅 주소 둘(안드로이드 앱도 같은 출처), 에뮬레이터에서만 `localhost` · `127.0.0.1`.

모든 요청에 `Authorization: Bearer <Firebase ID 토큰>`.

## POST /chat

`content-type: application/json`, 6MB 까지.

```json
{
  "group": "모임 id 또는 _hub",
  "turn": "질문 id. 영숫자와 - _ 로 8~40자",
  "kind": "chat | draft | receipt | places | trip",
  "request": { "system": "…", "messages": [], "tools": [], "tool_choice": {}, "max_tokens": 8192 }
}
```

- `request` 는 Anthropic Messages API 모양. `system` · `tools` · `tool_choice` · `max_tokens` 는 없어도 된다.
- `messages`: 60개까지, `user` 로 시작하고 `user` 로 끝난다. 블록은 `text` · `image`(base64 만) · `tool_use` · `tool_result` · `thinking` · `redacted_thinking`.
- `tools`: `name` · `description` · `input_schema` · `eager_input_streaming` 만 쓴다. `web_search_*` 처럼 `type` 이 붙은 서버 도구가 하나라도 있으면 400.
- 모델 · `stream` · 출력 상한(8192) · `cache_control` 은 서버가 정한다. 그 밖의 칸(`model` 등)은 버린다.
- 모르는 `kind` 는 `chat` 으로 센다.

응답은 `text/event-stream`. 제공사의 이벤트를 받은 글자 그대로 흘리고, 앞뒤에 서버 이벤트가 붙는다.

```
event: quota
data: {"left":2,"limit":3,"tier":"basic"}

…message_start 부터 message_stop 까지 제공사 이벤트…

event: quota
data: {"left":2,"limit":3,"tier":"basic"}
```

끝의 `quota` 는 `message_stop` 뒤에만 온다. 답이 시작된 뒤에 실패하면 그 대신 아래를 보내고 닫는다.

```
event: error
data: {"type":"error","error":{"type":"upstream_error"}}
```

## GET /status?group=<모임 id 또는 _hub>

`{ "left": 3, "limit": 3, "tier": "basic", "paused": false }`. 아직 AI 를 안 쓴 모임은 지금 쓰면 받을 분량을 보여 주고, 보는 것만으로는 아무것도 주거나 빼지 않는다. `paused` 는 한 달 전체 예산을 다 써서 멈춘 상태.

## 오류

스트림이 시작되기 전의 실패는 모두 `{ "error": { "code", "message" } }`. `message` 는 개발자용이라 화면에 그대로 쓰지 않는다.

| 상태 | code | 뜻 |
|---|---|---|
| 400 | `invalid_request` | 모양이 틀림, 서버 도구가 들어 있음 |
| 401 | `unauthenticated` | 토큰이 없거나 틀리거나 지남 |
| 402 | `free_exhausted` | 무료 분량을 다 씀 |
| 403 | `not_member` | 멤버가 아님, 모임이 없음 |
| 404 · 405 | `not_found` · `method_not_allowed` | 주소나 메서드가 틀림 |
| 409 | `turn_conflict` | 남의 질문 · 다른 모임의 질문, 요청 8번이나 10분을 넘긴 질문 |
| 413 | `too_large` | 본문이 6MB 를 넘음 |
| 429 | `daily_cap` | 하루 질문 수를 넘음 |
| 500 | `internal` | 서버 안의 문제 |
| 502 | `upstream_error` | 제공사가 답을 시작하지 못함 |
| 503 | `budget_paused` | 한 달 전체 예산을 다 씀 |
| 504 | `upstream_timeout` | 제공사가 60초 안에 답을 시작하지 않음 |

## 한도

- 모임마다 무료 질문 3번. 모임에서 처음 쓸 때 한 번 주고 다시 채우지 않는다. 멤버가 함께 쓴다.
- 이 분량은 모임 주인 기준으로 한 달에 모임 2개까지. 넘은 모임은 0 이고, 다음 달에도 0 으로 남는다.
- `_hub` 는 사람마다 한 달 3번. 하루 질문은 사람마다 모두 합쳐 50번. 달과 날은 한국 시간.
- 한 달 전체 예산 20달러어치. 넘으면 모두 멈춘다. 끝까지 받지 못해 출력량을 모르는 요청은 예산에 최대치로 잡는다(`aiMonths.openMicro`). 진행 중이던 요청만큼은 넘을 수 있다.
- 질문 하나의 첫 요청에서만 1 을 뺀다. 답이 시작되기 전에 실패하면(502 · 504) 돌려준다. 사용자가 끊은 것과 답이 시작된 뒤의 실패는 돌려주지 않는다.

## 클라이언트가 지킬 것

- 질문마다 새 `turn`. 도구 결과를 들고 다시 부를 때는 같은 `turn`. ‘다시 받기’는 새 질문이라 새 `turn`.
- 첫 요청이 502 · 504 로 끝났으면 같은 `turn` 으로 다시 해도 된다.
- 한 질문 동안 `system` 과 `tools` 를 글자까지 그대로 둔다(캐시와 생각 블록이 여기에 묶인다). 받은 `thinking` 블록은 그대로 돌려보낸다.
- ID 토큰은 한 시간짜리라 부르기 직전에 `getIdToken()`. 401 이면 새로 받아 한 번만 다시.
- 모르는 이벤트는 넘긴다. 멈추기는 `AbortController`.

## 저장하는 것

서버만 쓰는 컬렉션 `aiUsage`(요청마다) · `aiTurns`(질문) · `aiGroups` · `aiUsers`(한도) · `aiMonths`(그달 합계). 숫자와 분류, uid, 모임 id 만 있고 글 · 사진 · 시스템 프롬프트는 저장하지도 로그에 남기지도 않는다. 원가 단위는 마이크로 달러.

## 테스트

`npm --prefix functions install` 뒤 `npm --prefix tests run server`(Java 21). 에뮬레이터와 가짜 제공사로만 돈다. 손으로 띄울 때는 `functions/.secret.local` 에 `ANTHROPIC_API_KEY=아무 글자`, 환경 변수 `AI_UPSTREAM_URL` 에 가짜 서버 주소를 준다. `AI_UPSTREAM_URL` 이 없으면 에뮬레이터도 진짜 제공사를 부른다.

## 배포 전에 할 일

1. Firebase 콘솔에서 Blaze 요금제로 바꾸고 예산 알림을 켠다.
2. Claude Console 에서 이 서버 전용 API 키를 만들고, 그 조직이나 워크스페이스에 지출 한도를 건다. 키는 채팅 · 문서 · 저장소에 적지 않는다.
3. `firebase functions:secrets:set ANTHROPIC_API_KEY --project uri-trip-yeongno` 를 직접 실행해 키를 넣는다. 키를 바꾸면 함수를 다시 배포해야 새 값을 쓴다.
4. `npm --prefix functions install` 뒤 `firebase deploy --only functions,firestore:rules --project uri-trip-yeongno`.
   배포 도구가 함수를 10초 안에 못 읽어 `User code failed to load` 로 멈추면 환경 변수 `FUNCTIONS_DISCOVERY_TIMEOUT=60`(초)을 주고 다시 한다.
5. 배포 뒤 확인: 글자가 조금씩 오는지, 멈추기를 눌렀을 때 `aiUsage` 에 `aborted` 가 남는지, `cacheRead` 가 0 이 아닌지, 다른 출처에서 막히는지.
