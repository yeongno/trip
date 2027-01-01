// AI 서버의 설정 상수. 한도 · 모델 · 단가를 바꿀 때는 이 파일만 고치고 다시 배포한다.

export const REGION = 'asia-northeast3';
export const ORIGINS = ['https://uri-trip-yeongno.web.app', 'https://uri-trip-yeongno.firebaseapp.com'];

/* 무료 한도 (달과 날의 경계는 한국 시간) */
export const FREE_PER_GROUP = 3;           // 모임마다 무료 질문 수 (모임에서 처음 AI 를 쓸 때 한 번)
export const FREE_GROUPS_PER_MONTH = 2;    // 한 사람이 주인인 모임 중 한 달에 무료 분량을 받는 모임 수
export const FREE_HUB_PER_MONTH = 3;       // 모임 없이 하는 여행지 추천(_hub): 사람마다 한 달
export const DAILY_TURNS_PER_USER = 50;    // 사람마다 하루 무료 질문 수
export const MONTHLY_BUDGET_MICRO_USD = 20_000_000; // 한 달 예산: 무료 길의 원가 + 지갑 길에서 떠안은 양 (1달러 = 1,000,000). 차면 무료 길은 멈추고 지갑 길은 잔액으로 다 덮이는 요청만

/* 지갑 (잔액으로 내는 길: 개인 지갑과 모임 지갑). 단위는 모두 원가의 마이크로 달러 */
export const DAILY_WALLET_TURNS_PER_USER = 300;            // 사람마다 하루에 지갑으로 내는 질문 수 (어느 지갑이든 합쳐서)
export const MONTHLY_WALLET_MICRO_USD = 200_000_000;       // 한 달에 지갑에서 빠지는 양의 안전 상한 (두 지갑을 합쳐서)
// 잔액이 모자랄 때 지갑 하나가 한 번 채운 뒤 서비스가 떠안을 수 있는 최대량. 요청을 받을 때마다 store.js 의 holdOn 이 지킨다.
// 앱의 큰 요청 하나(본문 150KB 안팎)를 SMART 로 받을 만큼은 되어야 잔액이 조금 남았을 때도 질문을 시작할 수 있다
export const WALLET_SHORT_MAX = 500_000;
// 요청 하나가 쓸 수 있는 최대량을 미리 잡는 값: 글은 1바이트를 1토큰으로(토큰 수는 바이트 수를 넘지 않는다고 본다), 사진은 한 장의 상한,
// 나머지는 도구를 쓸 때 제공사가 덧붙이는 글. 사진 상한 출처: https://platform.claude.com/docs/en/build-with-claude/vision (2026-12-27 확인)
export const IMAGE_TOKENS = 4_784;
export const EXTRA_TOKENS = 1_000;
// 끝까지 받지 못해 출력량을 모르는 요청: 받은 글은 3바이트에 1토큰으로 어림해 빼고, 숨은 생각까지 더 썼을 수 있는 양은 1초에 이만큼으로 본다 (둘 다 가정)
export const OUTPUT_BYTES_PER_TOKEN = 3;
export const OUTPUT_TOKENS_PER_S = 300;
// 화면의 ‘보통 N번쯤’에 쓰는 보통 한 번(질문 하나, 도구 왕복 포함).
// 운영 기록의 평균을 올림한 값: 2026-12-28, 지갑으로 낸 기본 질문 8개(대화 3 · 영수증 5, 한 사람이 한 모임에서 이어서 물음).
// 띄엄띄엄 물으면 캐시를 다시 써서 이보다 더 든다. 기록이 쌓이면 다시 잰다
export const TYPICAL = { input: 14_000, output: 1_100, cacheWrite: 1_000, cacheRead: 8_200 };

/* 내 지갑에서 옮겨 내기: 모임 지갑에 보태기와 친구에게 선물 */
export const GIVE_MIN_MICRO = 20_000;      // 한 번에 옮길 수 있는 가장 적은 양 (기본 질문 아홉 번쯤)
// 사람마다 하루에 옮길 수 있는 횟수 (둘을 합쳐서). 새 지갑은 저마다 WALLET_SHORT_MAX 까지 떠안을 수 있으니, 모임이나 계정을 여럿 만들어 이 여유를 늘리는 것도 이 수가 막는다
export const GIVES_PER_DAY = 5;
// 지갑을 닫은 뒤 이 시간 동안은 선물을 받지 않는다: 탈퇴는 지갑을 닫고 나서 친구 문서를 지우므로, 그 사이에 온 선물이 닫힌 지갑을 되살리지 않게
export const CLOSED_MS = 3600_000;

