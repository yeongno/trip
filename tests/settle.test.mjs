// 정산 계산 단위 테스트 — index.html 의 SETTLE-CORE 구간(화면과 상관없는 순수 함수)만 떼어 node 에서 돌린다.
// 실행: node --test tests/settle.test.mjs  (규칙 테스트와 같이: npm --prefix tests test)
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as FIX from './fixtures/seed.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const a = html.indexOf('/* SETTLE-CORE:BEGIN */'), b = html.indexOf('/* SETTLE-CORE:END */');
assert.ok(a > 0 && b > a, 'index.html 에 SETTLE-CORE 구간이 있어야 해요');
const core = new Function(`${html.slice(a, b)}\nreturn { normTeams, unitsFrom, parseUnits, settleLegacy, transfers, splitInt, costEntries, settleTeams, insideTeam };`)();
const { normTeams, unitsFrom, parseUnits, settleLegacy, splitInt, settleTeams, insideTeam } = core;

const P = names => names.map(n => ({ key: n, name: n }));
/** 멤버 이름 + 팀 맵 → settleTeams 입력 */
function model(names, teams = {}) {
  const ml = P(names);
  return unitsFrom(ml, normTeams(teams, names));
}
const cost = (id, payer, amount, extra = {}) => ({ id, payer, amount, cur: '원', how: '', picks: [], att: null, ...extra });
const run = (names, teams, mode, costs, rate = 0) => { const m = model(names, teams); return settleTeams({ units: m.units, persons: m.persons, mode, costs, rate }); };
const flows = g => g.transfers.map(t => `${t.from.name}→${t.to.name}:${t.amount}`);
const sumBal = g => g.per.reduce((s, p) => s + p.bal, 0);
const people = g => Object.fromEntries(g.per.flatMap(u => u.people.map(p => [p.name, p.share])));

const FOUR = ['민아', '호균', '세윤', '영노'];
const TWO_TEAMS = { a: { name: '민아·호균', members: ['민아', '호균'], o: 0 }, b: { name: '세윤·영노', members: ['세윤', '영노'], o: 1 } };

describe('정수 나누기 (splitInt)', () => {
  test('합은 늘 그대로 · 남는 원은 낸 사람 몫 먼저, 그다음 앞에서부터', () => {
    assert.deepEqual(splitInt(100, 3), [34, 33, 33]);
    assert.deepEqual(splitInt(100, 3, 2), [33, 33, 34]);
    assert.deepEqual(splitInt(101, 3, 1), [34, 34, 33]);
    assert.deepEqual(splitInt(90000, 3, 0), [30000, 30000, 30000]);
    assert.equal(splitInt(7, 4, 3).reduce((x, y) => x + y), 7);
  });
});

