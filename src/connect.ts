import { endpoint } from "@discordkit/core";
import { createOAuth2, type OAuth2 } from "@discordkit/oauth";
import * as v from "valibot";
import type { Env } from "./env.js";

/**
 * Reading a player's Steam account from their Discord profile.
 *
 * A bot cannot see connected accounts. Only the player can grant that, through OAuth, so joining a check-in takes one trip through Discord's own consent page.
 */

export const CALLBACK_PATH = `/connect/callback`;

const oauth = (env: Env, origin: string): OAuth2 =>
  createOAuth2({
    clientId: env.DISCORD_APPLICATION_ID,
    clientSecret: env.DISCORD_CLIENT_SECRET,
    redirectUri: `${origin}${CALLBACK_PATH}`
  });

/** The link behind the Connect button. */
export const connectUrl = (env: Env, origin: string, state: string): string =>
  oauth(env, origin)
    .createAuthorizationURL({
      // `identify` is what proves the person who came back is the person who pressed the button.
      scopes: [`identify`, `connections`],
      state,
      // Skips the consent page for someone who has approved before.
      prompt: `none`
    })
    .toString();

const userSchema = v.object({ id: v.string() });

const connectionsSchema = v.array(
  v.object({
    id: v.string(),
    name: v.string(),
    type: v.string(),
    verified: v.boolean(),
    revoked: v.optional(v.boolean(), false)
  })
);

/**
 * Read one resource as the player.
 *
 * A plain `fetch`, not `discord.asUser()` from `@discordkit/core`. As of 4.3.0 that sets the token on a client the whole Worker shares, and when two people connect at once it can leave one player's token in use for everything sent after. Here that would mix up two people's accounts.
 */
const readAs = async (accessToken: string, path: string): Promise<unknown> => {
  const response = await fetch(new URL(path, endpoint), {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Discord answered ${path} with ${String(response.status)}`);
  }
  return response.json();
};

export interface Account {
  userId: string;
  /** Null when no Steam account is connected to their Discord profile. */
  steam: { id: string; name: string } | null;
}

/**
 * Trade the code Discord sent back for the player's Discord id and Steam account.
 *
 * The access token lives only in this function. It is never stored or returned.
 */
export const readAccount = async (
  env: Env,
  origin: string,
  code: string
): Promise<Account> => {
  const { accessToken } = await oauth(env, origin).validateAuthorizationCode(
    code
  );
  const [user, connections] = await Promise.all([
    readAs(accessToken, `users/@me`),
    readAs(accessToken, `users/@me/connections`)
  ]);
  const steam = v
    .parse(connectionsSchema, connections)
    .find((c) => c.type === `steam` && c.verified && !c.revoked);
  return {
    userId: v.parse(userSchema, user).id,
    steam: steam === undefined ? null : { id: steam.id, name: steam.name }
  };
};
