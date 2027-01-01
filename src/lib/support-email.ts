// Only a dedicated public mailbox may appear in the UI. No mailto query parameters.
export function supportEmail(value?: string) {
  const email = value?.trim();
  if (!email || email.length > 254 || email.includes("..")) return null;
  return /^[a-z0-9_+-][a-z0-9._+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}$/i.test(email) ? email : null;
}

export type PolicyFields = {
  FOOTLINK_SUPPORT_EMAIL?: string;
  FOOTLINK_PRIVACY_OWNER?: string;
  FOOTLINK_PRIVACY_RETENTION?: string;
  FOOTLINK_PRIVACY_PROCESSORS?: string;
  FOOTLINK_PRIVACY_TRANSFER?: string;
};

export function publicPolicy(source: PolicyFields | NodeJS.ProcessEnv) {
  const email = supportEmail(source.FOOTLINK_SUPPORT_EMAIL);
  const owner = source.FOOTLINK_PRIVACY_OWNER?.trim();
  const retention = source.FOOTLINK_PRIVACY_RETENTION?.trim();
  const processors = source.FOOTLINK_PRIVACY_PROCESSORS?.trim();
  const transfer = source.FOOTLINK_PRIVACY_TRANSFER?.trim();
  if (!email || !owner || owner.length > 120 || !retention || !processors || !transfer) return null;
  if ([retention, processors, transfer].some((value) => value.length < 8 || value.length > 3000)) return null;
  return { email, owner, retention, processors, transfer };
}
