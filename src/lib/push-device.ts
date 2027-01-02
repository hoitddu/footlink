// Do not accept arbitrary webhook URLs. The database and sender also restrict destinations.
const permitted = /^https:\/\/(?:web\.push\.apple\.com\/|fcm\.googleapis\.com\/(?:fcm\/send|wp)\/|updates\.push\.services\.mozilla\.com\/wpush\/v[12]\/|[a-z0-9-]+\.notify\.windows\.com\/w\/)[a-zA-Z0-9_./:=?%&+-]{8,}$/;

export function parsePushDevice(value: unknown) {
  if (!value || typeof value !== "object" || !("endpoint" in value) || !("keys" in value)) return null;
  const { endpoint, keys } = value;
  if (typeof endpoint !== "string" || endpoint.length > 2048 || !permitted.test(endpoint) ||
      new URL(endpoint).href !== endpoint || !keys || typeof keys !== "object" ||
      !("p256dh" in keys) || !("auth" in keys) || typeof keys.p256dh !== "string" ||
      typeof keys.auth !== "string" || !/^B[\w-]{86}$/.test(keys.p256dh) || !/^[\w-]{22}$/.test(keys.auth)) return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}
