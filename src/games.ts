/**
 * Which games a group can play together, and how to sort them.
 *
 * Pure functions over plain data, so every rule here is tested without Steam.
 */

/** One Steam store entry, cut down to the fields the rules read. */
export interface Game {
  id: number;
  name: string;
  /** Steam's player modes: see {@link ONLINE} and {@link LOCAL}. */
  modes: readonly number[];
  /** Steam's mature-content flags: see {@link isAdult}. */
  descriptors: readonly number[];
  /** Store tag ids, most voted first. */
  tags: readonly number[];
  /** How many reviews it has: a stand-in for how well known it is. */
  reviews: number;
}

/**
 * The tags worth believing.
 *
 * Players vote on tags. Steam lists twenty, and the last ones are often jokes or stretches: PEAK, a climbing game, is tagged Horror in seventeenth place.
 */
const topTags = (tags: readonly number[]): readonly number[] =>
  tags.slice(0, 8);

/** The app ids that are in every library. */
export const inCommon = (
  libraries: ReadonlyArray<readonly number[]>
): number[] => {
  const first = libraries.at(0) ?? [];
  const others = libraries.slice(1).map((library) => new Set(library));
  return [...new Set(first)].filter((id) => others.every((o) => o.has(id)));
};

/** MMO, Cross-Platform Multiplayer, Online PvP, Online Co-op. */
const ONLINE = new Set([20, 27, 36, 38]);
/** Multi-player and Co-op, which do not say how. Many older games have only these. */
const UNSPECIFIED = new Set([1, 9]);
/** Shared/Split Screen, its PvP and Co-op kinds, and the two LAN kinds. */
const LOCAL = new Set([24, 37, 39, 47, 48]);

/**
 * Can people in different houses play it together?
 *
 * A game that says only "Multi-player" gets the benefit of the doubt: Dota 2 is one. A game that says "Multi-player" and "Split Screen", and nothing about online, does not.
 */
export const isOnlineMultiplayer = ({ modes }: Game): boolean =>
  modes.some((mode) => ONLINE.has(mode)) ||
  (modes.some((mode) => UNSPECIFIED.has(mode)) &&
    !modes.some((mode) => LOCAL.has(mode)));

/** Steam's "Adult Only Sexual Content" flag. */
const ADULTS_ONLY = 3;
/** Steam's Hentai tag. */
const HENTAI = 9130;

/**
 * Is it mainly about sexual content? Members may be under 18, so such a game is never listed.
 *
 * This is "adults only", not "mature". Baldur's Gate 3 has sex scenes and Dead by Daylight has gore, and both stay.
 *
 * Checked against 2,837 multiplayer games on 2026-12-21. The flag fits only pornographic games. A few hentai games lack it, and those have the tag near the top of their list. Further down the tag is a joke that players make: NBA 2K27 has it in nineteenth place.
 */
export const isAdult = ({ descriptors, tags }: Game): boolean =>
  descriptors.includes(ADULTS_ONLY) || topTags(tags).includes(HENTAI);

/**
 * Genres that tell a group what kind of night it will be, with the store tags that mean each one.
 *
 * Tag ids come from Steam's `IStoreService/GetTagList`.
 */
const SPECIFIC: ReadonlyArray<readonly [string, readonly number[]]> = [
  // Horror, Psychological Horror, Survival Horror
  [`👻 Horror`, [1667, 1721, 3978]],
  [`🚶 Walking sims`, [5900]],
  // Party, Party Game, Social Deduction, Trivia, Word Game
  [`🎉 Party`, [7108, 7178, 745_697, 10_437, 24_003]],
  // Survival, Crafting, Base Building, Open World Survival Craft
  [`🏕️ Survival & crafting`, [1662, 1702, 7332, 1_100_689]],
  // Massively Multiplayer, MMORPG
  [`🌍 MMO`, [128, 1754]],
  // FPS, Shooter, Third-Person, Top-Down, Arena, Looter, Hero, Boomer, Extraction Shooter, Battle Royale
  [
    `🔫 Shooters`,
    [
      1663, 1774, 3814, 4637, 5547, 353_880, 620_519, 1_023_537, 1_199_779,
      176_981
    ]
  ],
  // Racing, Combat Racing, Driving
  [`🏎️ Racing`, [699, 4102, 1644]],
  // Sports, Golf, Mini Golf, Basketball, Tennis, Football (Soccer), Football (American)
  [`⚽ Sports`, [701, 7038, 22_955, 1746, 5914, 1_254_546, 1_254_552]],
  // Fighting, 2D Fighter, 3D Fighter, Beat 'em up
  [`🥊 Fighting`, [1743, 4736, 6506, 4158]],
  // Roguelike, Roguelite, Action Roguelike, Roguelike Deckbuilder
  [`🎲 Roguelikes`, [1716, 3959, 42_804, 1_091_588]],
  // Card Game, Board Game, Tabletop, Deckbuilding, Trading Card Game, Card Battler
  [`🃏 Cards & tabletop`, [1666, 1770, 17_389, 32_322, 9271, 791_774]],
  // Strategy, Turn-Based, RTS, 4X, Grand Strategy, Tower Defense, MOBA, Auto Battler, Wargame
  [`♟️ Strategy`, [9, 1741, 1676, 1670, 4364, 1645, 1718, 1_084_988, 4684]],
  // RPG, Action RPG, JRPG, CRPG, Dungeon Crawler
  [`🐉 RPG`, [122, 4231, 4434, 4474, 1720]],
  // Puzzle, Puzzle Platformer, Escape Room
  [`🧩 Puzzle`, [1664, 5537, 769_306]],
  // Platformer, 2D, 3D, Precision
  [`🍄 Platformers`, [1625, 5379, 5395, 3877]],
  // Simulation, Sandbox, City Builder, Automation, Farming, Life, Colony Sim, Building
  [
    `🛠️ Sims & sandbox`,
    [599, 3810, 4328, 255_534, 87_918, 10_235, 220_585, 1643]
  ]
];

/** Tags so wide that they are used only when nothing above fits. */
const BROAD: ReadonlyArray<readonly [string, readonly number[]]> = [
  // Adventure, Action-Adventure, Exploration
  [`🧭 Adventure`, [21, 4106, 3834]],
  [`💥 Action`, [19]],
  [`☕ Casual`, [597]]
];

const OTHER = `🎮 Everything else`;

/** The order the genres are shown in. */
const ORDER = [...SPECIFIC, ...BROAD].map(([genre]) => genre).concat(OTHER);

/** The one genre a game is listed under: the first of its top tags to name one. */
export const genreOf = ({ tags }: Game): string => {
  const top = topTags(tags);
  for (const genres of [SPECIFIC, BROAD]) {
    for (const tag of top) {
      const match = genres.find(([, ids]) => ids.includes(tag));
      if (match !== undefined) return match[0];
    }
  }
  return OTHER;
};

export interface GenreGroup {
  genre: string;
  /** Best known first, so that a shortened list keeps the likely picks. */
  games: Game[];
}

/** The games a group can play together, by genre. */
export const playableByGenre = (games: readonly Game[]): GenreGroup[] => {
  const playable = games
    .filter((game) => isOnlineMultiplayer(game) && !isAdult(game))
    .toSorted((a, b) => b.reviews - a.reviews);
  return ORDER.map((genre) => ({
    genre,
    games: playable.filter((game) => genreOf(game) === genre)
  })).filter((group) => group.games.length > 0);
};
