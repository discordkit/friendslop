# Privacy policy

_Last updated: 21 December 2026_

friendslop is a Discord bot that lists the multiplayer Steam games a group has in common. It keeps as little as it can, for as short a time as it can.

## What it reads, and when

The bot reads nothing about you until you press **I'm in** on a check-in and approve the request on Discord's page. Then it reads:

- **Your Discord user ID,** to check that you are the person who pressed the button.
- **Your list of connected accounts.** Discord sends the whole list. The bot takes the Steam account from it and drops the rest.
- **The list of games that Steam account owns.** The bot reads it once when you join, to tell you if it is private, and once when the check-in closes, to compare it.

It does not read your messages, your email address, your friends or how long you have played anything.

## What it stores

While a check-in is open, the bot stores:

- the server's channel, the ID of the person who started it, and the time it closes
- for each player, a Discord user ID and a Steam ID
- for each person who has pressed **I'm in** but not finished connecting, their Discord user ID and a temporary Discord token that lets the bot update its private reply to them

**All of it is deleted when the check-in closes,** before the game list is posted. A check-in lasts one day at most. Your Steam ID is deleted sooner if you press **Drop out**.

The bot never stores your game library or your Discord access token.

The messages it posts stay in the channel until someone deletes them, like any other message.

## Who sees what

- **People in the channel** see that you joined, and the list of games that _everyone_ who joined owns. If only two people join, each can tell that the other owns those games.
- **Nobody** is shown your Steam ID, your Steam name or the rest of your library. If your library cannot be read when the check-in closes, the bot says so in the channel, so that the group knows the list does not count it.
- **Other servers** see nothing. Each check-in is stored separately, and the bot keeps no list of users.

Nothing is sold, used for advertising, or used to train AI models.

## Where it is kept

The bot runs on Cloudflare, which stores a check-in in one of its data centers, normally in or near the country where the check-in was started. Cloudflare also keeps technical logs of requests for three days. The bot does not write user IDs, Steam IDs or game lists to them. Discord and Steam handle the requests the bot makes to them under their own policies.

## Your choices

- Press **Drop out** to delete your Steam ID from an open check-in.
- Remove the bot's access in Discord, under **User Settings → Authorized Apps**.
- Do nothing. Not joining means nothing is read.

## Contact

Open an issue at [github.com/discordkit/friendslop](https://github.com/discordkit/friendslop/issues). Issues are public, so please do not post personal details in one.
