// Only a dedicated public mailbox may appear in the UI. No mailto query parameters.
export function supportEmail(value?: string) {
  const email = value?.trim();
  if (!email || email.length > 254 || email.includes("..")) return null;
  return /^[a-z0-9_+-][a-z0-9._+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}$/i.test(email) ? email : null;
}
