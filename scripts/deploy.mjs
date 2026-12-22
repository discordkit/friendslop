#!/usr/bin/env node
/* oxlint-disable no-console */
/**
 * Build, deploy the Worker, then register commands. If registering fails, the Worker goes back to the version it was serving, because code and commands only work as a pair.
 *
 * Needs DISCORD_BOT_TOKEN and DISCORD_APPLICATION_ID for the PRODUCTION app, to register commands. The Worker reads its own copies, set once with `wrangler secret put`.
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const bin = (pkg, entry) =>
  join(dirname(require.resolve(`${pkg}/package.json`)), entry);

const WRANGLER = bin(`wrangler`, `bin/wrangler.js`);
const WORKER = `friendslop`;

const run = (label, script, args) => {
  console.log(`\n▸ ${label}`);
  execFileSync(process.execPath, [script, ...args], { stdio: `inherit` });
};

/** The version being served now, or null before the first deploy. */
const currentVersion = () => {
  try {
    const out = execFileSync(
      process.execPath,
      [WRANGLER, `deployments`, `status`, `--name`, WORKER, `--json`],
      { encoding: `utf8` }
    );
    return JSON.parse(out)?.versions?.[0]?.version_id ?? null;
  } catch {
    console.log(`  (no version of ${WORKER} found to roll back to)`);
    return null;
  }
};

for (const name of [`DISCORD_BOT_TOKEN`, `DISCORD_APPLICATION_ID`]) {
  if (!process.env[name]) throw new Error(`${name} must be set to deploy.`);
}

/** What the running Worker reads. A deploy ships code, not secrets, so without these it goes live and then fails every request. */
const WORKER_SECRETS = [
  `DISCORD_APPLICATION_ID`,
  `DISCORD_PUBLIC_KEY`,
  `DISCORD_BOT_TOKEN`,
  `DISCORD_CLIENT_SECRET`,
  `STEAM_API_KEY`
];
const listed = execFileSync(
  process.execPath,
  [WRANGLER, `secret`, `list`, `--name`, WORKER, `--format`, `json`],
  { encoding: `utf8` }
);
const missing = WORKER_SECRETS.filter((name) => !listed.includes(`"${name}"`));
if (missing.length > 0) {
  throw new Error(
    `The Worker is missing ${missing.join(`, `)}. Set each one with \`wrangler secret put <name> --name ${WORKER}\`.`
  );
}

const previous = currentVersion();

run(`Build`, bin(`vite-plus`, `bin/vp`), [`build`]);
run(`Deploy`, WRANGLER, [`deploy`, `--config`, `dist/worker/wrangler.json`]);

try {
  // Last, so that Discord never offers a command the running code cannot answer.
  run(`Register commands`, `scripts/register-commands.mjs`, []);
} catch (error) {
  if (previous !== null) {
    run(`Roll back`, WRANGLER, [
      `rollback`,
      previous,
      `--name`,
      WORKER,
      `--message`,
      `Automatic rollback: registering commands failed.`
    ]);
  }
  throw error;
}

console.log(`\n✓ Deployed.`);
