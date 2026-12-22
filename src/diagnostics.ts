import { createConsoleReporter, defineDiagnostics } from "nostics";

/**
 * Stable codes for the things that can go wrong at the edges.
 *
 * No message may carry a user id, a Steam id, a game list or a token. Cloudflare keeps logs for three days, which is longer than the bot keeps anything else.
 */
export const diagnostics = defineDiagnostics({
  docsBase: (code) =>
    `https://github.com/discordkit/friendslop/blob/main/README.md#${code.toLowerCase()}`,
  reporters: [createConsoleReporter()],
  codes: {
    /** A 403 is a missing permission and a 429 is rate limiting; they differ. */
    DISCORD_REQUEST_FAILED: {
      why: (p: { action: string; status?: number }) =>
        `Discord rejected ${p.action}${p.status === undefined ? `` : ` with ${String(p.status)}`}.`,
      fix: (p: { action: string; status?: number }) =>
        p.status === 403
          ? `Give the bot View Channel and Send Messages in that channel.`
          : `Check DISCORD_BOT_TOKEN, and that the channel still exists.`
    },

    /** The OAuth exchange, or one of the two reads after it. */
    CONNECT_FAILED: {
      why: (p: { detail: string }) =>
        `A player could not connect their Steam account: ${p.detail}`,
      fix: (_p: { detail: string }) =>
        `Check DISCORD_CLIENT_SECRET, and that <origin>/connect/callback is listed under OAuth2 → Redirects in the Discord developer portal.`
    },

    /** Steam's Web API or its store. */
    STEAM_REQUEST_FAILED: {
      why: (p: { action: string; detail: string }) =>
        `Steam failed ${p.action}: ${p.detail}`,
      fix: (_p: { action: string; detail: string }) =>
        `A 401 or 403 means STEAM_API_KEY is wrong. Anything else is usually Steam itself, which goes down for maintenance on Tuesdays.`
    },

    /** Discord's list of games. The results still go out, with plain names. */
    GAME_LINKS_FAILED: {
      why: (p: { detail: string }) =>
        `The results went out without links to Discord's game profiles: ${p.detail}`,
      fix: (_p: { detail: string }) =>
        `Once is usually Discord being busy. Every time means that Discord changed the list, which it does not document: see src/gameLinks.ts.`
    },

    /** Almost always means the registered commands and the code have drifted. */
    UNKNOWN_INTERACTION: {
      why: (p: { name: string }) => `No handler for interaction \`${p.name}\`.`,
      fix: (_p: { name: string }) =>
        `Run \`vp run commands:register\`, or add a case for it in interactions.ts.`
    }
  }
});

/** Pull a status code out of whatever the Discord client threw. */
export const statusOf = (error: unknown): number | undefined => {
  if (typeof error === `object` && error !== null && `status` in error) {
    const { status } = error;
    if (typeof status === `number`) return status;
  }
  return undefined;
};
