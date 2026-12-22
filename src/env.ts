import type { CheckIn } from "./checkIn.js";

/** The bindings and secrets the Worker reads. The secrets are declared in `.env.schema`. */
export interface Env {
  CHECK_IN: DurableObjectNamespace<CheckIn>;
  DISCORD_APPLICATION_ID: string;
  DISCORD_PUBLIC_KEY: string;
  DISCORD_BOT_TOKEN: string;
  DISCORD_CLIENT_SECRET: string;
  STEAM_API_KEY: string;
}
