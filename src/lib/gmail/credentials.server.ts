// Persistence for Gmail OAuth credentials.
//
// SERVER ONLY. Every function here touches the refresh token, which is stored in
// a table readable solely by service_role (see the gmail_credentials migration).

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { refreshAccessToken, revokeRefreshToken } from "./oauth.server";

/** Refresh slightly early so a long poll never runs with a token about to die. */
const REFRESH_LEEWAY_MS = 60_000;

export interface StoredCredentials {
  userId: string;
  googleEmail: string | null;
  refreshToken: string;
  accessToken: string | null;
  accessTokenExpiresAt: string | null;
  scope: string;
  connectedAt: string;
}

export async function getStoredCredentials(userId: string): Promise<StoredCredentials | null> {
  const { data, error } = await supabaseAdmin
    .from("gmail_credentials")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw new Error(`Failed to read Gmail credentials: ${error.message}`);
  if (!data) return null;

  return {
    userId: data.user_id,
    googleEmail: data.google_email,
    refreshToken: data.refresh_token,
    accessToken: data.access_token,
    accessTokenExpiresAt: data.access_token_expires_at,
    scope: data.scope,
    connectedAt: data.connected_at,
  };
}

export interface SaveCredentialsInput {
  userId: string;
  googleEmail: string | null;
  refreshToken: string;
  accessToken: string;
  accessTokenExpiresAt: string;
  scope: string;
}

export async function saveCredentials(input: SaveCredentialsInput): Promise<void> {
  const { error } = await supabaseAdmin.from("gmail_credentials").upsert(
    {
      user_id: input.userId,
      google_email: input.googleEmail,
      refresh_token: input.refreshToken,
      access_token: input.accessToken,
      access_token_expires_at: input.accessTokenExpiresAt,
      scope: input.scope,
      connected_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );

  if (error) throw new Error(`Failed to store Gmail credentials: ${error.message}`);
}

/**
 * Returns a usable access token, refreshing and persisting a new one when the
 * cached token is missing or within REFRESH_LEEWAY_MS of expiry.
 * Returns null when the user has not connected Gmail at all.
 */
export async function getValidAccessToken(userId: string): Promise<string | null> {
  const credentials = await getStoredCredentials(userId);
  if (!credentials) return null;

  const expiresAt = credentials.accessTokenExpiresAt
    ? Date.parse(credentials.accessTokenExpiresAt)
    : 0;
  const stillFresh = credentials.accessToken && expiresAt - Date.now() > REFRESH_LEEWAY_MS;
  if (stillFresh) return credentials.accessToken;

  const refreshed = await refreshAccessToken(credentials.refreshToken);

  const { error } = await supabaseAdmin
    .from("gmail_credentials")
    .update({
      access_token: refreshed.accessToken,
      access_token_expires_at: refreshed.expiresAt,
    })
    .eq("user_id", userId);

  if (error) {
    // The token itself is valid; failing to cache it only costs an extra refresh.
    console.error("[gmail] failed to cache refreshed access token", error.message);
  }

  return refreshed.accessToken;
}

export async function deleteCredentials(userId: string): Promise<void> {
  const credentials = await getStoredCredentials(userId);
  if (!credentials) return;

  await revokeRefreshToken(credentials.refreshToken);

  const { error } = await supabaseAdmin
    .from("gmail_credentials")
    .delete()
    .eq("user_id", userId);

  if (error) throw new Error(`Failed to delete Gmail credentials: ${error.message}`);
}
