import { env, exports } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from "vite-plus/test";
import { MAX_PLAYERS, type CheckIn } from "../checkIn.js";
import type { Env } from "../env.js";

/**
 * A whole game night, on the real runtime.
 *
 * Requests go through the Worker's own `fetch`, signed as Discord signs them, into a real Durable Object. Only Discord's and Steam's HTTP APIs are stand-ins.
 */

const testEnv = env as unknown as Env;
const worker = (exports as unknown as { default: Fetcher }).default;

const ORIGIN = `https://friendslop.test`;
const GUILD = `300000000000000001`;
const OTHER_GUILD = `300000000000000002`;
const HOST = `200000000000000001`;
const GUEST = `200000000000000002`;
const STRANGER = `200000000000000009`;
const MESSAGE = `500000000000000001`;

const COOP = 10;
const SOLO = 20;
const ADULT = 30;
const HOST_ONLY = 40;

const store: Record<number, object> = {
  [COOP]: {
    name: `Haunted Co-op`,
    tagids: [1667],
    categories: { supported_player_categoryids: [1, 38] }
  },
  [SOLO]: {
    name: `Solo Story`,
    tagids: [21],
    categories: { supported_player_categoryids: [2] }
  },
  [ADULT]: {
    name: `Adults Only Online`,
    tagids: [19],
    content_descriptorids: [3],
    categories: { supported_player_categoryids: [1, 38] }
  },
  [HOST_ONLY]: {
    name: `Only The Host Owns This`,
    tagids: [19],
    categories: { supported_player_categoryids: [1, 38] }
  }
};

interface Person {
  /** Null when no Steam account is connected. */
  steamId: string | null;
  /** Null when the library is private. */
  library: number[] | null;
}

/** The people in the test. An OAuth code and an access token are just their Discord id. */
let people: Record<string, Person>;
let sent: {
  method: string;
  path: string;
  auth: string | null;
  body: string;
}[];
let canPost: boolean;
/** What Discord answers when asked for its list of games. */
let discordGames: () => Response;

const steamOf = (userId: string): string => `7656119${userId.slice(-10)}`;

const fakeNetwork = async (
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const path = url.pathname.replace(`/api/v10`, ``);
  const body = await request.text();
  const auth = request.headers.get(`Authorization`);
  sent.push({ method: request.method, path, auth, body });

  if (path === `/api/oauth2/token`) {
    return Response.json({
      access_token: new URLSearchParams(body).get(`code`),
      token_type: `Bearer`,
      expires_in: 604_800,
      refresh_token: `refresh`,
      scope: `identify connections`
    });
  }
  const bearer = auth?.replace(`Bearer `, ``) ?? ``;
  if (path === `/users/@me`) return Response.json({ id: bearer });
  if (path === `/users/@me/connections`) {
    const steamId = people[bearer]?.steamId ?? null;
    return Response.json([
      { type: `github`, id: `1`, name: `octocat`, verified: true },
      ...(steamId === null
        ? []
        : [{ type: `steam`, id: steamId, name: `Gaben`, verified: true }])
    ]);
  }
  if (path === `/IPlayerService/GetOwnedGames/v1/`) {
    const owner = Object.values(people).find(
      ({ steamId }) => steamId === url.searchParams.get(`steamid`)
    );
    const library = owner?.library ?? null;
    return Response.json({
      response:
        library === null
          ? {}
          : {
              game_count: library.length,
              games: library.map((appid) => ({ appid }))
            }
    });
  }
  if (path === `/IStoreBrowseService/GetItems/v1/`) {
    const { ids } = JSON.parse(url.searchParams.get(`input_json`) ?? `{}`) as {
      ids: { appid: number }[];
    };
    return Response.json({
      response: {
        store_items: ids.map(({ appid }) => ({
          id: appid,
          success: 1,
          visible: true,
          type: 0,
          ...store[appid]
        }))
      }
    });
  }
  if (path === `/applications/detectable`) return discordGames();
  if (path.startsWith(`/channels/`) && !canPost) {
    return Response.json({ message: `Missing Access` }, { status: 403 });
  }
  if (path.startsWith(`/channels/`) || path.startsWith(`/webhooks/`)) {
    return Response.json({ id: MESSAGE });
  }
  throw new Error(`Unexpected request to ${request.url}`);
};

