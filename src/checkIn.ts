import { DurableObject } from "cloudflare:workers";
import {
  createMessage,
  discord,
  editMessage,
  editOriginalInteractionResponse,
  MessageFlag,
  type MessageComponent
} from "@discordkit/client";
import { readAccount } from "./connect.js";
import { diagnostics, statusOf } from "./diagnostics.js";
import type { Env } from "./env.js";
import { getDiscordIds } from "./gameLinks.js";
import { inCommon, playableByGenre, type GenreGroup } from "./games.js";
import type { ConnectResult } from "./page.js";
import {
  closedCard,
  failedCard,
  openCard,
  REPLY,
  resultsCard,
  type PrivateReply
} from "./render.js";
import { getGames, getLibrary } from "./steam.js";

/**
 * One check-in, per channel. This object is the bot's only storage.
 *
 * It holds what one check-in needs and erases itself when the check-in ends. There is no database and no list of users, so there is nothing that could join up a person's activity in two servers.
 *
 * Every read and write is synchronous (`storage.kv`), and nothing is read before an `await` and written after it. Two people joining at once therefore cannot overwrite each other.
 */

interface State {
  channelId: string;
  hostId: string;
  /** Null for the moment between claiming the channel and Discord accepting the post. */
  messageId: string | null;
  closesAt: number;
}

/** Someone who pressed I'm in and has not come back from Discord's consent page. */
interface Pending {
  userId: string;
  /** Lets the bot rewrite the private reply for fifteen minutes. */
  interactionToken: string;
  expiresAt: number;
}

const STATE = `state`;
/** `player:<Discord user id>` holds a Steam id. */
const PLAYER = `player:`;
/** `pending:<nonce>` holds a {@link Pending}. */
const PENDING = `pending:`;

/** Shorter than the fifteen minutes an interaction token lives, so the private reply can always be rewritten. */
const LINK_TTL = 10 * 60_000;

/** One request per library, plus up to 15 to the store and 3 to Discord, stays under the free plan's 50 per run. */
export const MAX_PLAYERS = 25;

const message = (
  components: MessageComponent,
  ping: readonly string[] = []
): {
  flags: typeof MessageFlag.IS_COMPONENTS_V2;
  components: MessageComponent;
  allowedMentions: { users: string[] };
} => ({
  flags: MessageFlag.IS_COMPONENTS_V2,
  components,
  allowedMentions: { users: [...ping] }
});

const detailOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Report a failed Discord call and carry on. One missed edit must not lose the check-in. */
const attempt = async <T>(
  action: string,
  call: Promise<T>
): Promise<T | null> => {
  try {
    return await call;
  } catch (error) {
    // oxlint-disable-next-line new-cap -- nostics diagnostic codes are SCREAMING_CASE by design
    diagnostics.DISCORD_REQUEST_FAILED({ action, status: statusOf(error) });
    return null;
  }
};

/** Discord's ids for the listed games. Links are an extra, so if this fails the list still goes out, with plain names. */
const discordIdsFor = async (
  groups: readonly GenreGroup[]
): Promise<Map<number, string>> => {
  try {
    return await getDiscordIds(
      groups.flatMap(({ games }) => games.map(({ id }) => id))
    );
  } catch (error) {
    // oxlint-disable-next-line new-cap -- nostics diagnostic codes are SCREAMING_CASE by design
    diagnostics.GAME_LINKS_FAILED({ detail: detailOf(error) });
    return new Map();
  }
};

/** What came of one person's trip through the connect link. */
interface Admission {
  result: Exclude<ConnectResult, `expired`>;
  /** Shown back to them, so they can tell which account was used. Never stored. */
  steamName: string;
}

const refuse = (result: Exclude<Admission[`result`], `joined`>): Admission => ({
  result,
  steamName: ``
});

/** The reply each result gets in Discord. An expired link has no reply left to rewrite. */
const replyFor = ({ result, steamName }: Admission): PrivateReply =>
  result === `joined` ? REPLY.joined(steamName) : REPLY[result];

