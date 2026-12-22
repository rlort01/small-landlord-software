const BASE = "http://internal.invalid";

/**
 * Where to go after sign-in: a path on this site, or the fallback. Browsers read
 * "/\evil.com" and "/<tab>/evil.com" as another site, so the path is resolved the
 * way a browser would and must stay on our own origin.
 */
export function safeNext(next: string | null | undefined, fallback = "/app"): string {
  if (!next || !next.startsWith("/")) return fallback;
  try {
    const url = new URL(next, BASE);
    const path = `${url.pathname}${url.search}${url.hash}`;
    return url.origin === BASE && !path.startsWith("//") ? path : fallback;
  } catch {
    return fallback;
  }
}