/** The private half of DISCORD_PUBLIC_KEY in vite.config.ts: test vector 1 of RFC 8032, wrapped as PKCS#8. */
const SEED = `302e020100300506032b6570042204209d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60`;

const sign = async (text: string): Promise<string> => {
  const key = await crypto.subtle.importKey(
    `pkcs8`,
    Uint8Array.from(SEED.match(/../gu) ?? [], (b) => parseInt(b, 16)),
    { name: `Ed25519` },
    false,
    [`sign`]
  );
  const signature = await crypto.subtle.sign(
    { name: `Ed25519` },
    key,
    new TextEncoder().encode(text)
  );
  return Array.from(new Uint8Array(signature), (b) =>
    b.toString(16).padStart(2, `0`)
  ).join(``);
};

const interact = async (payload: object): Promise<Response> => {
  const body = JSON.stringify(payload);
  return worker.fetch(`${ORIGIN}/interactions`, {
    method: `POST`,
    headers: {
      "X-Signature-Timestamp": `1`,
      "X-Signature-Ed25519": await sign(`1${body}`)
    },
    body
  });
};

interface Reply {
  data: {
    content: string;
    flags: number;
    components: { components: { url: string }[] }[];
  };
}

const command = async (
  channel: string,
  user: string,
  name: string,
  permissions = `0`,
  guild = GUILD
): Promise<Reply> => {
  const response = await interact({
    type: 2,
    guild_id: guild,
    channel_id: channel,
    member: { user: { id: user }, permissions },
    data: { name: `gamenight`, options: [{ name }] }
  });
  return response.json();
};

const press = async (
  channel: string,
  user: string,
  button: `join` | `leave`,
  message = MESSAGE,
  guild = GUILD
): Promise<Reply> => {
  const response = await interact({
    type: 3,
    guild_id: guild,
    channel_id: channel,
    token: `interaction-token-${user}`,
    member: { user: { id: user } },
    message: { id: message },
    data: { custom_id: `checkin:${button}` }
  });
  return response.json();
};

/** Follow the Connect Steam link, approving as `as`. Returns the page's text. */
const approve = async (reply: Reply, as: string): Promise<string> => {
  const link = new URL(reply.data.components[0].components[0].url);
  const callback = new URL(link.searchParams.get(`redirect_uri`) ?? ``);
  callback.searchParams.set(`state`, link.searchParams.get(`state`) ?? ``);
  callback.searchParams.set(`code`, as);
  return (await worker.fetch(callback)).text();
};

const joinAs = async (channel: string, user: string): Promise<string> =>
  approve(await press(channel, user, `join`), user);

const objectFor = (
  channel: string,
  guild = GUILD
): DurableObjectStub<CheckIn> =>
  testEnv.CHECK_IN.get(testEnv.CHECK_IN.idFromName(`${guild}:${channel}`));

const stored = async (
  channel: string,
  guild = GUILD
): Promise<[string, unknown][]> =>
  runInDurableObject(objectFor(channel, guild), (_, ctx) => [
    ...ctx.storage.kv.list()
  ]);

const posts = (): string[] =>
  sent
    .filter((r) => r.method === `POST` && r.path.endsWith(`/messages`))
    .map((r) => r.body);

const privateEdits = (): string[] =>
  sent.filter((r) => r.path.startsWith(`/webhooks/`)).map((r) => r.body);

/** Each test gets its own channel, and so its own object. */
let channel: string;
let channels = 0;