export class CheckIn extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    discord.setToken(`Bot ${env.DISCORD_BOT_TOKEN}`);
  }

  /** The check-in, or null once its time is up, even if the alarm has not run yet. */
  #open(): State | null {
    const state = this.ctx.storage.kv.get<State>(STATE);
    return state === undefined || state.closesAt <= Date.now() ? null : state;
  }

  #players(): Array<{ userId: string; steamId: string }> {
    return [...this.ctx.storage.kv.list<string>({ prefix: PLAYER })].map(
      ([key, steamId]) => ({ userId: key.slice(PLAYER.length), steamId })
    );
  }

  #playerIds(): string[] {
    return this.#players().map(({ userId }) => userId);
  }

  /** Forget the connect links that match. */
  #dropLinks(matches: (pending: Pending) => boolean): void {
    const { kv } = this.ctx.storage;
    // Copied out first, so that nothing is deleted under the cursor.
    const links = [...kv.list<Pending>({ prefix: PENDING })];
    for (const [key, pending] of links) if (matches(pending)) kv.delete(key);
  }

  /** Show who is in. */
  async #refresh(): Promise<void> {
    const state = this.#open();
    if (state?.messageId == null) return;
    await attempt(
      `updating the check-in`,
      editMessage({
        channel: state.channelId,
        message: state.messageId,
        body: message(openCard({ ...state, playerIds: this.#playerIds() }))
      })
    );
  }

  /**
   * Post a check-in and start its timer.
   *
   * The bot posts the message itself rather than as the command's reply. The results are posted the same way much later, so a missing permission shows up now, not after everyone has joined.
   */
  async start(
    channelId: string,
    hostId: string,
    minutes: number
  ): Promise<`started` | `alreadyRunning` | `cannotPost`> {
    if (this.ctx.storage.kv.get(STATE) !== undefined) return `alreadyRunning`;
    const state: State = {
      channelId,
      hostId,
      messageId: null,
      closesAt: Date.now() + minutes * 60_000
    };
    this.ctx.storage.kv.put(STATE, state);
    // Set before posting, so that a crash in between still cleans up.
    await this.ctx.storage.setAlarm(state.closesAt);

    const posted = await attempt(
      `posting the check-in`,
      createMessage({
        channel: channelId,
        body: message(openCard({ ...state, playerIds: [] }))
      })
    );
    if (posted === null) {
      await this.#erase();
      return `cannotPost`;
    }
    this.ctx.storage.kv.put(STATE, { ...state, messageId: posted.id });
    return `started`;
  }

  /** Someone pressed I'm in. Answers with a one-time code for their connect link. */
  join(
    messageId: string,
    userId: string,
    interactionToken: string
  ): { nonce: string } | `over` | `alreadyIn` | `full` {
    const { kv } = this.ctx.storage;
    if (this.#open()?.messageId !== messageId) return `over`;
    if (kv.get(PLAYER + userId) !== undefined) return `alreadyIn`;
    if (this.#players().length >= MAX_PLAYERS) return `full`;

    const now = Date.now();
    // Only their newest link works, and dead ones are not kept.
    this.#dropLinks((p) => p.userId === userId || p.expiresAt <= now);
    const nonce = crypto.randomUUID();
    kv.put(PENDING + nonce, {
      userId,
      interactionToken,
      expiresAt: now + LINK_TTL
    } satisfies Pending);
    return { nonce };
  }

  /** Someone pressed Drop out. */
  leave(messageId: string, userId: string): `left` | `notIn` | `over` {
    const { kv } = this.ctx.storage;
    if (this.#open()?.messageId !== messageId) return `over`;
    this.#dropLinks((p) => p.userId === userId);
    if (!kv.delete(PLAYER + userId)) return `notIn`;
    // The reply must reach Discord within three seconds, so it does not wait for this edit.
    this.ctx.waitUntil(this.#refresh());
    return `left`;
  }

  /**
   * Someone came back from Discord's consent page, with a code or without one.
   *
   * Not named `connect`: every stub already has a method by that name, which opens a socket.
   */
  async finishConnecting(
    origin: string,
    nonce: string,
    code: string | null
  ): Promise<ConnectResult> {
    const { kv } = this.ctx.storage;
    const pending = kv.get<Pending>(PENDING + nonce);
    if (pending === undefined) return `expired`;
    // Spent on first use, before anything can wait.
    kv.delete(PENDING + nonce);
    if (pending.expiresAt <= Date.now()) return `expired`;

    const admission = await this.#admit(origin, pending, code);
    const { result } = admission;
    const { content, components } = replyFor(admission);
    await Promise.all([
      attempt(
        `updating a private reply`,
        editOriginalInteractionResponse(
          {
            application: this.env.DISCORD_APPLICATION_ID,
            token: pending.interactionToken,
            body: { content, components }
          },
          { anonymous: true }
        )
      ),
      result === `joined` ? this.#refresh() : null
    ]);
    return result;
  }

  async #admit(
    origin: string,
    { userId }: Pending,
    code: string | null
  ): Promise<Admission> {
    if (code === null) return refuse(`declined`);

    try {
      const account = await readAccount(this.env, origin, code);
      // Without this, a link passed to someone else would pull that person into a check-in in a server they may not be in.
      if (account.userId !== userId) return refuse(`wrongAccount`);
      if (account.steam === null) return refuse(`noSteam`);
      // Looked at now only to say so while there is time to fix it. The library is read again at the end, not kept.
      const library = await getLibrary(
        this.env.STEAM_API_KEY,
        account.steam.id
      );
      if (library === null) return refuse(`privateLibrary`);

      // Time has passed since the button was pressed, so check again.
      if (this.#open() === null) return refuse(`over`);
      if (this.#players().length >= MAX_PLAYERS) return refuse(`full`);
      this.ctx.storage.kv.put(PLAYER + userId, account.steam.id);
      return { result: `joined`, steamName: account.steam.name };
    } catch (error) {
      // oxlint-disable-next-line new-cap -- nostics diagnostic codes are SCREAMING_CASE by design
      diagnostics.CONNECT_FAILED({ detail: detailOf(error) });
      return refuse(`failed`);
    }
  }

  /** Close early. The alarm does the work, so there is one path to the results. */
  async end(
    userId: string,
    canManage: boolean
  ): Promise<`ending` | `notRunning` | `notYours`> {
    const state = this.#open();
    if (state === null) return `notRunning`;
    if (state.hostId !== userId && !canManage) return `notYours`;
    const now = Date.now();
    this.ctx.storage.kv.put(STATE, { ...state, closesAt: now });
    await this.ctx.storage.setAlarm(now);
    return `ending`;
  }

  /** Time is up: compare, post, and forget. */
  override async alarm(): Promise<void> {
    const state = this.ctx.storage.kv.get<State>(STATE);
    const players = this.#players();
    // Erased before the slow part. If this run dies halfway, the group loses one list, and nobody's Steam id is left behind.
    await this.#erase();
    if (state?.messageId == null) return;

    const playerIds = players.map(({ userId }) => userId);
    await attempt(
      `closing the check-in`,
      editMessage({
        channel: state.channelId,
        message: state.messageId,
        body: message(closedCard(playerIds))
      })
    );
    await attempt(
      `posting the results`,
      createMessage({
        channel: state.channelId,
        // They asked for this list, so it pings them.
        body: message(await this.#compare(players), playerIds)
      })
    );
  }

  async #compare(
    players: ReadonlyArray<{ userId: string; steamId: string }>
  ): Promise<MessageComponent> {
    const readings = await Promise.all(
      players.map(async ({ userId, steamId }) => ({
        userId,
        library: await getLibrary(this.env.STEAM_API_KEY, steamId).catch(
          (error: unknown) => {
            // oxlint-disable-next-line new-cap -- nostics diagnostic codes are SCREAMING_CASE by design
            diagnostics.STEAM_REQUEST_FAILED({
              action: `reading a library`,
              detail: detailOf(error)
            });
            return null;
          }
        )
      }))
    );
    const read = readings.flatMap(({ userId, library }) =>
      library === null ? [] : [{ userId, library }]
    );
    const playerIds = read.map(({ userId }) => userId);
    const unreadable = readings
      .filter(({ library }) => library === null)
      .map(({ userId }) => userId);

    try {
      const shared =
        read.length < 2 ? [] : inCommon(read.map(({ library }) => library));
      const groups = playableByGenre(await getGames(shared));
      const discordIds = await discordIdsFor(groups);
      return resultsCard({ playerIds, unreadable, groups, discordIds });
    } catch (error) {
      // oxlint-disable-next-line new-cap -- nostics diagnostic codes are SCREAMING_CASE by design
      diagnostics.STEAM_REQUEST_FAILED({
        action: `looking games up in the store`,
        detail: detailOf(error)
      });
      return failedCard(playerIds);
    }
  }

  async #erase(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}
