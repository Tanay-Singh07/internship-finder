import { createFileRoute } from "@tanstack/react-router";

/**
 * Google redirects the browser here after the consent screen.
 *
 * This is a plain top-level navigation, so there is no Authorization header and
 * requireSupabaseAuth cannot be used. The user identity instead travels in the
 * HMAC-signed `state` parameter minted by startGmailConnect; an unsigned or
 * expired state is rejected outright.
 */
export const Route = createFileRoute("/api/gmail/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const settings = new URL("/settings", url.origin);

        const denied = url.searchParams.get("error");
        if (denied) {
          settings.searchParams.set("gmail", "denied");
          return Response.redirect(settings.toString(), 302);
        }

        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        if (!code || !state) {
          settings.searchParams.set("gmail", "invalid");
          return Response.redirect(settings.toString(), 302);
        }

        const { verifyState, exchangeCodeForTokens, resolveRedirectUri, fetchGoogleEmail } =
          await import("@/lib/gmail/oauth.server");

        const userId = await verifyState(state);
        if (!userId) {
          settings.searchParams.set("gmail", "invalid");
          return Response.redirect(settings.toString(), 302);
        }

        try {
          const redirectUri = resolveRedirectUri(request.url);
          const tokens = await exchangeCodeForTokens(code, redirectUri);
          const googleEmail = await fetchGoogleEmail(tokens.accessToken);

          const { saveCredentials } = await import("@/lib/gmail/credentials.server");
          await saveCredentials({
            userId,
            googleEmail,
            refreshToken: tokens.refreshToken,
            accessToken: tokens.accessToken,
            accessTokenExpiresAt: tokens.expiresAt,
            scope: tokens.scope,
          });

          settings.searchParams.set("gmail", "connected");
          return Response.redirect(settings.toString(), 302);
        } catch (error) {
          // Never surface the raw Google error to the browser — it can echo back
          // request parameters. Log server-side, show a generic failure.
          console.error("[gmail] OAuth callback failed", error);
          settings.searchParams.set("gmail", "failed");
          return Response.redirect(settings.toString(), 302);
        }
      },
    },
  },
});
