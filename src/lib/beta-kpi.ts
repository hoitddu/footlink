export type BetaStats = Record<string, number | boolean | null>;

export function betaCount(stats: BetaStats, key: string) {
  const value = stats && Object.hasOwn(stats, key) ? stats[key] : null;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// Missing data and inconsistent totals are distinct from a measured 0%.
export function betaRatio(numerator: number | null, denominator: number | null) {
  if (numerator === null || denominator === null || !Number.isSafeInteger(numerator) ||
      !Number.isSafeInteger(denominator) || denominator <= 0 || numerator < 0 || numerator > denominator) {
    return null;
  }
  return (numerator / denominator) * 100;
}

export function betaMetrics(stats: BetaStats) {
  const count = (key: string) => betaCount(stats, key);
  const requests = count("requests");
  const due = count("due");
  const known = count("known");
  const attended = count("attended");
  const absent = count("no_show");
  const inconsistent = known !== null && (
    (due !== null && known > due) ||
    (attended !== null && attended > known) ||
    (absent !== null && absent > known) ||
    (attended !== null && absent !== null && attended + absent !== known)
  );

  function rate(label: string, top: string, base: string, goal: number, maximum = false) {
    const numerator = count(top);
    const denominator = count(base);
    const percent = inconsistent && (base === "known" || top === "known")
      ? null : betaRatio(numerator, denominator);
    // Compare unrounded values. Rounding the displayed percentage cannot change a result.
    const reached = percent === null || numerator === null || denominator === null ? null :
      maximum ? numerator * 100 <= denominator * goal : numerator * 100 >= denominator * goal;
    return { label, numerator, denominator, percent, goal, maximum, reached };
  }

  function duration(label: string, key: string, goal: number) {
    const value = stats && Object.hasOwn(stats, key) ? stats[key] : null;
    const seconds = typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
    return { label, seconds, goal, reached: seconds === null ? null : seconds <= goal };
  }

  return {
    requests, known,
    insufficient: requests === null || requests < 30 || known === null || known < 20 || inconsistent,
    inconsistent,
    unknownAttendance: inconsistent || due === null || known === null ? null : due - known,
    funnel: [
      rate("카드를 누른 세션", "card_opens", "feed_sessions", 30),
      rate("경기 상세 조회 후 신청", "applications_from_details", "eligible_details", 15),
      rate("모집 작성 후 등록", "created_sessions", "create_sessions", 60),
      rate("24시간 내 첫 신청을 받은 글", "first_reply", "eligible_posts", 40),
      rate("7일 내 재방문", "returned_visitors", "eligible_visitors", 20),
    ],
    durations: [
      duration("첫 행동까지", "first_action_seconds", 20),
      duration("모집 작성", "create_seconds", 60),
    ],
    outcomes: [
      rate("2시간 내 모집자 응답", "responded", "decidable", 80),
      rate("확인된 인원 중 실참석", "attended", "known", 85),
      rate("출석 결과 확인", "known", "due", 90),
      rate("7일 내 모집자 재등록", "reposted", "eligible_hosts", 60),
      rate("14일 내 모집자 재등록", "reposted14", "eligible_hosts14", 60),
      rate("모든 자리를 채운 경기", "filled14", "scheduled14", 50),
    ],
    concentration: rate("최다 모집자 경기 비중", "largest_host", "active_games", 40, true),
  };
}
