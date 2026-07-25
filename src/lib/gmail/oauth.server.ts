// Google OAuth 2.0 helpers for read-only Gmail access.
//
// SERVER ONLY. This module reads GOOGLE_CLIENT_SECRET from the environment and
// must never be imported from a route component or the top level of a
// *.functions.ts file. Import it with `await import(...)` inside a server
// handler, matching the pattern documented in
// src/integrations/supabase/client.server.ts.

/**
 * Read-only scope. Deliberately the narrowest Gmail scope that exists.
 * Never widen this to gmail.modify / gmail.send — Phase 2 only reads.
 */
export const GMAIL_READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";
// Gmail's own profile endpoint, NOT oauth2/userinfo — the latter requires the
// `email`/`openid` scopes, which we deliberately do not request.
const GMAIL_PROFILE_ENDPOINT = "https://gmail.googleapis.com/gmail/v1/users/me/profile";

/** How long a signed OAuth `state` value stays valid. */
const STATE_TTL_MS = 10 * 60 * 1000;

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
}

export function readGoogleOAuthConfig(): GoogleOAuthConfig {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    const missing = [
      ...(!clientId ? ["GOOGLE_CLIENT_ID"] : []),
      ...(!clientSecret ? ["GOOGLE_CLIENT_SECRET"] : []),
    ];
    throw new Error(
      `Missing Google OAuth environment variable(s): ${missing.join(", ")}. ` +
        "Create an OAuth client in Google Cloud Console, enable the Gmail API, " +
        "and set these in your deployment environment (never in .env, which is committed).",
    );
  }

  return { clientId, clientSecret };
}

/**
 * The redirect URI must match a URI registered on the Google OAuth client
 * exactly. Prefer the explicit env var; fall back to the request origin so local
 * development works without extra configuration.
 */
export function resolveRedirectUri(requestUrl: string): string {
  const configured = process.env.GOOGLE_REDIRECT_URI;
  if (configured) return configured;
  return new URL("/api/gmail/callback", new URL(requestUrl).origin).toString();
}

// ---------------------------------------------------------------------------
// Signed state (CSRF protection)
//
// The OAuth callback arrives as a plain browser redirect with no Authorization
// header, so the callback cannot use requireSupabaseAuth to learn who it is for.
// We therefore carry the user id in `state`, signed with HMAC-SHA256 so a third
// party cannot forge a callback that binds their Gmail account to another user.
// ---------------------------------------------------------------------------

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(value: string): ArrayBuffer {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function importStateKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/**
 * The signing secret is derived from the OAuth client secret so there is no
 * additional secret to provision. It never leaves the server.
 */
function stateSecret(): string {
  return process.env.GMAIL_OAUTH_STATE_SECRET || readGoogleOAuthConfig().clientSecret;
}

export async function signState(userId: string): Promise<string> {
  const payload = base64UrlEncode(
    new TextEncoder().encode(JSON.stringify({ userId, issuedAt: Date.now() })),
  );
  const key = await importStateKey(stateSecret());
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `${payload}.${base64UrlEncode(new Uint8Array(signature))}`;
}

/** Returns the user id if the state is authentic and unexpired, else null. */
export async function verifyState(state: string): Promise<string | null> {
  const [payload, signature] = state.split(".");
  if (!payload || !signature) return null;

  const key = await importStateKey(stateSecret());
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    base64UrlDecode(signature),
    new TextEncoder().encode(payload),
  );
  if (!valid) return null;

  try {
    const decoded = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload))) as {
      userId?: unknown;
      issuedAt?: unknown;
    };
    if (typeof decoded.userId !== "string" || typeof decoded.issuedAt !== "number") return null;
    if (Date.now() - decoded.issuedAt > STATE_TTL_MS) return null;
    return decoded.userId;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Authorization code flow
// ---------------------------------------------------------------------------

export async function buildConsentUrl(userId: string, redirectUri: string): Promise<string> {
  const { clientId } = readGoogleOAuthConfig();
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GMAIL_READONLY_SCOPE);
  // access_type=offline + prompt=consent is what makes Google return a refresh
  // token. Without prompt=consent, a re-authorising user gets only an access
  // token and the stored refresh token would silently go stale.
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "false");
  url.searchParams.set("state", await signState(userId));
  return url.toString();
}

export interface TokenExchangeResult {
  refreshToken: string;
  accessToken: string;
  expiresAt: string;
  scope: string;
}

export async function exchangeCodeForTokens(
  code: string,
  redirectUri: string,
): Promise<TokenExchangeResult> {
  const { clientId, clientSecret } = readGoogleOAuthConfig();

  const response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });

  if (!response.ok) {
    throw new Error(`Google token exchange failed (${response.status}): ${await response.text()}`);
  }

  const body = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };

  if (!body.refresh_token) {
    throw new Error(
      "Google did not return a refresh token. Revoke the app's access at " +
        "myaccount.google.com/permissions and connect again.",
    );
  }
  if (!body.access_token) throw new Error("Google did not return an access token.");

  const grantedScope = body.scope ?? "";
  if (!grantedScope.split(" ").includes(GMAIL_READONLY_SCOPE)) {
    throw new Error(
      `Gmail read-only scope was not granted (got: "${grantedScope}"). Ingestion cannot run.`,
    );
  }

  return {
    refreshToken: body.refresh_token,
    accessToken: body.access_token,
    expiresAt: new Date(Date.now() + (body.expires_in ?? 3600) * 1000).toISOString(),
    scope: grantedScope,
  };
}

export interface RefreshResult {
  accessToken: string;
  expiresAt: string;
}

export async function refreshAccessToken(refreshToken: string): Promise<RefreshResult> {
  const { clientId, clientSecret } = readGoogleOAuthConfig();

  const response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "refresh_token",
    }),
  });

  if (!response.ok) {
    throw new Error(`Google token refresh failed (${response.status}): ${await response.text()}`);
  }

  const body = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new Error("Google refresh returned no access token.");

  return {
    accessToken: body.access_token,
    expiresAt: new Date(Date.now() + (body.expires_in ?? 3600) * 1000).toISOString(),
  };
}

/** Best-effort: tells Google to drop the grant. Failure is logged, not fatal. */
export async function revokeRefreshToken(refreshToken: string): Promise<void> {
  try {
    await fetch(GOOGLE_REVOKE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: refreshToken }),
    });
  } catch (error) {
    console.error("[gmail] revoke failed (local credentials still deleted)", error);
  }
}

/** Used once at connect time so /settings can show which mailbox is linked. */
export async function fetchGoogleEmail(accessToken: string): Promise<string | null> {
  try {
    const response = await fetch(GMAIL_PROFILE_ENDPOINT, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { emailAddress?: string };
    return body.emailAddress ?? null;
  } catch {
    return null;
  }
}
