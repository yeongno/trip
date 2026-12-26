// AI 서버의 설정 상수. 한도 · 모델 · 단가를 바꿀 때는 이 파일만 고치고 다시 배포한다.

export const REGION = 'asia-northeast3';
export const ORIGINS = ['https://uri-trip-yeongno.web.app', 'https://uri-trip-yeongno.firebaseapp.com'];

/* 무료 한도 (달과 날의 경계는 한국 시간) */
export const FREE_PER_GROUP = 3;           // 모임마다 무료 질문 수 (모임에서 처음 AI 를 쓸 때 한 번)
export const FREE_GROUPS_PER_MONTH = 2;    // 한 사람이 주인인 모임 중 한 달에 무료 분량을 받는 모임 수
export const FREE_HUB_PER_MONTH = 3;       // 모임 없이 하는 여행지 추천(_hub): 사람마다 한 달
export const DAILY_TURNS_PER_USER = 50;    // 사람마다 하루 질문 수
export const MONTHLY_BUDGET_MICRO_USD = 20_000_000; // 한 달 전체 예산 (1달러 = 1,000,000)

/* 질문 하나(turn)와 요청 하나의 상한 */
export const TURN_REQUESTS = 8;            // 도구 왕복 포함 제공사 요청 수
export const TURN_MS = 10 * 60 * 1000;     // 첫 요청 뒤 이어지는 요청을 받는 시간
export const MAX_BODY = 6 * 1024 * 1024;
export const MAX_MESSAGES = 60;
export const MAX_OUTPUT_TOKENS = 8192;

/* 기록을 두는 기간. 문서의 expireAt 에 적고, 지우는 일은 Firestore TTL 정책(firestore.indexes.json)이 한다.
   6개월을 180일로 센다: TTL 이 하루쯤 늦게 지워도 어느 달에서 세든 6개월(가장 짧으면 181일)을 넘지 않게 */
export const KEEP_MS = 180 * 86_400_000;      // aiUsage · aiGroups · aiUsers (뒤의 둘은 마지막으로 쓴 때부터)
export const KEEP_TURN_MS = 86_400_000;       // aiTurns: TURN_MS 보다 길어야 끝난 질문의 id 를 다시 받지 않는다

/* 제공사를 기다리는 시간. 전체는 함수 제한(TIMEOUT_S)보다 짧게 두어 끊겨도 기록을 남긴다 */
export const TIMEOUT_S = 300;
export const FIRST_EVENT_MS = 60_000;      // 답이 시작될 때까지
export const IDLE_MS = 60_000;             // 조각과 조각 사이
export const TOTAL_MS = 270_000;

/* 등급 → 모델 */
export const DEFAULT_TIER = 'basic';
export const TIERS = { basic: 'claude-haiku-5-5' };

// 단가: 달러 / 백만 토큰 = 마이크로 달러 / 토큰. write 는 5분 캐시 쓰기.
// over 를 넘는 프롬프트(캐시 읽기 · 쓰기 포함 전체 입력)는 요청 전체가 long 단가.
// 출처: https://platform.claude.com/docs/en/about-claude/pricing (2026-12-26 확인)
export const PRICES = {
  'claude-haiku-5-5': {
    base: { input: 0.10, output: 0.50, write: 0.125, read: 0.01 },
    over: 100_000,
    long: { input: 0.50, output: 2.50, write: 0.625, read: 0.05 },
  },
};

export const HUB = '_hub';
export const KINDS = ['chat', 'draft', 'receipt', 'places', 'trip'];
export const ANTHROPIC_VERSION = '2026-10-21';

export const EMULATOR = process.env.FUNCTIONS_EMULATOR === 'true';
export const allowedOrigin = o => ORIGINS.includes(o) || (EMULATOR && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o));
// 가짜 제공사 주소와 짧은 기다림은 에뮬레이터에서만 (운영에서는 환경 변수를 보지 않음)
export const upstreamBase = () => (EMULATOR && process.env.AI_UPSTREAM_URL) || 'https://api.anthropic.com';
export const firstEventMs = () => (EMULATOR && Number(process.env.AI_FIRST_EVENT_MS)) || FIRST_EVENT_MS;
