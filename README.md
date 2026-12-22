<div align="center">

# 🎮 friendslop

[![CI status][ci_badge]][ci] [![License][license_badge]][license]

A Discord bot that finds the multiplayer Steam games everyone at game night already owns. Built on [discordkit][discordkit] and deployed to Cloudflare Workers.

</div>

---

## 🎯 What it does

1. Someone runs `/gamenight start`. The bot posts a check-in with a countdown.
2. People press **I'm in** and connect their Steam account. That is one approval on Discord's own page the first time, and usually none after that.
3. When the timer ends, the bot compares libraries and lists the online multiplayer games that everyone owns, by genre: horror, walking sims, party, survival and so on.
4. The bot deletes everything it knew about the check-in.

| Command                      | What it does                                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------------------------- |
| `/gamenight start [minutes]` | Opens a check-in in this channel. 15 minutes unless you say otherwise, up to a day.                 |
| `/gamenight end`             | Closes it now and lists the games. For the person who started it, or anyone with **Manage Events**. |

If someone has no Steam account on their Discord profile, or their library is private, the bot sends them the steps to fix it. Only they can see that message.

### What it leaves out

- **Adults-only games.** That means games that are mainly about sexual content: anything Steam flags as "Adult Only Sexual Content", or that players mostly tag as Hentai. Mature games such as Baldur's Gate 3 and Dead by Daylight stay. The rule is `isAdult` in [`src/games.ts`](src/games.ts).
- **Games with no store page.** Without one, the bot cannot tell whether it is adults-only.
- **Couch-only and LAN-only games.**
- **Free games that someone has never played.** Steam does not count them as owned.
- **Games borrowed through Steam Families.** Steam does not report them.

## 🔒 Privacy

The bot has no database. One [Durable Object][do] per channel holds one check-in and erases itself when the check-in ends.

| What                                | How long                                                                      |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| Discord ID and Steam ID of a player | Until the check-in closes, or they press **Drop out**                         |
| A pending connect link              | Until it is used, or the check-in closes. It stops working after ten minutes. |
| Discord access token                | Never stored. Used for two reads, then dropped.                               |
| Game libraries                      | Never stored. Read in memory, compared, dropped.                              |

The bot works in any number of servers, and nothing is shared between them. Each check-in is a separate object, named after its server and channel. No server is named in the configuration, and no list of servers or users exists anywhere. The full statement is in [docs/PRIVACY.md](docs/PRIVACY.md).

### Why there is a connect step

A bot cannot see a member's connected accounts. Discord gives that list only to an app the member has approved, through OAuth with the `connections` scope. So the bot asks for `identify` and `connections`, and nothing else.

The link is tied to the person who pressed the button. If someone else approves it, the bot refuses. Without that check, sending your link to a stranger would put their library in your server's list.

## 🏗️ How it works

```
Discord ── POST /interactions ──────> Worker ──> CheckIn (Durable Object, one per channel)
Browser ── GET /connect/callback ───> Worker ──>   ├─ who is in
                                                   ├─ the timer, on an alarm
                                                   └─ calls to Discord and Steam
```

- **No Gateway connection.** This is the big difference from [inbou][inbou], which reads typed messages and so must hold a socket open. This bot has only commands and buttons, which Discord can send over HTTP. One always-on Gateway connection uses about 10,800 of the 13,000 GB-seconds a free Cloudflare account gets each day, so a second bot holding its own would not fit beside inbou.
- **The timer is a Durable Object alarm.** It survives eviction and costs nothing while it waits. Discord draws the countdown itself.
- **At most 25 players per check-in.** The free plan allows 50 outgoing requests per run. That covers 25 libraries, up to 15 store lookups of 200 games each, Discord's list of games, and two messages.
- **Game names link to Discord's game profiles.** Discord's list of games gives the Steam ID of each one, so the match is exact. Discord does not document that list. If it goes away, the bot shows plain names.

| File                                         | What is in it                                              |
| -------------------------------------------- | ---------------------------------------------------------- |
| [`src/games.ts`](src/games.ts)               | The rules: common games, multiplayer, adult filter, genres |
| [`src/checkIn.ts`](src/checkIn.ts)           | One check-in, and the only storage                         |
| [`src/interactions.ts`](src/interactions.ts) | Commands and buttons                                       |
| [`src/connect.ts`](src/connect.ts)           | OAuth: from a Discord approval to a Steam ID               |
| [`src/steam.ts`](src/steam.ts)               | Libraries and store lookups                                |
| [`src/gameLinks.ts`](src/gameLinks.ts)       | Discord's game profiles, matched by Steam ID               |
| [`src/render.ts`](src/render.ts)             | Everything the bot says                                    |

## 📦 Setup

```bash
vp install
```