describe('팀 정산', () => {
  test('사용자의 네 사람: 민아·호균 / 세윤·영노 두 팀이 반반 (팀마다 한 몫)', () => {
    const [g] = run(FOUR, TWO_TEAMS, '팀', [cost('c1', '민아', 100000), cost('c2', '세윤', 40000)]);
    assert.deepEqual(g.per.map(u => [u.name, u.paid, u.share, u.bal]), [['민아·호균', 100000, 70000, 30000], ['세윤·영노', 40000, 70000, -30000]]);
    assert.deepEqual(flows(g), ['세윤·영노→민아·호균:30000']);
    assert.deepEqual(people(g), { 민아: 35000, 호균: 35000, 세윤: 35000, 영노: 35000 });
    assert.equal(sumBal(g), 0);
  });
  test('두 팀 + 한 사람 = 3몫 (팀이 둘이어도 사람 한 명과 같은 한 몫)', () => {
    const names = FOUR.concat('지호');
    const [g] = run(names, TWO_TEAMS, '팀', [cost('c1', '민아', 90001)]);
    assert.deepEqual(g.per.map(u => [u.name, u.share]), [['민아·호균', 30001], ['세윤·영노', 30000], ['지호', 30000]]);
    assert.deepEqual(flows(g), ['세윤·영노→민아·호균:30000', '지호→민아·호균:30000']);
    assert.equal(people(g).민아, 15001); // 남는 1원은 낸 사람 쪽 몫 안에서도 낸 사람에게
    assert.equal(people(g).호균, 15000);
    assert.equal(sumBal(g), 0);
  });
  test('사람마다 한 몫(정산방식 사람): 계산은 사람끼리, 송금은 팀끼리 묶음', () => {
    const names = FOUR.concat('지호');
    const [g] = run(names, TWO_TEAMS, '사람', [cost('c1', '민아', 100000)]);
    assert.deepEqual(g.per.map(u => [u.name, u.share, u.bal]), [['민아·호균', 40000, 60000], ['세윤·영노', 40000, -40000], ['지호', 20000, -20000]]);
    assert.deepEqual(flows(g), ['세윤·영노→민아·호균:40000', '지호→민아·호균:20000']);
  });
  test('직접 고르기: 다섯 중 세 사람만 (낸 사람은 안 먹음 · 남는 원은 낸 사람 팀의 몫)', () => {
    const names = FOUR.concat('지호');
    const [g] = run(names, TWO_TEAMS, '팀', [cost('c1', '영노', 30001, { how: '직접', picks: ['민아', '세윤', '지호'] })]);
    assert.deepEqual(people(g), { 민아: 10000, 호균: 0, 세윤: 10001, 영노: 0, 지호: 10000 });
    assert.deepEqual(g.per.map(u => [u.name, u.bal]), [['민아·호균', -10000], ['세윤·영노', 20000], ['지호', -10000]]);
    assert.equal(g.byCost.c1.kind, 'pick');
    assert.deepEqual(g.byCost.c1.names, ['민아', '세윤', '지호']);
  });
  test('직접 고르기: 팀을 고르면 팀이 한 몫 · 같은 팀 사람을 또 골라도 한 번만', () => {
    const names = FOUR.concat('지호');
    const [g] = run(names, TWO_TEAMS, '사람', [cost('c1', '지호', 60000, { how: '직접', picks: ['t:a', '민아', '지호'] })]);
    assert.deepEqual(g.per.map(u => [u.name, u.share]), [['민아·호균', 30000], ['세윤·영노', 0], ['지호', 30000]]);
    assert.deepEqual(g.byCost.c1.names, ['민아·호균', '지호']);
  });
  test('직접 고르기인데 고른 사람이 모두 없어지면 기본으로 (fallback)', () => {
    const [g] = run(FOUR, TWO_TEAMS, '팀', [cost('c1', '민아', 1000, { how: '직접', picks: ['없는사람'] })]);
    assert.equal(g.byCost.c1.kind, 'all');
    assert.equal(g.byCost.c1.fallback, true);
    assert.deepEqual(flows(g), ['세윤·영노→민아·호균:500']);
  });
  test('섞인 모임: 팀끼리 · 사람끼리 · 참석한 사람끼리(기본) 비용이 함께', () => {
    const names = FOUR.concat('지호');
    const [g] = run(names, TWO_TEAMS, '팀', [
      cost('c1', '민아', 30000, { how: '팀' }),                   // 3몫 → 10000씩
      cost('c2', '세윤', 50000, { how: '사람' }),                 // 5명 → 10000씩
      cost('c3', '지호', 20000, { att: ['호균', '영노', '지호'] }), // 기본(팀) + 참석: 세 단위가 한 몫씩
    ]);
    assert.deepEqual(g.byCost.c1.kind, 'team');
    assert.deepEqual(g.byCost.c2.kind, 'person');
    assert.deepEqual(g.byCost.c3.kind, 'rsvp');
    assert.equal(g.split, 3);
    // c3: 20000 / 3 = 6667(지호=낸 사람 단위 먼저) 6667 6666 → 순서: 민아·호균, 세윤·영노, 지호 → first = 지호(2)
    assert.deepEqual(g.per.map(u => [u.name, u.share]), [['민아·호균', 10000 + 20000 + 6667], ['세윤·영노', 10000 + 20000 + 6666], ['지호', 10000 + 10000 + 6667]]);
    assert.equal(people(g).호균, 5000 + 10000 + 6667); // 참석한 팀원 혼자 팀 몫을 냄
    assert.equal(people(g).민아, 5000 + 10000);
    assert.equal(sumBal(g), 0);
    assert.equal(g.total, 100000);
  });
  test('여러 통화: 환율이 없으면 원 · 페소를 따로, 환율이 있으면 원으로 바꿔 합침(비용마다 반올림)', () => {
    const cs = [cost('c1', '민아', 10000), cost('c2', '세윤', 3001, { cur: '페소' })];
    const [won, peso] = run(FOUR, TWO_TEAMS, '팀', cs);
    assert.equal(won.cur, '원'); assert.equal(peso.cur, '페소');
    assert.deepEqual(flows(won), ['세윤·영노→민아·호균:5000']);
    assert.deepEqual(flows(peso), ['민아·호균→세윤·영노:1500']); // 3001 → 세윤·영노 1501, 민아·호균 1500
    const [conv] = run(FOUR, TWO_TEAMS, '팀', cs, 24.5);
    assert.equal(conv.conv, true);
    assert.equal(conv.total, 10000 + Math.round(3001 * 24.5));
    assert.equal(sumBal(conv), 0);
  });
  test('통화 코드: 모임 외화(USD)만 환율로 원에 합치고, 다른 외화(예전 PHP)는 섞지 않고 따로', () => {
    const minor = c => ({ USD: 100 }[c] || 1);
    const cs = [cost('c1', '민아', 10000), cost('c2', '세윤', 12.5, { cur: 'USD' }), cost('c3', '호균', 3001, { cur: 'PHP' })];
    const m = model(FOUR, TWO_TEAMS);
    const gs = settleTeams({ units: m.units, persons: m.persons, mode: '팀', costs: cs, rate: 1322.24, fx: 'USD', minor });
    assert.deepEqual(gs.map(g => [g.cur, !!g.conv]), [['원', true], ['PHP', false]]);
    assert.equal(gs[0].total, 10000 + Math.round(12.5 * 1322.24)); // 16528
    assert.equal(gs[0].fx, 'USD');
    assert.equal(sumBal(gs[0]), 0);
    assert.equal(gs[1].total, 3001);
    assert.deepEqual(flows(gs[1]), ['세윤·영노→민아·호균:1500']);
  });
  test('통화 코드 · 환율 없음: 원과 외화를 따로, 센트가 있는 외화는 센트로 나눠서 합이 그대로', () => {
    const minor = c => ({ USD: 100 }[c] || 1);
    const cs = [cost('c1', '민아', 10000), cost('c2', '세윤', 10.01, { cur: 'USD' }), cost('c3', '영노', 0.02, { cur: 'USD' })];
    const m = model(FOUR, {});
    const [won, usd] = settleTeams({ units: m.units, persons: m.persons, mode: '사람', costs: cs, rate: 0, fx: 'USD', minor });
    assert.equal(won.cur, '원'); assert.equal(usd.cur, 'USD');
    assert.equal(usd.total, 10.03);
    assert.ok(Math.abs(usd.per.reduce((s, p) => s + p.share, 0) - 10.03) < 1e-9);
    assert.ok(usd.per.every(p => Number.isInteger(Math.round(p.share * 100)) && Math.abs(p.share * 100 - Math.round(p.share * 100)) < 1e-9));
    assert.ok(usd.transfers.length > 0 && usd.transfers.every(t => Math.abs(t.amount * 100 - Math.round(t.amount * 100)) < 1e-9)); // 송금도 센트 단위
    assert.ok(Math.abs(sumBal(usd)) < 1e-9);
    // 예전 정산 단위 길도 같은 통화 묶음
    const [w2, u2] = settleLegacy({ units: parseUnits('가, 나'), costs: [{ id: 'a', 금액: 20.5, 통화: 'USD', 결제자: '가', 지불: '완료' }, { id: 'b', 금액: 1000, 통화: '원', 결제자: '나', 지불: '완료' }], rate: 0, splitFor: () => null, fx: 'USD', minor });
    assert.equal(w2.total, 1000); assert.equal(u2.cur, 'USD'); assert.equal(u2.total, 20.5);
    assert.deepEqual(u2.transfers.map(t => [t.from.name, t.to.name, t.amount]), [['나', '가', 10.25]]);
    const [conv] = settleLegacy({ units: parseUnits('가, 나'), costs: [{ id: 'a', 금액: 20.5, 통화: 'USD', 결제자: '가', 지불: '완료' }, { id: 'c', 금액: 500, 통화: 'PHP', 결제자: '나', 지불: '완료' }], rate: 1300, splitFor: () => null, fx: 'USD', minor });
    assert.equal(conv.conv, true); assert.equal(conv.total, 20.5 * 1300); // PHP 500 은 원 묶음에 섞이지 않음
  });
  // 국내 여행(fx 가 빈 글자): 원 묶음 하나 + 남아 있는 외화는 코드마다 따로, 환율이 와도 쓰지 않음
  test('국내(fx 빈 글자): 원만 정산하고, 남은 외화는 코드마다 따로 · 환율은 무시', () => {
    const minor = c => ({ USD: 100 }[c] || 1);
    const cs = [cost('c1', '민아', 10000), cost('c2', '세윤', 12.5, { cur: 'USD' }), cost('c3', '호균', 3001, { cur: 'PHP' })];
    const m = model(FOUR, TWO_TEAMS);
    for (const rate of [0, 24.5]) {
      const gs = settleTeams({ units: m.units, persons: m.persons, mode: '팀', costs: cs, rate, fx: '', minor });
      assert.deepEqual(gs.map(g => [g.cur, !!g.conv, g.total]), [['원', false, 10000], ['USD', false, 12.5], ['PHP', false, 3001]]);
      assert.deepEqual(flows(gs[0]), ['세윤·영노→민아·호균:5000']);
      assert.deepEqual(flows(gs[1]), ['민아·호균→세윤·영노:6.25']);
      assert.deepEqual(flows(gs[2]), ['세윤·영노→민아·호균:1500']);
    }
    const row = (id, who, amt, cur) => ({ id, 금액: amt, 통화: cur, 결제자: who, 지불: '완료' });
    const old = (costs, rate) => settleLegacy({ units: parseUnits('가:2, 나:2'), costs, rate, splitFor: () => null, fx: '', minor });
    const mix = old([row('a', '가', 10, 'USD'), row('b', '나', 1000, 'PHP'), row('c', '가', 1000, '원')], 24.5);
    assert.deepEqual(mix.map(g => [g.cur, !!g.conv, g.total]), [['원', false, 1000], ['USD', false, 10], ['PHP', false, 1000]]); // 25,745원 한 묶음이 되던 것
    assert.deepEqual(old([row('a', '가', 30000, '원')], 24.5).map(g => [g.cur, g.total, flows(g)[0]]), [['원', 30000, '나→가:15000']]); // 외화가 없으면 원 묶음 하나
    assert.deepEqual(old([], 0).map(g => g.cur), ['원']);
  });
  test('fx 를 주지 않는 예전 호출은 그대로: 원이 아닌 통화는 모두 페소 한 묶음', () => {
    const cs = [cost('c1', '민아', 10000), cost('c2', '세윤', 100, { cur: 'USD' }), cost('c3', '호균', 200, { cur: '페소' })];
    assert.deepEqual(run(FOUR, TWO_TEAMS, '팀', cs).map(g => [g.cur, g.total]), [['원', 10000], ['페소', 300]]);
    assert.deepEqual(run(FOUR, TWO_TEAMS, '팀', cs, 10).map(g => [g.cur, !!g.conv, g.total]), [['원', true, 13000]]);
  });
  test('나머지 원: 결과는 늘 정수, 잔액의 합은 0', () => {
    const names = ['가', '나', '다', '라', '마', '바', '사'];
    const teams = { x: { name: 'X', members: ['가', '나', '다'], o: 0 }, y: { name: 'Y', members: ['라', '마'], o: 1 } };
    for (const mode of ['팀', '사람']) {
      const [g] = run(names, teams, mode, [cost('c1', '바', 10007), cost('c2', '가', 333), cost('c3', '마', 1, { how: '사람' })]);
      assert.equal(sumBal(g), 0, mode);
      assert.ok(g.per.every(u => Number.isInteger(u.share) && u.people.every(p => Number.isInteger(p.share))), mode);
      assert.equal(g.per.reduce((s, u) => s + u.share, 0), 10007 + 333 + 1, mode);
    }
  });
  test('낸 사람이 멤버가 아니면 빠짐', () => {
    const [g] = run(FOUR, TWO_TEAMS, '팀', [cost('c1', '', 1000), cost('c2', '남', 5000), cost('c3', '민아', 2000)]);
    assert.equal(g.excluded.length, 2);
    assert.equal(g.total, 2000);
  });
  test('팀 안에서도 나누기: 팀원의 몫·낸 돈과 팀 안에서 맞출 돈(팀 밖 송금은 누가 맡는지)', () => {
    const [g] = run(FOUR, TWO_TEAMS, '팀', [cost('c1', '민아', 100000), cost('c2', '세윤', 40000), cost('c3', '호균', 10000)]);
    const A = g.per[0], B = g.per[1];
    assert.deepEqual(A.people.map(p => [p.name, p.paid, p.share]), [['민아', 100000, 37500], ['호균', 10000, 37500]]);
    assert.deepEqual(insideTeam(A), [{ from: null, to: '민아', amount: 35000 }, { from: '호균', to: '민아', amount: 27500 }]);
    assert.deepEqual(insideTeam(B), [{ from: '영노', to: null, amount: 35000 }, { from: '영노', to: '세윤', amount: 2500 }]);
  });
});

