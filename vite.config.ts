import { cloudflare } from "@cloudflare/vite-plugin";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
// Shared lint + format rules, so this repo reads the same as the rest of the organization's TypeScript.
import { fmt, lint } from "@saeris/configs";
// From vite-plus rather than `vitest/config`: `run.tasks` is a vite-plus extension.
import { defineConfig } from "vite-plus";

/** Set by `vp run dev:tunnel`: Discord has to reach the dev server to deliver a command. */
const tunnel = process.argv.includes(`tunnel`);

// Cloudflare's dev server has an "explorer" API that reads the Worker's storage and logs, and answers on any host name. Through a tunnel, that would show a check-in's Steam IDs to anyone with the address.
process.env.X_LOCAL_EXPLORER ??= `false`;

// Hoisted out of the config object, as in inbou: inlined, the plugin types push TypeScript past its instantiation depth limit.
const plugins =
  process.env.VITEST === undefined
    ? [
        ...cloudflare({
          // Pinned, so that renaming the Worker does not move the build output that scripts/deploy.mjs reads.
          viteEnvironment: { name: `worker` },
          tunnel,
          // The debugger can run code in the Worker, so it stays off while the address is public.
          ...(tunnel ? { inspectorPort: false as const } : {})
        })
      ]
    : [];

/** The tests that drive the real Worker and its Durable Object. */
const WORKERD_TESTS = [`src/__tests__/worker.spec.ts`];

const workersProject = {
  extends: false,
  test: {
    name: `workers`,
    include: WORKERD_TESTS,
    // The first call pays workerd's cold start plus the whole module graph, which can pass Vitest's 5s default.
    testTimeout: 20_000
  },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: `./wrangler.jsonc` },
      miniflare: {
        bindings: {
          DISCORD_APPLICATION_ID: `100000000000000001`,
          DISCORD_BOT_TOKEN: `test-bot-token`,
          DISCORD_CLIENT_SECRET: `test-client-secret`,
          // The public half of the key pair in worker.spec.ts.
          DISCORD_PUBLIC_KEY: `d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a`,
          STEAM_API_KEY: `test-steam-key`
        }
      }
    })
  ]
};

export default defineConfig({
  test: {
    sharedViteServer: false,
    // Two projects, as in inbou. The rules are pure and run in plain Node. Only the Durable Object needs workerd, which is slow to boot.
    projects: [
      {
        extends: false,
        test: {
          name: `unit`,
          include: [`src/**/__tests__/*.spec.ts`],
          exclude: [`**/node_modules/**`, ...WORKERD_TESTS]
        }
      },
      workersProject
    ]
  },
  run: {
    tasks: {
      // Wrapped in `varlock run`, so that a missing or malformed secret stops the server with a clear message.
      dev: { command: `varlock run -- vp dev`, cache: false },
      // The same, with a public address that Discord can reach. See the README.
      "dev:tunnel": {
        command: `varlock run -- vp dev --mode tunnel`,
        cache: false
      },
      build: { command: `vp build`, cache: true },
      // Vitest proves the code runs on workerd. This proves it bundles for a deploy, and uploads nothing. It builds first, as a deploy does: Wrangler reads `dist/`, so otherwise it would check an old build.
      "check:bundle": {
        command: `vp build && wrangler deploy --dry-run --outdir .wrangler/dry-run`,
        cache: false
      },
      // Commands belong to the app, not to a server, so this covers every server that has the bot. Uses the app in `.env`, which is the development one.
      "commands:register": {
        command: `varlock run -- node scripts/register-commands.mjs`,
        cache: false
      },
      // Build, deploy, register commands. Run by `bumpy publish` when a version PR merges.
      //
      // Not wrapped in `varlock run`, unlike the others. The release job holds only the two values it needs, and a local `.env` names the development app, which a deploy must not use.
      deploy: {
        command: `node scripts/deploy.mjs`,
        cache: false
      }
    }
  },
  lint,
  fmt,
  plugins
});
