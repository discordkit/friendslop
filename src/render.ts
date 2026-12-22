import {
  ButtonStyle,
  ComponentType,
  type ActionRow,
  type MessageComponent
} from "@discordkit/client";
import type { Game, GenreGroup } from "./games.js";

/**
 * Everything the bot says in Discord.
 *
 * Pure functions returning plain objects, so every message is testable without a network. Channel messages are Components V2, so that the buttons sit inside the card.
 */

export const BUTTON = { join: `checkin:join`, leave: `checkin:leave` } as const;

const OPEN = 0x5b_8d_ef;
const CLOSED = 0x3a_3f_44;
const RESULTS = 0x4a_9b_6e;

/** Discord's cap on the text in one V2 message is 4000. The rest is headroom. */
const TEXT_MAX = 3800;

const card = (
  accentColor: number,
  text: string,
  ...rows: ActionRow[]
): MessageComponent => [
  {
    type: ComponentType.Container,
    accentColor,
    components: [{ type: ComponentType.TextDisplay, content: text }, ...rows]
  }
];

const mention = (userId: string): string => `<@${userId}>`;

const mentions = (userIds: readonly string[]): string =>
  userIds.length === 0 ? `nobody yet` : userIds.map(mention).join(` `);

export interface CheckInCard {
  hostId: string;
  /** Epoch milliseconds. */
  closesAt: number;
  playerIds: readonly string[];
}

/** The open check-in. Discord counts `<t:…:R>` down on its own, so the timer needs no edits. */
export const openCard = ({
  hostId,
  closesAt,
  playerIds
}: CheckInCard): MessageComponent => {
  const seconds = String(Math.ceil(closesAt / 1000));
  return card(
    OPEN,
    [
      `## 🎮 Who's in for game night?`,
      `${mention(hostId)} is getting a group together. Check-in closes <t:${seconds}:R>, at <t:${seconds}:t>.`,
      `**In (${String(playerIds.length)}):** ${mentions(playerIds)}`,
      `-# When it closes, I list the multiplayer games everyone here owns on Steam. Your library is only compared, never shown, and your Steam ID is deleted as soon as the list is posted.`
    ].join(`\n\n`),
    {
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.Button,
          style: ButtonStyle.Success,
          label: `I'm in`,
          customId: BUTTON.join
        },
        {
          type: ComponentType.Button,
          style: ButtonStyle.Secondary,
          label: `Drop out`,
          customId: BUTTON.leave
        }
      ]
    }
  );
};

/** The same message once the timer ends, without its buttons. */
export const closedCard = (playerIds: readonly string[]): MessageComponent =>
  card(
    CLOSED,
    `## 🎮 Check-in closed\n\n**In (${String(playerIds.length)}):** ${mentions(playerIds)}`
  );

