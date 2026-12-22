import * as v from "valibot";
import type { Game } from "./games.js";

const API = `https://api.steampowered.com`;

/** The message carries the status only. The request URL holds the API key. */
const getJson = async (url: URL): Promise<unknown> => {
  const response = await fetch(url);
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${String(response.status)}`);
  }
  return response.json();
};

const librarySchema = v.object({
  response: v.object({
    game_count: v.optional(v.number()),
    games: v.optional(v.array(v.object({ appid: v.number() })), [])
  })
});

/**
 * The app ids one Steam account owns, or null if its game details are private.
 *
 * Steam answers a private library with an empty object rather than an error, so a missing `game_count` is the only sign.
 */
export const getLibrary = async (
  key: string,
  steamId: string
): Promise<number[] | null> => {
  const url = new URL(`${API}/IPlayerService/GetOwnedGames/v1/`);
  url.search = new URLSearchParams({
    key,
    steamid: steamId,
    // Free games are left out unless asked for, and then only the ones they have played are listed.
    include_played_free_games: `true`,
    // Steam hides small games it has not vetted yet. Those are exactly the cheap co-op games this bot is for.
    skip_unvetted_apps: `false`
  }).toString();
  const { response } = v.parse(librarySchema, await getJson(url));
  return response.game_count === undefined
    ? null
    : response.games.map(({ appid }) => appid);
};

const storeSchema = v.object({
  response: v.object({
    store_items: v.optional(
      v.array(
        v.object({
          id: v.number(),
          success: v.number(),
          visible: v.optional(v.boolean(), false),
          /** 0 is a game. Tools, soundtracks and DLC have other numbers. */
          type: v.optional(v.number()),
          name: v.optional(v.string(), ``),
          content_descriptorids: v.optional(v.array(v.number()), []),
          tagids: v.optional(v.array(v.number()), []),
          categories: v.optional(
            v.object({
              supported_player_categoryids: v.optional(v.array(v.number()), [])
            }),
            {}
          ),
          reviews: v.optional(
            v.object({
              summary_filtered: v.optional(
                v.object({ review_count: v.optional(v.number(), 0) })
              )
            })
          )
        })
      ),
      []
    )
  })
});

/** Steam answers 400 when the URL passes about 8 KB, which is near 260 ids. */
const BATCH = 200;
/** A Worker on the free plan may make 50 requests per run, and the libraries need most of the rest. */
const MAX_BATCHES = 15;

/**
 * Look games up in the Steam store. Needs no key.
 *
 * Anything the store will not describe is left out: without its content flags, the bot cannot tell that it is safe to list.
 */
export const getGames = async (appIds: readonly number[]): Promise<Game[]> => {
  const batches = Array.from(
    { length: Math.min(Math.ceil(appIds.length / BATCH), MAX_BATCHES) },
    (_, i) => appIds.slice(i * BATCH, (i + 1) * BATCH)
  );
  const pages = await Promise.all(
    batches.map(async (ids) => {
      const url = new URL(`${API}/IStoreBrowseService/GetItems/v1/`);
      url.searchParams.set(
        `input_json`,
        JSON.stringify({
          ids: ids.map((appid) => ({ appid })),
          context: { language: `english`, country_code: `US` },
          data_request: { include_tag_count: 20, include_reviews: true }
        })
      );
      return v.parse(storeSchema, await getJson(url)).response.store_items;
    })
  );
  return pages
    .flat()
    .filter((item) => item.success === 1 && item.visible && item.type === 0)
    .map((item) => ({
      id: item.id,
      name: item.name,
      modes: item.categories.supported_player_categoryids,
      descriptors: item.content_descriptorids,
      tags: item.tagids,
      reviews: item.reviews?.summary_filtered?.review_count ?? 0
    }));
};