Create an app in the [Discord developer portal][portal]. **Use separate apps for development and production,** because each app sends its commands to one address only. Then copy `.env.schema` to `.env` and fill it in. Varlock checks it whenever you start the bot.

| Variable                 | Where to get it                                                        |
| ------------------------ | ---------------------------------------------------------------------- |
| `DISCORD_APPLICATION_ID` | Your app → **General Information**                                     |
| `DISCORD_PUBLIC_KEY`     | Same page                                                              |
| `DISCORD_BOT_TOKEN`      | **Bot → Reset Token**                                                  |
| `DISCORD_CLIENT_SECRET`  | **OAuth2 → Reset Secret**                                              |
| `STEAM_API_KEY`          | [steamcommunity.com/dev/apikey](https://steamcommunity.com/dev/apikey) |

Invite the bot with this link. It asks for View Channels, Send Messages and Send Messages in Threads. It needs no privileged intents.

```
https://discord.com/oauth2/authorize?client_id=<application id>&scope=bot+applications.commands&permissions=274877910016
```

## 🔧 Running it

| What                | Command                    |
| ------------------- | -------------------------- |
| Local dev           | `vp run dev:tunnel`        |
| Format, lint, types | `vp check`                 |
| Tests               | `vp test`                  |
| Bundle check        | `vp run check:bundle`      |
| Register commands   | `vp run commands:register` |

Discord has to reach your machine to deliver a command, so `dev:tunnel` opens a temporary public address and prints it. Each time it starts, give the new address to your **development** app:

1. **OAuth2 → Redirects**: add `<address>/connect/callback`.
2. **General Information → Interactions Endpoint URL**: set `<address>/interactions`. Discord tests it when you save, so the server must be running.

While the tunnel is open, anyone with the address can read this repo's source from it. `.env` is not served, and the config turns off Cloudflare's local storage explorer and the debugger. Stop the server when you are done. `vp run dev` runs the same server without the tunnel.

## 🚀 Releasing

The same as inbou: each PR carries a [bumpy][bumpy] bump file (`vp exec bumpy add`), merging it opens a version PR, and merging that one deploys.

Once, before the first release:

1. Set the production app's values on the Worker. They are not part of a deploy, and the deploy stops if one is missing.

   ```bash
   vp exec wrangler secret put DISCORD_APPLICATION_ID --name friendslop
   vp exec wrangler secret put DISCORD_PUBLIC_KEY --name friendslop
   vp exec wrangler secret put DISCORD_BOT_TOKEN --name friendslop
   vp exec wrangler secret put DISCORD_CLIENT_SECRET --name friendslop
   vp exec wrangler secret put STEAM_API_KEY --name friendslop
   ```

2. Add the GitHub secrets the release job reads: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `DISCORD_BOT_TOKEN`, `DISCORD_APPLICATION_ID` and `BUMPY_GH_TOKEN`.

After the first release, give the production app its addresses, as for development: `https://friendslop.saeris.workers.dev/connect/callback` and `https://friendslop.saeris.workers.dev/interactions`. Link [docs/PRIVACY.md](docs/PRIVACY.md) and [docs/TERMS.md](docs/TERMS.md) under **General Information**. Steam's API terms require a posted privacy policy.

## 🩺 Log codes

### DISCORD_REQUEST_FAILED

Discord refused a message or an edit. A 403 means the bot needs **View Channel** and **Send Messages** there.

### CONNECT_FAILED

The connect step broke. Usually `DISCORD_CLIENT_SECRET` is wrong, or the callback address is not listed under **OAuth2 → Redirects**.

### STEAM_REQUEST_FAILED

Steam refused or did not answer. A 401 or 403 means `STEAM_API_KEY` is wrong. Otherwise wait: Steam goes down for maintenance most Tuesdays.

### GAME_LINKS_FAILED

The results went out with plain game names, because Discord's list of games could not be read. Once is usually Discord being busy. Every time means that Discord changed the list, so fix [`src/gameLinks.ts`](src/gameLinks.ts).

### UNKNOWN_INTERACTION

Discord offered a command this code does not have. Run `vp run commands:register`.

## 🥂 License

[MIT][license] © [Drake Costa][personal-website]

This project is not affiliated with Valve. Steam is a trademark of Valve Corporation.

[bumpy]: https://github.com/dmno-dev/bumpy
[discordkit]: https://github.com/discordkit/discordkit
[inbou]: https://github.com/discordkit/inbou
[do]: https://developers.cloudflare.com/durable-objects/
[portal]: https://discord.com/developers/applications
[ci_badge]: https://github.com/discordkit/friendslop/actions/workflows/ci.yml/badge.svg
[ci]: https://github.com/discordkit/friendslop/actions/workflows/ci.yml
[license_badge]: https://img.shields.io/badge/license-MIT-blue.svg
[license]: https://github.com/discordkit/friendslop/blob/main/LICENSE.md
[personal-website]: https://saeris.gg
