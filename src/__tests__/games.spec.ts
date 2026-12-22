import { describe, expect, it } from "vite-plus/test";
import {
  genreOf,
  inCommon,
  isAdult,
  isOnlineMultiplayer,
  playableByGenre,
  type Game
} from "../games.js";

const game = (over: Partial<Game>): Game => ({
  id: 1,
  name: `Game`,
  modes: [1, 38],
  descriptors: [],
  tags: [],
  reviews: 0,
  ...over
});

describe(`inCommon`, () => {
  it(`keeps only games in every library`, () => {
    // WHY: one player without the game means the group cannot play it.
    expect(
      inCommon([
        [1, 2, 3],
        [2, 3, 4],
        [3, 2, 9]
      ])
    ).toEqual([2, 3]);
  });

  it(`finds nothing when one library is empty`, () => {
    expect(inCommon([[1, 2], []])).toEqual([]);
  });

  it(`finds nothing when there are no libraries`, () => {
    expect(inCommon([])).toEqual([]);
  });
});

// The mode lists below are what Steam's store returned for these games on 2026-12-21.
describe(`isOnlineMultiplayer`, () => {
  it.each([
    [`Lethal Company`, [2, 1, 9, 38]],
    [`PUBG`, [1, 49, 36]],
    [`Counter-Strike 2`, [1, 27]],
    // Says only "Multi-player" and "Co-op".
    [`Dota 2`, [1, 9]]
  ])(`lists %s`, (_name, modes) => {
    expect(isOnlineMultiplayer(game({ modes }))).toBe(true);
  });

  it.each([
    [`a single-player game, Cyberpunk 2077`, [2]],
    // WHY: a game night on Discord is people in different houses.
    [`a couch-only game`, [1, 9, 24, 39]],
    [`a LAN-only game`, [1, 47]],
    [`a game with no modes at all`, []]
  ])(`leaves out %s`, (_name, modes) => {
    expect(isOnlineMultiplayer(game({ modes }))).toBe(false);
  });
});

// Descriptors and tag places below are also Steam's own, from the same day.
describe(`isAdult`, () => {
  const HENTAI = 9130;
  /** Twenty tags, with Hentai in the given place. */
  const hentaiAt = (place: number): number[] =>
    Array.from({ length: 20 }, (_, i) => (i + 1 === place ? HENTAI : 21));

  it.each([
    [`HuniePop`, [1, 3, 5, 4], hentaiAt(5)],
    // Flagged, without the tag.
    [`Sex With Friends`, [1, 3, 4, 5], []],
    // Tagged, without the flag.
    [`Action Taimanin`, [1, 5], hentaiAt(3)]
  ])(`leaves out %s`, (_name, descriptors, tags) => {
    // WHY: members may be under 18.
    expect(isAdult(game({ descriptors, tags }))).toBe(true);
  });

  it.each([
    // WHY: mature is not adults only. These are the games people meet up for.
    [`Baldur's Gate 3`, [1, 2, 5], []],
    [`Rust`, [1, 2, 5], []],
    [`Dead by Daylight`, [2, 5], []],
    // A dating sim that is not about sex.
    [`Monster Prom`, [5], [9551]],
    // WHY: players tag games as a joke.
    [`NBA 2K27`, [], hentaiAt(19)]
  ])(`keeps %s`, (_name, descriptors, tags) => {
    expect(isAdult(game({ descriptors, tags }))).toBe(false);
  });
});

describe(`genreOf`, () => {
  it(`uses the most voted tag that names a genre`, () => {
    // Phasmophobia, whose top tag is Horror.
    expect(genreOf(game({ tags: [1667, 3843, 3859, 1721] }))).toContain(
      `Horror`
    );
  });

  it(`ignores a genre far down the list`, () => {
    // PEAK, a climbing game: Action Roguelike is 12th and Horror 17th.
    const peak = [
      3859, 3843, 1685, 21, 3968, 3834, 3839, 1719, 4191, 5125, 4166, 42_804,
      4747, 19, 16_689, 1625, 1667
    ];
    expect(genreOf(game({ tags: peak }))).toContain(`Adventure`);
  });

  it(`prefers a specific genre to a wide one voted higher`, () => {
    // WHY: "Action" tells nobody what kind of night it will be.
    expect(genreOf(game({ tags: [19, 5900] }))).toContain(`Walking`);
  });

  it(`has a place for a game with no useful tags`, () => {
    expect(genreOf(game({ tags: [] }))).toContain(`Everything else`);
  });
});

describe(`playableByGenre`, () => {
  it(`drops what cannot be listed, and puts the best known first`, () => {
    const groups = playableByGenre([
      game({ name: `Niche horror`, tags: [1667], reviews: 5 }),
      game({ name: `Famous horror`, tags: [1667], reviews: 900 }),
      game({ name: `Solo horror`, tags: [1667], modes: [2] }),
      game({ name: `Adult horror`, tags: [1667], descriptors: [3] }),
      game({ name: `Kart racer`, tags: [699] })
    ]);
    expect(groups.map((g) => g.games.map(({ name }) => name))).toEqual([
      [`Famous horror`, `Niche horror`],
      [`Kart racer`]
    ]);
  });
});
