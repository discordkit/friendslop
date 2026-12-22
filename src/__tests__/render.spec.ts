import {
  messageComponentSchema,
  type MessageComponent
} from "@discordkit/client";
import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";
import type { Game, GenreGroup } from "../games.js";
import {
  closedCard,
  connectReply,
  failedCard,
  openCard,
  resultsCard
} from "../render.js";

const HOST = `200000000000000001`;
const PLAYERS = [HOST, `200000000000000002`];

const textOf = (components: MessageComponent): string =>
  [
    ...JSON.stringify(components).matchAll(
      /"content":(?<t>"(?:[^"\\]|\\.)*")/gu
    )
  ]
    .map((m) => JSON.parse(m.groups?.t ?? `""`) as string)
    .join(`\n`);

const group = (genre: string, names: string[]): GenreGroup => ({
  genre,
  games: names.map((name, id): Game => ({
    id,
    name,
    modes: [],
    descriptors: [],
    tags: [],
    reviews: 0
  }))
});

describe(`cards`, () => {
  it.each([
    [`open`, openCard({ hostId: HOST, closesAt: 1e12, playerIds: PLAYERS })],
    [`closed`, closedCard(PLAYERS)],
    [`failed`, failedCard(PLAYERS)],
    [
      `results`,
      resultsCard({
        playerIds: PLAYERS,
        unreadable: [],
        discordIds: new Map(),
        groups: [group(`Horror`, [`Phasmophobia`])]
      })
    ]
  ])(`the %s card is a layout Discord accepts`, (_name, card) => {
    expect(v.safeParse(messageComponentSchema, card).success).toBe(true);
  });

  it(`counts down with Discord's own timestamp`, () => {
    // WHY: Discord updates `:R` by itself. Editing the message every second would hit rate limits.
    expect(
      textOf(
        openCard({ hostId: HOST, closesAt: 1_800_000_000_000, playerIds: [] })
      )
    ).toContain(`<t:1800000000:R>`);
  });

  it(`has no buttons once closed`, () => {
    expect(JSON.stringify(closedCard(PLAYERS))).not.toContain(`customId`);
  });
});

describe(`resultsCard`, () => {
  it(`stays inside Discord's 4000 characters, and keeps every genre`, () => {
    // WHY: Discord refuses a longer message outright, and the check-in is already erased by then. The group would get nothing.
    const groups = Array.from({ length: 20 }, (_, g) =>
      group(
        `Genre ${String(g)}`,
        Array.from(
          { length: 60 },
          (__, i) => `A Fairly Long Game Name ${String(i)}`
        )
      )
    );
    const players = Array.from(
      { length: 25 },
      (_, i) => `2000000000000000${String(i).padStart(2, `0`)}`
    );
    // Half of them linked, because a link is longer or shorter than the name it replaces.
    const discordIds = new Map(
      Array.from({ length: 30 }, (_, i) => [i * 2, `1384276457596911676`])
    );
    const text = textOf(
      resultsCard({ playerIds: players, unreadable: [], discordIds, groups })
    );
    expect(text.length).toBeLessThanOrEqual(4000);
    for (const { genre } of groups) expect(text).toContain(`**${genre}**`);
    expect(text).toMatch(/and \d+ more/u);
  });

  it(`says when someone's library is not counted`, () => {
    // WHY: otherwise the list claims that person owns games they may not.
    const text = textOf(
      resultsCard({
        playerIds: PLAYERS,
        unreadable: [`200000000000000003`],
        discordIds: new Map(),
        groups: [group(`Horror`, [`Phasmophobia`])]
      })
    );
    expect(text).toContain(`<@200000000000000003>`);
  });

  it(`links a game to its Discord profile, and names one that has none`, () => {
    // WHY: a link shows Discord's own name for the game. Without an id there is nothing to link to, but the group still owns the game, so it must not vanish.
    const text = textOf(
      resultsCard({
        playerIds: PLAYERS,
        unreadable: [],
        discordIds: new Map([[0, `1384276457596911676`]]),
        groups: [group(`Adventure`, [`PEAK`, `Tiny Indie Game`])]
      })
    );
    expect(text).toContain(`<@$1384276457596911676> · Tiny Indie Game`);
  });

  it(`does not let a game name format or ping`, () => {
    const text = textOf(
      resultsCard({
        playerIds: PLAYERS,
        unreadable: [],
        discordIds: new Map(),
        groups: [group(`Action`, [`**@everyone** <@1>`])]
      })
    );
    expect(text).toContain(String.raw`\*\*\@everyone\*\* \<\@1\>`);
  });

  it(`does not list one person's library`, () => {
    // WHY: with one player, "games in common" is that player's whole library.
    const text = textOf(
      resultsCard({
        playerIds: [HOST],
        unreadable: [],
        discordIds: new Map(),
        groups: [group(`Horror`, [`Phasmophobia`])]
      })
    );
    expect(text).not.toContain(`Phasmophobia`);
  });
});

describe(`connectReply`, () => {
  it(`fits a real link inside Discord's 512-character button limit`, () => {
    const url = `https://discord.com/oauth2/authorize?client_id=1000000000000000001&redirect_uri=https%3A%2F%2Ffriendslop.saeris.workers.dev%2Fconnect%2Fcallback&response_type=code&scope=identify+connections&state=${`a`.repeat(64)}.${crypto.randomUUID()}&prompt=none`;
    expect(url.length).toBeLessThan(512);
    expect(
      v.safeParse(messageComponentSchema, connectReply(url).components).success
    ).toBe(true);
  });
});