describe('팀 모양 (normTeams)', () => {
  test('멤버에서 빠진 사람은 팀에서도 빠지고, 다 빠진 팀은 없는 셈 · 남은 팀은 그대로 계산', () => {
    const teams = { a: { name: '민아·호균', members: ['민아', '호균'], o: 0 }, b: { name: '세윤·영노', members: ['세윤', '영노'], o: 1 }, c: { name: '빈 팀', members: ['나간사람'], o: 2 } };
    const now = ['민아', '세윤', '영노']; // 호균이 나감
    const ts = normTeams(teams, now);
    assert.deepEqual(ts.map(t => [t.name, t.members]), [['민아·호균', ['민아']], ['세윤·영노', ['세윤', '영노']]]);
    const m = unitsFrom(P(now), ts);
    const [g] = settleTeams({ units: m.units, persons: m.persons, mode: '팀', costs: [cost('c1', '민아', 10000), cost('c2', '호균', 7000)], rate: 0 });
    assert.equal(g.excluded.length, 1); // 나간 사람이 낸 돈은 빠짐
    assert.deepEqual(flows(g), ['세윤·영노→민아·호균:5000']);
  });
  test('한 사람은 앞 팀에만 · 이름 없는 팀 · 순서(o)', () => {
    const ts = normTeams({ z: { name: '둘째', members: ['가', '나'], o: 1 }, y: { name: '첫째', members: ['나', '다'], o: 0 }, x: { name: ' ', members: ['라'], o: 2 } }, ['가', '나', '다', '라']);
    assert.deepEqual(ts.map(t => [t.name, t.members]), [['첫째', ['나', '다']], ['둘째', ['가']]]);
  });
  test('팀 이름이 사람 이름과 겹치면 팀 쪽에 ‘팀’을 붙임', () => {
    const m = unitsFrom(P(['민아', '호균', '지호']), normTeams({ a: { name: '지호', members: ['민아', '호균'], o: 0 } }, ['민아', '호균', '지호']));
    assert.deepEqual(m.units.map(u => u.name), ['지호 팀', '지호']);
  });
});