/* 코드 넣기 */
export const CODE_MAX_MICRO = 20_000_000;  // 코드 하나가 넣어 줄 수 있는 최대량 (콘솔에서 0 을 더 적는 실수 막기)
export const CODE_TRIES = 5;               // 틀린 코드를 이만큼 넣으면
export const CODE_LOCK_MS = 3600_000;      // 마지막으로 틀린 때부터 이 시간 동안 막는다

/* 질문 하나(turn)와 요청 하나의 상한 */
export const TURN_REQUESTS = 8;            // 도구 왕복 포함 제공사 요청 수
export const TURN_MS = 10 * 60 * 1000;     // 첫 요청 뒤 이어지는 요청을 받는 시간
export const MAX_BODY = 6 * 1024 * 1024;
export const MAX_MESSAGES = 60;
export const MAX_OUTPUT_TOKENS = 8192;

/* 레시피 찾기 (POST /recipes, recipes.js). RECIPES_ON 을 false 로 바꿔 배포하면 길 전체가 404 */
export const RECIPES_ON = true;
export const RECIPE_ITEMS = 3;             // 돌려주는 레시피 수
export const RECIPE_YOURS = 3;             // 부르는 쪽이 줄 수 있는 검색 화면 주소 수
export const RECIPE_SCREENS = 6;           // 표에서 더해 여는 검색 화면 수
export const RECIPE_PAGES = 12;            // 그 화면들에서 골라 여는 레시피 페이지 수
export const RECIPE_SITE_PAGES = 6;        // 그 가운데 한 사이트에서
// 한 요청이 한꺼번에 여는 수. 메모리는 RECIPE_AT_ONCE × 이 수 × 페이지 하나(가장 클 때 본문 3MB 와 글자 6MB)까지 쓴다
export const RECIPE_OPENS = 6;
export const RECIPE_LATE_MS = 1_000;       // 서로 다른 사이트 셋이 모인 뒤 더 기다리는 시간. 셋이 안 모였어도 줄 것이 셋이면 이 네 배까지만
export const RECIPE_PAGE_MS = 6_000;       // 페이지 하나
export const RECIPE_ROBOTS_MS = 3_000;     // robots.txt 하나
export const RECIPE_TOTAL_MS = 15_000;     // 요청 전체. 그때까지 읽은 것으로 답한다
export const RECIPE_MAX_BYTES = 3 * 1024 * 1024; // 페이지 하나의 크기 (압축을 푼 뒤)
export const RECIPE_HOPS = 3;              // 따라가는 넘겨주기 수
export const RECIPE_PER_MINUTE = 10;       // 사람마다 1분에 (이 아래의 수는 모두 메모리에서 인스턴스마다 따로 셈)
export const RECIPE_PER_DAY = 20;          // 사람마다 하루에 찾기(q). 기억에서 답한 것은 세지 않는다
export const RECIPE_AT_ONCE = 4;           // 인스턴스 하나가 한꺼번에 읽는 요청 수
export const RECIPE_MEMO_MS = 600_000;     // 같은 찾기의 답과 robots.txt 를 두는 시간
export const RECIPE_MEMO_CHARS = 1_000_000; // 그 답들의 글자 수 합
export const RECIPE_ROBOTS = 100;          // robots.txt 를 두는 호스트 수
/* 말마다 검색 화면을 확인한 레시피 사이트. {q} 는 요리 이름 자리. 사이트 이름은 여기에만 적는다.
   AI 가 고른 사이트에 더해 섞어 보는 것이라 비어 있는 말이 있어도 된다. 넣기 전에 볼 것: 검색 화면과 레시피 페이지를 robots.txt 가 막지 않고,
   화면에 링크가 있고(자바스크립트로만 그리지 않고), 레시피 페이지에 schema.org Recipe 의 재료와 순서가 있는지. 2027-01-01 에 모두 확인 */
