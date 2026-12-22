#!/usr/bin/env node
/* oxlint-disable no-console */
/**
 * Register the bot's slash commands with Discord. Re-running it replaces the whole set.
 *
 * Commands belong to the app, so one registration covers every server that has the bot, and every one that adds it later. Nothing here, or anywhere else in the bot, names a server.
 */
import {
  bulkOverwriteGlobalApplicationCommands,
  discord
} from "@discordkit/client";

const token = process.env.DISCORD_BOT_TOKEN;
const application = process.env.DISCORD_APPLICATION_ID;

if (!token || !application) {
  throw new Error(
    `DISCORD_BOT_TOKEN and DISCORD_APPLICATION_ID must both be set. Add them to .env and run through \`varlock run --\`.`
  );
}

discord.setToken(`Bot ${token}`);

const SUB_COMMAND = 1;
const INTEGER = 4;
/** Servers only: a check-in in a direct message has nobody to invite. */
const GUILD = 0;

const commands = [
  {
    name: `gamenight`,
    description: `Find the Steam games everyone here can play together.`,
    contexts: [GUILD],
    integrationTypes: [GUILD],
    options: [
      {
        type: SUB_COMMAND,
        name: `start`,
        description: `Open a check-in. When it closes, I list the games everyone who joined owns.`,
        options: [
          {
            type: INTEGER,
            name: `minutes`,
            description: `How long people have to join. 15 if you leave it out.`,
            minValue: 1,
            maxValue: 1440
          }
        ]
      },
      {
        type: SUB_COMMAND,
        name: `end`,
        description: `Close this channel's check-in now and list the games.`
      }
    ]
  }
];

const registered = await bulkOverwriteGlobalApplicationCommands({
  application,
  body: commands
});
console.log(
  `Registered ${registered.length} command(s) for every server that has the bot.`
);
