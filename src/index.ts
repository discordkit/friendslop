import { verifyKey } from "@discordkit/core/requests/verifyKey";
import { CALLBACK_PATH } from "./connect.js";
import type { Env } from "./env.js";
import { handleInteraction } from "./interactions.js";
import { resultPage } from "./page.js";

export { CheckIn } from "./checkIn.js";

/**
 * The whole bot is requests in and replies out. It holds no Gateway connection.
 *
 * Inbou needs one because it reads typed messages. This bot only has commands and buttons, which Discord can send over HTTP. That matters on the free plan: one Gateway connection uses most of an account's daily Durable Object time, so a second bot holding its own would not fit.
 */

/** Sent back by Discord as `<object id>.<nonce>`: see `handleInteraction`. */
const readState = (
  env: Env,
  state: string
): { id: DurableObjectId; nonce: string } | null => {
  const match = /^(?<object>[0-9a-f]{64})\.(?<nonce>[0-9a-f-]{36})$/u.exec(
    state
  );
  if (match?.groups === undefined) return null;
  const { object, nonce } = match.groups;
  try {
    // Throws on an id this Worker did not make.
    return { id: env.CHECK_IN.idFromString(object), nonce };
  } catch {
    return null;
  }
};

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    // Always https: Discord accepts nothing else, and a dev tunnel hands requests over as plain http.
    const origin = `https://${url.host}`;

    if (request.method === `POST` && url.pathname === `/interactions`) {
      const body = await request.text();
      // This URL is public, so the signature is the only thing between a stranger and "press I'm in as any user". Discord also tests it: it sends bad signatures on purpose, and turns the endpoint off if one is accepted.
      const signed = await verifyKey(
        body,
        request.headers.get(`X-Signature-Ed25519`) ?? ``,
        request.headers.get(`X-Signature-Timestamp`) ?? ``,
        env.DISCORD_PUBLIC_KEY
      );
      if (!signed) {
        return new Response(`Bad signature`, { status: 401 });
      }
      return handleInteraction(env, origin, JSON.parse(body));
    }

    if (request.method === `GET` && url.pathname === CALLBACK_PATH) {
      const state = readState(env, url.searchParams.get(`state`) ?? ``);
      if (state === null) return resultPage(`expired`);
      const result = await env.CHECK_IN.get(state.id).finishConnecting(
        origin,
        state.nonce,
        // Missing when they press Cancel. Discord sends `error` instead.
        url.searchParams.get(`code`)
      );
      return resultPage(result);
    }

    return new Response(`Not found`, { status: 404 });
  }
} satisfies ExportedHandler<Env>;
