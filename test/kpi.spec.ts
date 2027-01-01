import { expect, test } from "@playwright/test";
import { betaCount, betaMetrics, betaRatio } from "@/lib/beta-kpi";

test("beta rates distinguish unavailable data and measured zero", () => {
  expect(betaRatio(0, 12)).toBe(0);
  for (const [top, base] of [[null, 2], [0, 0], [2, null], [3, 2], [-1, 2], [Infinity, 2], [1, 2.5]]) {
    expect(betaRatio(top, base)).toBeNull();
  }
  expect(betaCount({ requests: "30" } as unknown as Record<string, number>, "requests")).toBeNull();
  expect(betaMetrics({}).insufficient).toBe(true);
  expect(betaMetrics({}).funnel.every(({ reached }) => reached === null)).toBe(true);
});

test("minimum sample needs both requests and known attendance excluding cancellations", () => {
  const stats = { requests: 30, known: 20, attended: 17, no_show: 3, due: 22, cancelled: 5 };
  const metrics = betaMetrics(stats);
  expect(metrics.insufficient).toBe(false);
  expect(metrics.unknownAttendance).toBe(2);
  expect(metrics.outcomes[1]).toMatchObject({ percent: 85, reached: true, numerator: 17, denominator: 20 });
  expect(metrics.outcomes[2]).toMatchObject({ goal: 90, reached: true, numerator: 20, denominator: 22 });
  expect(betaMetrics({ ...stats, requests: 29 }).insufficient).toBe(true);
  expect(betaMetrics({ ...stats, known: 19, attended: 16 }).insufficient).toBe(true);
  for (const change of [{ due: 19 }, { no_show: 4 }]) {
    const bad = betaMetrics({ ...stats, ...change });
    expect(bad.insufficient).toBe(true);
    expect(bad.unknownAttendance).toBeNull();
    expect(bad.outcomes[1].percent).toBeNull();
  }
});

test("each conversion uses its own denominator, inclusive thresholds and unrounded values", () => {
  const metrics = betaMetrics({
    card_opens: 3, feed_sessions: 10, applications_from_details: 3, eligible_details: 20,
    created_sessions: 3, create_sessions: 5, first_reply: 2, eligible_posts: 5,
    returned_visitors: 2, eligible_visitors: 10, first_action_seconds: 20.04, create_seconds: 60,
    requests: 35, responded: 24, decidable: 30, reposted: 3, eligible_hosts: 5,
    largest_host: 4, active_games: 10,
  });
  expect(metrics.funnel.map(({ percent }) => percent)).toEqual([30, 15, 60, 40, 20]);
  expect(metrics.funnel.every(({ reached }) => reached)).toBe(true);
  expect(metrics.outcomes[0]).toMatchObject({ percent: 80, reached: true });
  expect(metrics.outcomes[3]).toMatchObject({ percent: 60, reached: true });
  expect(metrics.concentration.reached).toBe(true);
  expect(betaMetrics({ largest_host: 5, active_games: 10 }).concentration.reached).toBe(false);
  expect(metrics.durations.map(({ reached }) => reached)).toEqual([false, true]);
  expect(betaMetrics({ first_action_seconds: Number.NaN }).durations[0].seconds).toBeNull();
});
