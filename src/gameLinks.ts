import * as v from "valibot";

/** Every game Discord can detect: about 26,000, or 13 MB. Public, but not in Discord's docs. */
const DETECTABLE = `https://discord.com/api/v10/applications/detectable`;

const detectableSchema = v.array(
  v.object({
    id: v.string(),
    /** The same game in other stores. */
    third_party_skus: v.optional(
      v.array(v.object({ distributor: v.string(), id: v.nullish(v.string()) })),
      []
    )
  })
);

/**
 * Discord's own id for each Steam game, by Steam app id. With it, a message can link to the game's profile in Discord.
 *
 * A game that Discord does not know is left out. The whole list is downloaded because there is no way to ask for one game.
 */
export const getDiscordIds = async (
  appIds: readonly number[]
): Promise<Map<number, string>> => {
  if (appIds.length === 0) return new Map();
  const response = await fetch(DETECTABLE);
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${String(response.status)}`);
  }
  const wanted = new Set(appIds);
  return new Map(
    v
      .parse(detectableSchema, await response.json())
      .flatMap((game) =>
        game.third_party_skus
          .filter(({ distributor }) => distributor === `steam`)
          .map((sku): [number, string] => [Number(sku.id), game.id])
      )
      .filter(([appId]) => wanted.has(appId))
  );
};
