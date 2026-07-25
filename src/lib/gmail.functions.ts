import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// NOTE: every import of a *.server.ts module below is a dynamic import performed
// inside the handler. The handler body is stripped from the client bundle, so
// GOOGLE_CLIENT_SECRET and the stored refresh token can never be bundled.

export interface GmailStatus {
  connected: boolean;
  email: string | null;
  connectedAt: string | null;
}

/** Returns connection status only — deliberately never returns a token. */
export const getGmailStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<GmailStatus> => {
    const { getStoredCredentials } = await import("./gmail/credentials.server");
    const credentials = await getStoredCredentials(context.userId);

    if (!credentials) return { connected: false, email: null, connectedAt: null };

    return {
      connected: true,
      email: credentials.googleEmail,
      connectedAt: credentials.connectedAt,
    };
  });

/**
 * Builds the Google consent URL. The caller redirects the browser to it; Google
 * sends the user back to /api/gmail/callback with an authorization code.
 */
export const startGmailConnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ url: string }> => {
    const { buildConsentUrl, resolveRedirectUri } = await import("./gmail/oauth.server");

    const request = getRequest();
    if (!request?.url) throw new Error("Cannot resolve request URL for OAuth redirect.");

    const redirectUri = resolveRedirectUri(request.url);
    return { url: await buildConsentUrl(context.userId, redirectUri) };
  });

export const disconnectGmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: true }> => {
    const { deleteCredentials } = await import("./gmail/credentials.server");
    await deleteCredentials(context.userId);
    return { ok: true };
  });
