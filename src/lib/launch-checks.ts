// Only these operator decisions are editable. Technical results are recomputed.
const decisions = ["account", "game", "contact", "safety"] as const;
const databaseChecks = ["permissions", "capacity", "metrics", "staff", "incidents"] as const;
const automaticChecks = [...databaseChecks, "policy", "kakao", "budget"] as const;
type Flags<T extends readonly string[]> = Record<T[number], boolean>;
type WebChecks = Record<"policy" | "kakao" | "budget", boolean>;
export type LaunchReadiness = {
  manual: Flags<typeof decisions>;
  automatic: Flags<typeof databaseChecks> & WebChecks;
  checked_at: string | null;
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function flags<T extends readonly string[]>(data: unknown, keys: T): Flags<T> | null {
  if (!record(data) || !keys.every(key => typeof data[key] === "boolean")) return null;
  return Object.fromEntries(keys.map(key => [key, data[key]])) as Flags<T>;
}

export function parseReadiness(raw: unknown, web: WebChecks): LaunchReadiness | null {
  if (!record(raw)) return null;
  const manual = flags(raw.manual, decisions);
  const automatic = flags(raw.automatic, databaseChecks);
  const time = raw.checked_at;
  if (!manual || !automatic) return null;
  if (time === null) {
    if (Object.values(manual).some(Boolean)) return null;
  } else if (typeof time !== "string" || !/^\d{4}-\d\d-\d\dT/.test(time) || !Number.isFinite(Date.parse(time))) return null;
  return { manual, automatic: { ...automatic, ...web }, checked_at: time };
}

export function isLaunchReady(value: LaunchReadiness | null) {
  return !!value?.checked_at && decisions.every(key => value.manual[key] === true) &&
    automaticChecks.every(key => value.automatic[key] === true);
}

export function readDecisions(form: FormData) {
  if (!(form instanceof FormData) || form.getAll("checkForm").length !== 1 || form.get("checkForm") !== "v1") return null;
  for (const key of decisions) {
    const values = form.getAll(key);
    if (values.length > 1 || (values.length === 1 && values[0] !== "on")) return null;
  }
  return { p_account: form.has("account"), p_game: form.has("game"),
    p_contact: form.has("contact"), p_safety: form.has("safety") };
}

// A disabled or exhausted lookup is safe. The server falls back to manual entry.
// This validates application limits, not an external provider's billing plan.
export function freeLimitsOk(budget: unknown, env: Record<string, string | undefined>) {
  if (env.FOOTLINK_EMAIL_OPT_IN === "ready" || env.FOOTLINK_MAIL_MODE?.trim() ||
      env.RESEND_API_KEY?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim()) return false;
  return record(budget) && ["search", "address"].every(key => {
    const row = budget[key];
    return record(row) && typeof row.ready === "boolean" &&
      typeof row.day === "number" && Number.isSafeInteger(row.day) && row.day >= 0 && row.day <= 100 &&
      typeof row.month === "number" && Number.isSafeInteger(row.month) && row.month >= row.day && row.month <= 1000;
  });
}
