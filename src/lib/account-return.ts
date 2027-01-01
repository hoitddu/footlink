// Reconstruct only known destinations, never pass through a URL or an invite token.
export function accountReturn(path: unknown): string {
  if (typeof path !== "string") return "/account";
  return /^\/(?:profile|create|activity|home|notifications|match\/[a-zA-Z0-9_-]{1,100})$/.test(path)
    ? path : "/account";
}
