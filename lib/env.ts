const HEX_32_BYTE = /^[a-f0-9]{64}$/i;

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} environment variable is required`);
  }
  return value;
}

export function getBaseUrl(): string {
  return process.env.NEXTAUTH_URL ?? "http://localhost:3000";
}

export function getEncryptionKeyHex(): string {
  const value = requireEnv("ENCRYPTION_KEY");
  if (!HEX_32_BYTE.test(value)) {
    throw new Error("ENCRYPTION_KEY must be a 32-byte hex string");
  }
  return value;
}

// Env vars that must be present before an Instagram OAuth round trip can even
// start. Checked up front so a self-hoster with a half-filled .env gets the
// variable names back instead of an unhandled throw from requireEnv().
const INSTAGRAM_OAUTH_ENV = [
  "INSTAGRAM_APP_ID",
  "INSTAGRAM_APP_SECRET",
  "ENCRYPTION_KEY",
  "NEXTAUTH_SECRET",
] as const;

// Unified login authenticates as the Meta app itself, not its Instagram app.
const UNIFIED_OAUTH_ENV = [
  "META_LOGIN_CONFIG_ID",
  "META_APP_ID",
  "FACEBOOK_APP_SECRET",
  "ENCRYPTION_KEY",
  "NEXTAUTH_SECRET",
] as const;

export function getMissingInstagramOAuthEnv(): string[] {
  const required = isUnifiedLogin() ? UNIFIED_OAUTH_ENV : INSTAGRAM_OAUTH_ENV;
  return required.filter((name) => {
    const value = process.env[name];
    if (!value) return true;
    // A malformed key fails later inside encryptToken, after the user has
    // already round-tripped through Meta — catch the bad format here instead.
    return name === "ENCRYPTION_KEY" && !HEX_32_BYTE.test(value);
  });
}

export function getMetaGraphApiVersion(): string {
  return process.env.META_GRAPH_API_VERSION ?? "v25.0";
}

// Meta apps created from October 2026 only offer "API setup with Unified
// login" (issues #103, #104). Setting the login configuration's ID makes new
// connections go through Unified login, with META_APP_ID and
// FACEBOOK_APP_SECRET (App settings > Basic). It decides only how accounts
// connect: each account records the login that issued its token, so accounts
// already connected through Instagram Login keep working either way.
export function isUnifiedLogin(): boolean {
  return Boolean(process.env.META_LOGIN_CONFIG_ID);
}

/**
 * The public demo hosts, and the only hosts where sign-in is blocked. This repo
 * is something other people clone and deploy; a self-hoster's own domain must
 * never match these and must never be blocked from logging in — that's the
 * entire point of self-hosting. components/demo-notice.tsx uses the same list
 * for its banner.
 */
const DEMO_HOSTS = [
  "openreply.diwen.dev",
  "openreply.dev",
  "www.openreply.dev",
] as const;

/** The first demo host, shown when the banner is rendered without a browser. */
export const DEMO_HOST = DEMO_HOSTS[0];

/** True when a hostname (port already removed) is one of the public demo hosts. */
export function isDemoHostname(hostname: string): boolean {
  return (DEMO_HOSTS as readonly string[]).includes(hostname.toLowerCase());
}

/**
 * True when the current request is hitting the public demo host. Sign-in is
 * blocked there so the demo can't be mistaken for a real account — anyone who
 * wants an account instead clones the repo and runs their own instance.
 *
 * Reads the incoming Host header rather than NEXTAUTH_URL/an env flag, so a
 * self-hosted deployment never accidentally inherits demo behavior just
 * because it copied an env var from this repo.
 */
export async function isPublicDemoHost(): Promise<boolean> {
  const { headers } = await import("next/headers");
  const host = (await headers()).get("host") ?? "";
  return isDemoHostname(host.split(":")[0]);
}

/**
 * Optional sign-in allowlist.
 *
 * A self-hosted instance on a public domain is open to signup: the email
 * provider creates an account for whoever asks for a magic link, and that
 * account gets its own workspace. ALLOWED_EMAILS closes it to a comma-separated
 * list of addresses. Left unset, sign-in behaves exactly as before, so an
 * existing deployment is unaffected.
 */
export function isEmailAllowedToSignIn(
  email: string | null | undefined
): boolean {
  const allowed = (process.env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);

  if (allowed.length === 0) return true;
  if (!email) return false;
  return allowed.includes(email.toLowerCase());
}