/** Game names are other people's text, so stop them from being read as formatting. */
const plain = (name: string): string =>
  name.replaceAll(/[\\*_~`|[\]<>@#]/gu, `\\$&`);

/** Discord's own ids for games, by Steam app id. */
type DiscordIds = ReadonlyMap<number, string>;

/** `<@$id>` shows a game's name and opens its profile in Discord. A game that Discord does not know is plain text. */
const gameName = ({ id, name }: Game, discordIds: DiscordIds): string => {
  const discordId = discordIds.get(id);
  return discordId === undefined ? plain(name) : `<@$${discordId}>`;
};

const genreBlock = (
  { genre, games }: GenreGroup,
  discordIds: DiscordIds,
  limit: number
): string => {
  const hidden = games.length - limit;
  const names = games.slice(0, limit).map((g) => gameName(g, discordIds));
  return `**${genre}**\n${names.join(` · `)}${hidden > 0 ? ` · *and ${String(hidden)} more*` : ``}`;
};

/** The longest list that fits in one message. Every genre is shortened by the same rule, so none disappears. */
const fitGroups = (
  groups: readonly GenreGroup[],
  discordIds: DiscordIds,
  room: number
): string => {
  const longest = Math.max(...groups.map(({ games }) => games.length));
  const upTo = (limit: number): string =>
    groups.map((g) => genreBlock(g, discordIds, limit)).join(`\n\n`);
  for (let limit = longest; limit > 1; limit--) {
    const text = upTo(limit);
    if (text.length <= room) return text;
  }
  return upTo(1);
};

export interface Outcome {
  /** Everyone whose library was compared. */
  playerIds: readonly string[];
  /** Everyone who joined, but whose library could not be read at the end. */
  unreadable: readonly string[];
  groups: readonly GenreGroup[];
  discordIds: DiscordIds;
}

const DISCLAIMER = `-# Adults-only games are left out. Data from Steam, as is. Not affiliated with Valve.`;

export const resultsCard = ({
  playerIds,
  unreadable,
  groups,
  discordIds
}: Outcome): MessageComponent => {
  const skipped =
    unreadable.length === 0
      ? []
      : [
          `⚠️ I couldn't read ${mentions(unreadable)}'s library, so this list doesn't count it.`
        ];

  if (playerIds.length < 2) {
    return card(
      CLOSED,
      [
        `## 🎮 Not enough players`,
        `I need at least two libraries to compare. Start another check-in when more people are around.`,
        ...skipped
      ].join(`\n\n`)
    );
  }

  const count = groups.reduce((sum, { games }) => sum + games.length, 0);
  if (count === 0) {
    return card(
      CLOSED,
      [
        `## 🎮 No games in common`,
        `${mentions(playerIds)}, there's no online multiplayer game you all own. A free-to-play game could still work: I only see those once someone has played them.`,
        ...skipped
      ].join(`\n\n`)
    );
  }

  const top = [
    `## 🎮 ${String(count)} ${count === 1 ? `game` : `games`} you can all play`,
    `${mentions(playerIds)}, you all own these on Steam.`,
    ...skipped
  ].join(`\n\n`);
  const room = TEXT_MAX - top.length - DISCLAIMER.length - 4;
  return card(
    RESULTS,
    [top, fitGroups(groups, discordIds, room), DISCLAIMER].join(`\n\n`)
  );
};

/** Steam or the store failed, so there is no list to show. */
export const failedCard = (playerIds: readonly string[]): MessageComponent =>
  card(
    CLOSED,
    `## 🎮 Steam isn't answering\n\n${mentions(playerIds)}, I couldn't get the game list. Steam may be down for maintenance. Everything about this check-in is deleted, so start a new one in a little while.`
  );

/** A private reply. `components: []` also clears the buttons of the reply it replaces. */
export interface PrivateReply {
  content: string;
  components: ActionRow[];
}

const say = (content: string): PrivateReply => ({ content, components: [] });

export const connectReply = (url: string): PrivateReply => ({
  content: [
    `**One step left: let me see your Steam account.**`,
    `Discord will ask if I may see your username and your connected accounts. I use only your Steam ID, and only for this check-in. Then I delete it.`,
    `-# This link is yours alone and works for ten minutes.`
  ].join(`\n\n`),
  components: [
    {
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.Button,
          style: ButtonStyle.Link,
          label: `Connect Steam`,
          url
        }
      ]
    }
  ]
});

export const REPLY = {
  joined: (steamName: string): PrivateReply =>
    say(
      `✅ **You're in**, with the Steam account **${plain(steamName)}**. I'll post the games here when the check-in closes.`
    ),
  alreadyIn: say(`You're already in. Press **Drop out** to change your mind.`),
  left: say(`You're out, and I've deleted your Steam ID. Maybe next time!`),
  notIn: say(`You weren't in this check-in, so there's nothing to undo.`),
  over: say(
    `That check-in is over. Start a new one with \`/gamenight start\`.`
  ),
  full: say(
    `This check-in is full, sorry. It can compare 25 libraries at most.`
  ),
  noSteam: say(
    [
      `**There's no Steam account on your Discord profile yet.** To add one:`,
      [
        `1. In Discord, open **User Settings → Connections**.`,
        `2. Choose the **Steam** icon and sign in to Steam.`,
        `3. Come back here and press **I'm in** again.`
      ].join(`\n`),
      `-# You can turn off **Display on profile** for the connection. I can still use it, and nobody else will see it.`
    ].join(`\n\n`)
  ),
  privateLibrary: say(
    [
      `**Steam says your game library is private**, so I can't compare it. To change that:`,
      [
        `1. Open [your Steam privacy settings](<https://steamcommunity.com/my/edit/settings>).`,
        `2. Set **My profile** and **Game details** to **Public**.`,
        `3. Come back here and press **I'm in** again.`
      ].join(`\n`),
      `-# You can set it back to private after game night.`
    ].join(`\n\n`)
  ),
  wrongAccount: say(
    `The browser was signed in to a different Discord account. Switch to this one there, then press **I'm in** again.`
  ),
  declined: say(
    `No problem, I didn't read anything. Press **I'm in** if you change your mind.`
  ),
  failed: say(
    `Something went wrong while I was talking to Discord or Steam. Wait a minute, then press **I'm in** again.`
  ),
  started: say(
    `Check-in posted. Press **I'm in** on it if you're playing too.`
  ),
  alreadyRunning: say(
    `There's already a check-in open in this channel. End it early with \`/gamenight end\`.`
  ),
  cannotPost: say(
    `I can't post in this channel. Give me **View Channel** and **Send Messages** here, then try again.`
  ),
  ending: say(`Closing the check-in now.`),
  notRunning: say(
    `There's no check-in open in this channel. Start one with \`/gamenight start\`.`
  ),
  notYours: say(
    `Only the person who started this check-in, or someone with **Manage Events**, can end it early.`
  ),
  unknown: say(
    `I don't know that command. It may have just been updated, so try again in a minute.`
  )
} as const;