describe(`friendslop`, () => {
  beforeEach(() => {
    channels += 1;
    channel = `4000000000000000${String(channels).padStart(2, `0`)}`;
    sent = [];
    canPost = true;
    discordGames = () => Response.json([]);
    people = {
      [HOST]: {
        steamId: steamOf(HOST),
        library: [COOP, SOLO, ADULT, HOST_ONLY]
      },
      [GUEST]: { steamId: steamOf(GUEST), library: [ADULT, SOLO, COOP] }
    };
    vi.stubGlobal(`fetch`, fakeNetwork);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe(`the interactions endpoint`, () => {
    it(`answers Discord's ping`, async () => {
      await expect((await interact({ type: 1 })).json()).resolves.toEqual({
        type: 1
      });
    });

    it.each([
      [`a wrong signature`, { "X-Signature-Ed25519": `00`.repeat(64) }],
      [`a malformed signature`, { "X-Signature-Ed25519": `nonsense` }],
      [`no signature`, {}]
    ])(`refuses %s`, async (_name, headers) => {
      // WHY: anyone can reach this URL. Without the check, a stranger could join or end a check-in as any user.
      const response = await worker.fetch(`${ORIGIN}/interactions`, {
        method: `POST`,
        headers: { "X-Signature-Timestamp": `1`, ...headers },
        body: `{"type":1}`
      });
      expect(response.status).toBe(401);
    });
  });

  describe(`a game night`, () => {
    it(`lists what everyone can play, and then forgets everyone`, async () => {
      await command(channel, HOST, `start`);
      await expect(joinAs(channel, HOST)).resolves.toContain(`You're in!`);
      await expect(joinAs(channel, GUEST)).resolves.toContain(`You're in!`);

      await expect(runDurableObjectAlarm(objectFor(channel))).resolves.toBe(
        true
      );

      const results = posts().at(-1) ?? ``;
      expect(results).toContain(`Haunted Co-op`);
      // Single-player, adult, and not owned by everyone.
      expect(results).not.toContain(`Solo Story`);
      expect(results).not.toContain(`Adults Only`);
      expect(results).not.toContain(`Only The Host`);
      // WHY: this is the bot's central promise.
      await expect(stored(channel)).resolves.toEqual([]);
    });

    it(`links each game to its profile in Discord, by Steam id`, async () => {
      // WHY: a wrong match would send people to a different game. Stores number their games separately, so the same number in another store means nothing.
      discordGames = () =>
        Response.json([
          { id: `600000000000000001`, name: `No stores listed` },
          {
            id: `600000000000000002`,
            third_party_skus: [{ distributor: `xbox`, id: String(COOP) }]
          },
          {
            id: `600000000000000003`,
            third_party_skus: [
              { distributor: `epic`, id: null },
              { distributor: `steam`, id: String(COOP) }
            ]
          }
        ]);
      await command(channel, HOST, `start`);
      await joinAs(channel, HOST);
      await joinAs(channel, GUEST);
      await runDurableObjectAlarm(objectFor(channel));
      const results = posts().at(-1) ?? ``;
      expect(results).toContain(`<@$600000000000000003>`);
      expect(results).not.toContain(`600000000000000002`);
    });

    it.each([
      [`is down`, () => new Response(null, { status: 503 })],
      [`has changed`, () => Response.json({ games: [] })]
    ])(
      `still lists the games when Discord's list %s`,
      async (_name, answer) => {
        // WHY: the check-in is already erased by then, so an error here would cost the group their list.
        discordGames = answer;
        await command(channel, HOST, `start`);
        await joinAs(channel, HOST);
        await joinAs(channel, GUEST);
        await runDurableObjectAlarm(objectFor(channel));
        expect(posts().at(-1)).toContain(`Haunted Co-op`);
      }
    );

    it(`never shows a Steam id, or sends one to Discord`, async () => {
      await command(channel, HOST, `start`);
      await joinAs(channel, HOST);
      await joinAs(channel, GUEST);
      await runDurableObjectAlarm(objectFor(channel));
      const toDiscord = sent.filter((r) => !r.path.startsWith(`/I`));
      expect(JSON.stringify(toDiscord)).not.toContain(`7656119`);
    });

    it(`stores a Steam id, and no token or game list`, async () => {
      await command(channel, HOST, `start`);
      await joinAs(channel, HOST);
      const entries = await stored(channel);
      expect(entries.map(([key]) => key)).toEqual([`player:${HOST}`, `state`]);
      expect(entries[0][1]).toBe(steamOf(HOST));
    });

    it(`keeps two people who connect at the same moment apart`, async () => {
      // WHY: Discordkit's shared client can send one person's request with the other's token when they overlap.
      await command(channel, HOST, `start`);
      const links = await Promise.all([
        press(channel, HOST, `join`),
        press(channel, GUEST, `join`)
      ]);
      await Promise.all([approve(links[0], HOST), approve(links[1], GUEST)]);
      const entries = Object.fromEntries(await stored(channel));
      expect(entries[`player:${HOST}`]).toBe(steamOf(HOST));
      expect(entries[`player:${GUEST}`]).toBe(steamOf(GUEST));
      for (const request of sent.filter((r) =>
        r.path.startsWith(`/channels/`)
      )) {
        expect(request.auth).toBe(`Bot test-bot-token`);
      }
    });

    it(`does not open a second check-in over the first`, async () => {
      await command(channel, HOST, `start`);
      const again = await command(channel, GUEST, `start`);
      expect(again.data.content).toContain(`already a check-in`);
      expect(posts()).toHaveLength(1);
    });

    it(`says so at once when it may not post, and leaves nothing behind`, async () => {
      // WHY: found out at the end instead, everyone would have connected for nothing.
      canPost = false;
      const reply = await command(channel, HOST, `start`);
      expect(reply.data.content).toContain(`Send Messages`);
      await expect(stored(channel)).resolves.toEqual([]);
    });
  });

  describe(`two servers at once`, () => {
    it(`keeps their players, libraries and endings apart`, async () => {
      // WHY: a member's data must never reach a server they did not join in. The same channel id is used for both, so only the server tells them apart.
      people[STRANGER] = { steamId: steamOf(STRANGER), library: [COOP, SOLO] };
      const joinIn = async (user: string, guild: string): Promise<string> =>
        approve(await press(channel, user, `join`, MESSAGE, guild), user);

      await command(channel, HOST, `start`);
      const second = await command(channel, HOST, `start`, `0`, OTHER_GUILD);
      expect(second.data.content).toContain(`Check-in posted`);

      await joinIn(HOST, GUILD);
      await joinIn(GUEST, GUILD);
      await joinIn(HOST, OTHER_GUILD);
      await joinIn(STRANGER, OTHER_GUILD);

      const here = JSON.stringify(await stored(channel));
      const there = JSON.stringify(await stored(channel, OTHER_GUILD));
      expect(here).toContain(GUEST);
      expect(here).not.toContain(STRANGER);
      expect(there).toContain(STRANGER);
      expect(there).not.toContain(GUEST);

      // Ending one posts only its own players, and leaves the other as it was.
      await runDurableObjectAlarm(objectFor(channel));
      const results = posts().at(-1) ?? ``;
      expect(results).toContain(GUEST);
      expect(results).not.toContain(STRANGER);
      await expect(stored(channel)).resolves.toEqual([]);
      expect(JSON.stringify(await stored(channel, OTHER_GUILD))).toBe(there);
    });

    it(`does not let dropping out in one server undo the other`, async () => {
      await command(channel, HOST, `start`);
      await command(channel, HOST, `start`, `0`, OTHER_GUILD);
      await joinAs(channel, HOST);
      const reply = await press(channel, HOST, `leave`, MESSAGE, OTHER_GUILD);
      expect(reply.data.content).toContain(`weren't in`);
      expect(JSON.stringify(await stored(channel))).toContain(`player:${HOST}`);
    });
  });

  describe(`joining`, () => {
    it(`replies in private`, async () => {
      await command(channel, HOST, `start`);
      const reply = await press(channel, GUEST, `join`);
      expect(reply.data.flags).toBe(64);
    });

    it(`explains how to connect Steam, privately, when it is missing`, async () => {
      people[GUEST] = { steamId: null, library: null };
      await command(channel, HOST, `start`);
      await joinAs(channel, GUEST);
      expect(privateEdits().at(-1)).toContain(`User Settings → Connections`);
      expect(JSON.stringify(await stored(channel))).not.toContain(GUEST);
    });

    it(`explains how to open a private library, privately`, async () => {
      people[GUEST] = { steamId: steamOf(GUEST), library: null };
      await command(channel, HOST, `start`);
      await joinAs(channel, GUEST);
      expect(privateEdits().at(-1)).toContain(`Game details`);
      expect(JSON.stringify(await stored(channel))).not.toContain(GUEST);
    });

    it(`refuses a link that someone else approved`, async () => {
      // WHY: otherwise, sending your link to a person in another server would add their library to this one.
      people[STRANGER] = { steamId: steamOf(STRANGER), library: [COOP] };
      await command(channel, HOST, `start`);
      const reply = await press(channel, GUEST, `join`);
      await expect(approve(reply, STRANGER)).resolves.toContain(
        `different account`
      );
      expect(JSON.stringify(await stored(channel))).not.toContain(`player:`);
    });

    it(`lets a link be used once`, async () => {
      await command(channel, HOST, `start`);
      const reply = await press(channel, GUEST, `join`);
      await approve(reply, GUEST);
      await expect(approve(reply, GUEST)).resolves.toContain(`expired`);
    });

    it(`refuses a made-up link`, async () => {
      const pages = await Promise.all(
        [``, `nonsense`, `${`0`.repeat(64)}.${crypto.randomUUID()}`].map(
          async (state) => {
            const response = await worker.fetch(
              `${ORIGIN}/connect/callback?code=x&state=${state}`
            );
            return response.text();
          }
        )
      );
      for (const page of pages) expect(page).toContain(`expired`);
    });

    it(`does not count someone who comes back after it closed`, async () => {
      await command(channel, HOST, `start`);
      const reply = await press(channel, GUEST, `join`);
      await runDurableObjectAlarm(objectFor(channel));
      await expect(approve(reply, GUEST)).resolves.toContain(`expired`);
      await expect(stored(channel)).resolves.toEqual([]);
    });

    it(`ignores the buttons of an older check-in`, async () => {
      await command(channel, HOST, `start`);
      const reply = await press(channel, GUEST, `join`, `500000000000000999`);
      expect(reply.data.content).toContain(`over`);
    });

    it(`stops at the number of libraries one run can compare`, async () => {
      // WHY: past 50 requests in one run the free plan cuts the bot off, and nobody gets a list.
      await command(channel, HOST, `start`);
      await runInDurableObject(objectFor(channel), (_, ctx) => {
        for (let i = 0; i < MAX_PLAYERS; i++) {
          ctx.storage.kv.put(`player:${String(i)}`, `x`);
        }
      });
      const reply = await press(channel, GUEST, `join`);
      expect(reply.data.content).toContain(`full`);
    });
  });

  describe(`dropping out`, () => {
    it(`deletes the Steam id at once`, async () => {
      await command(channel, HOST, `start`);
      await joinAs(channel, GUEST);
      const reply = await press(channel, GUEST, `leave`);
      expect(reply.data.content).toContain(`deleted`);
      expect(JSON.stringify(await stored(channel))).not.toContain(GUEST);
    });
  });

  describe(`ending early`, () => {
    it(`is for the host`, async () => {
      await command(channel, HOST, `start`);
      const refused = await command(channel, STRANGER, `end`);
      expect(refused.data.content).toContain(`Only the person who started`);
      const accepted = await command(channel, HOST, `end`);
      expect(accepted.data.content).toContain(`Closing`);
    });

    it(`is also for someone who can manage events`, async () => {
      await command(channel, HOST, `start`);
      const reply = await command(channel, STRANGER, `end`, String(1n << 33n));
      expect(reply.data.content).toContain(`Closing`);
    });
  });
});
