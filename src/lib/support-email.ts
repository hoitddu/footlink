// Only a dedicated public mailbox may appear in the UI. No mailto query parameters.
export function supportEmail(value?: string) {
  const email = value?.trim();
  if (!email || email.length > 254 || email.includes("..") || email.includes(".@")) return null;
  if (!/^[a-z0-9_+-][a-z0-9._+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}$/i.test(email)) return null;
  return email.split("@")[1].split(".").every(label =>
    label.length <= 63 && !label.startsWith("-") && !label.endsWith("-")) ? email : null;
}

export const policyLabels = {
  FOOTLINK_SUPPORT_EMAIL: "공용 문의 이메일",
  FOOTLINK_PRIVACY_OWNER: "운영 주체와 책임자",
  FOOTLINK_PRIVACY_RETENTION: "보관 기간과 파기 방법",
  FOOTLINK_PRIVACY_PROCESSORS: "처리 위탁 내용",
  FOOTLINK_PRIVACY_TRANSFER: "국외 처리 내용",
} as const;
export type PolicyFields = Partial<Record<keyof typeof policyLabels, string>> & { NEXT_PUBLIC_SUPABASE_URL?: string };
type Source = PolicyFields | NodeJS.ProcessEnv;

export function publicMailbox(source: Source) {
  const email = supportEmail(source.FOOTLINK_SUPPORT_EMAIL);
  if (!email) return null;
  // The synthetic HTTP server uses a non-deliverable mailbox in isolated tests.
  if (email.endsWith("@example.invalid") && /^http:\/\/127\.0\.0\.1:\d+$/.test(source.NEXT_PUBLIC_SUPABASE_URL ?? "")) return email;
  const domain = email.split("@")[1];
  if (/(^|\.)(example\.(com|net|org)|invalid|localhost|test|example|local)$/i.test(domain)) return null;
  return email;
}

function disclosure(value: string | undefined, owner = false) {
  const text = value?.trim();
  if (!text || text.length < (owner ? 2 : 8) || text.length > (owner ? 120 : 3000)) return null;
  if (/미정|미확정|추후\s*입력|작성\s*예정|임시\s*문구|\b(?:TBD|TODO|FIXME|placeholder)\b/i.test(text)) return null;
  return text;
}

function fields(source: Source) {
  return {
    FOOTLINK_SUPPORT_EMAIL: publicMailbox(source),
    FOOTLINK_PRIVACY_OWNER: disclosure(source.FOOTLINK_PRIVACY_OWNER, true),
    FOOTLINK_PRIVACY_RETENTION: disclosure(source.FOOTLINK_PRIVACY_RETENTION),
    FOOTLINK_PRIVACY_PROCESSORS: disclosure(source.FOOTLINK_PRIVACY_PROCESSORS),
    FOOTLINK_PRIVACY_TRANSFER: disclosure(source.FOOTLINK_PRIVACY_TRANSFER),
  };
}

// Return field names only. Never print the human-entered policy or mailbox to logs.
export function incompletePolicy(source: Source) {
  const values = fields(source);
  return (Object.keys(policyLabels) as Array<keyof typeof policyLabels>).filter(key => !values[key]);
}

export function publicPolicy(source: Source) {
  const {
    FOOTLINK_SUPPORT_EMAIL: email, FOOTLINK_PRIVACY_OWNER: owner, FOOTLINK_PRIVACY_RETENTION: retention,
    FOOTLINK_PRIVACY_PROCESSORS: processors, FOOTLINK_PRIVACY_TRANSFER: transfer,
  } = fields(source);
  return email && owner && retention && processors && transfer ? { email, owner, retention, processors, transfer } : null;
}
