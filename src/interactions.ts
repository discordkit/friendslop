import {
  InteractionCallbackType,
  InteractionType,
  MessageFlag
} from "@discordkit/client";
import { toSnakeKeys } from "@discordkit/core/utils/toSnakeKeys";
import * as v from "valibot";
import { connectUrl } from "./connect.js";
import { diagnostics } from "./diagnostics.js";
import type { Env } from "./env.js";
import { BUTTON, connectReply, REPLY, type PrivateReply } from "./render.js";

/**
 * Commands and button presses.
 *
 * Discord sends each one as an HTTP request and shows whatever comes back. Every reply here is private to the person who acted. The bot's public messages are posted by the check-in itself.
 */

/** Only the fields read here, as Discord sends them. Additions are not errors. */
const interactionSchema = v.variant(`type`, [
  v.object({ type: v.literal(InteractionType.PING) }),
  v.object({
    type: v.literal(InteractionType.APPLICATION_COMMAND),
    guild_id: v.string(),
    channel_id: v.string(),
    member: v.object({
      user: v.object({ id: v.string() }),
      permissions: v.string()
    }),
    data: v.object({
      name: v.string(),
      options: v.optional(
        v.array(
          v.object({
            name: v.string(),
            options: v.optional(
              v.array(v.object({ name: v.string(), value: v.unknown() })),
              []
            )
          })
        ),
        []
      )
    })
  }),
  v.object({
    type: v.literal(InteractionType.MESSAGE_COMPONENT),
    guild_id: v.string(),
    channel_id: v.string(),
    token: v.string(),
    member: v.object({ user: v.object({ id: v.string() }) }),
    message: v.object({ id: v.string() }),
    data: v.object({ custom_id: v.string() })
  })
]);

export const DEFAULT_MINUTES = 15;

/** Discord's Manage Events permission. */
const MANAGE_EVENTS = 1n << 33n;
const ADMINISTRATOR = 1n << 3n;

const canManage = (permissions: string): boolean =>
  (BigInt(permissions) & (MANAGE_EVENTS | ADMINISTRATOR)) !== 0n;

const privately = ({ content, components }: PrivateReply): Response =>
  Response.json(
    toSnakeKeys({
      type: InteractionCallbackType.CHANNEL_MESSAGE_WITH_SOURCE,
      data: { content, components, flags: MessageFlag.EPHEMERAL }
    })
  );

const unknown = (name: string): Response => {
  // oxlint-disable-next-line new-cap -- nostics diagnostic codes are SCREAMING_CASE by design
  diagnostics.UNKNOWN_INTERACTION({ name });
  return privately(REPLY.unknown);
};

/** Answer one interaction. The caller has already checked that Discord sent it. */
export const handleInteraction = async (
  env: Env,
  origin: string,
  payload: unknown
): Promise<Response> => {
  const parsed = v.safeParse(interactionSchema, payload);
  if (!parsed.success) return unknown(`unreadable`);
  const interaction = parsed.output;
  if (interaction.type === InteractionType.PING) {
    return Response.json({ type: InteractionCallbackType.PONG });
  }

  // The server is part of the name, so no two servers can ever share an object.
  const id = env.CHECK_IN.idFromName(
    `${interaction.guild_id}:${interaction.channel_id}`
  );
  const checkIn = env.CHECK_IN.get(id);
  const userId = interaction.member.user.id;

  if (interaction.type === InteractionType.MESSAGE_COMPONENT) {
    const messageId = interaction.message.id;
    switch (interaction.data.custom_id) {
      case BUTTON.join: {
        const result = await checkIn.join(messageId, userId, interaction.token);
        return privately(
          typeof result === `string`
            ? REPLY[result]
            : connectReply(
                // The object's id leads the way back to it, and the nonce proves that this link was handed out.
                connectUrl(env, origin, `${id.toString()}.${result.nonce}`)
              )
        );
      }
      case BUTTON.leave: {
        return privately(REPLY[await checkIn.leave(messageId, userId)]);
      }
      default: {
        return unknown(interaction.data.custom_id);
      }
    }
  }

  const subcommand = interaction.data.options.at(0);
  switch (`${interaction.data.name} ${subcommand?.name ?? ``}`) {
    case `gamenight start`: {
      // Discord enforces the 1 to 1440 range declared in register-commands.mjs.
      const minutes = subcommand?.options.find((o) => o.name === `minutes`);
      const result = await checkIn.start(
        interaction.channel_id,
        userId,
        typeof minutes?.value === `number` ? minutes.value : DEFAULT_MINUTES
      );
      return privately(REPLY[result]);
    }
    case `gamenight end`: {
      return privately(
        REPLY[
          await checkIn.end(userId, canManage(interaction.member.permissions))
        ]
      );
    }
    default: {
      return unknown(interaction.data.name);
    }
  }
};