export const RECIPE_SITES = {
  ko: ['https://www.10000recipe.com/recipe/list.html?q={q}', 'https://www.recipio.kr/search?q={q}', 'https://semie.cooking/search/h/{q}', 'https://cookpick.kr/?s={q}'],
  en: ['https://www.skinnytaste.com/?s={q}', 'https://www.recipetineats.com/?s={q}', 'https://www.foodnetwork.com/search/{q}-'],
  ja: ['https://www.kurashiru.com/search?query={q}', 'https://delishkitchen.tv/search?q={q}', 'https://park.ajinomoto.co.jp/recipe/search/?search_word={q}'],
  zh: ['https://icook.tw/search/{q}', 'https://www.ytower.com.tw/recipe/recipe-search.asp?keyword={q}'],
  de: ['https://www.kuechengoetter.de/suche?q={q}', 'https://emmikochteinfach.de/?s={q}', 'https://www.malteskitchen.de/?s={q}'],
  fr: ['https://www.marmiton.org/recettes/recherche.aspx?aqt={q}', 'https://cuisine-addict.com/?s={q}'],
  es: ['https://recetasdecocina.elmundo.es/?s={q}', 'https://www.recetasdesbieta.com/?s={q}', 'https://www.cocinacaserayfacil.net/?s={q}'],
  vi: ['https://monngonmoingay.com/?s={q}', 'https://bepxua.vn/?s={q}'],
};

/* 기록을 두는 기간. 문서의 expireAt 에 적고, 지우는 일은 Firestore TTL 정책(firestore.indexes.json)이 한다.
   6개월을 180일로 센다: TTL 이 하루쯤 늦게 지워도 어느 달에서 세든 6개월(가장 짧으면 181일)을 넘지 않게 */
export const KEEP_MS = 180 * 86_400_000;      // aiUsage · aiGroups · aiUsers (뒤의 둘은 마지막으로 쓴 때부터) · 지갑을 닫은 사람의 aiLedger
export const KEEP_TURN_MS = 86_400_000;       // aiTurns: TURN_MS 보다 길어야 끝난 질문의 id 를 다시 받지 않는다

/* 제공사를 기다리는 시간. 전체는 함수 제한(TIMEOUT_S)보다 짧게 두어 끊겨도 기록을 남긴다 */
export const TIMEOUT_S = 300;
export const FIRST_EVENT_MS = 60_000;      // 답이 시작될 때까지
export const IDLE_MS = 60_000;             // 조각과 조각 사이
export const TOTAL_MS = 270_000;
export const HOLD_MS = (TIMEOUT_S + 60) * 1000; // 지갑의 진행 중 표시: 함수가 살아 있을 수 있는 시간보다 길게

/* 등급 → 모델. 모델 이름은 응답에 넣지 않는다 */
export const DEFAULT_TIER = 'basic';
export const TIERS = { basic: 'claude-haiku-5-5', smart: 'claude-sonnet-5-6' };

// 단가: 달러 / 백만 토큰 = 마이크로 달러 / 토큰. write 는 5분 캐시 쓰기.
// over 를 넘는 프롬프트(캐시 읽기 · 쓰기 포함 전체 입력)는 요청 전체가 long 단가. over 가 없으면 길이와 상관없이 base.
// 출처: https://platform.claude.com/docs/en/about-claude/pricing (2026-12-27 확인)
export const PRICES = {
  'claude-haiku-5-5': {
    base: { input: 0.10, output: 0.50, write: 0.125, read: 0.01 },
    over: 100_000,
    long: { input: 0.50, output: 2.50, write: 0.625, read: 0.05 },
  },
  'claude-sonnet-5-6': { base: { input: 2, output: 10, write: 2.50, read: 0.10 } },
};

export const HUB = '_hub';
export const KINDS = ['chat', 'draft', 'receipt', 'places', 'trip'];
export const ANTHROPIC_VERSION = '2026-10-21';

export const EMULATOR = process.env.FUNCTIONS_EMULATOR === 'true';
export const allowedOrigin = o => ORIGINS.includes(o) || (EMULATOR && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o));
// 가짜 제공사 주소와 짧은 기다림은 에뮬레이터에서만 (운영에서는 환경 변수를 보지 않음)
export const upstreamBase = () => (EMULATOR && process.env.AI_UPSTREAM_URL) || 'https://api.anthropic.com';
export const firstEventMs = () => (EMULATOR && Number(process.env.AI_FIRST_EVENT_MS)) || FIRST_EVENT_MS;
// 가짜 레시피 사이트: 에뮬레이터에서 이 주소가 있으면 *.test 로 가는 연결만 그리로 돌린다 (다른 주소는 진짜와 같은 길을 탄다)
export const recipeStand = () => (EMULATOR && process.env.RECIPE_SITE_URL) || '';
// 그때는 표도 환경 변수 RECIPE_SITES(같은 모양의 JSON, 없으면 빈 표)로 바꾼다: 시험이 진짜 사이트를 부르지 않게
export const recipeSites = () => (recipeStand() ? JSON.parse(process.env.RECIPE_SITES || '{}') : RECIPE_SITES);