describe('예전 정산 단위 (그대로)', () => {
  test('테스트 예시(세부): 민아:2, 세윤:2 → 세윤 측 → 민아 측 700,517원', () => {
    // 테스트 예시(tests/fixtures/seed.mjs)의 세부 여행 비용 그대로 (앱에는 예시 데이터가 없음)
    const SEED = FIX.SEED.비용.map(({ 금액, 통화, 결제자, 지불 }) => ({ 금액, 통화, 결제자, 지불 }));
    assert.equal(SEED.length, 6);
    assert.equal(FIX.SEED.여행[0].정산단위, '민아:2, 세윤:2');
    assert.ok(!/\bconst SEED(_MEET|_GEO)?\s*=/.test(html), 'index.html 에는 예시 데이터가 없어야 해요');
    const [won, peso] = settleLegacy({ units: parseUnits('민아:2, 세윤:2'), costs: SEED, rate: 0, splitFor: () => null });
    assert.equal(won.transfers.length, 1);
    assert.equal(won.transfers[0].from.name, '세윤');
    assert.equal(won.transfers[0].to.name, '민아');
    assert.equal(won.transfers[0].amount, 700517);
    assert.equal(peso.transfers.length, 0);
  });
  test('정산 단위 비율 (3:1)과 참석자 나누기는 예전 계산 그대로 (소수 → 송금마다 반올림)', () => {
    const units = parseUnits('가 측:3, 나:1');
    const costs = [{ id: 'x', 금액: 1000, 통화: '원', 결제자: '나', 지불: '완료' }];
    const [g] = settleLegacy({ units, costs, rate: 0, splitFor: () => null });
    assert.deepEqual(g.transfers.map(t => [t.from.name, t.to.name, t.amount]), [['가 측', '나', 750]]);
    const [h] = settleLegacy({ units: parseUnits('가, 나, 다'), costs: [{ id: 'y', 금액: 1000, 통화: '원', 결제자: '가', 지불: '완료' }], rate: 0, splitFor: () => ({ names: ['가', '나'] }) });
    assert.deepEqual(h.transfers.map(t => [t.from.name, t.amount]), [['나', 500]]);
  });
});
