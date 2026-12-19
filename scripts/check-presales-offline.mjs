import { spawnSync } from "node:child_process";
import { devNull } from "node:os";
import { fileURLToPath } from "node:url";
const cwd = fileURLToPath(new URL("..", import.meta.url));
const run = spawnSync(
  process.execPath,
  ["--import", "tsx", "tests/fixtures/shanghai-presales/replay.mjs"],
  {
    cwd,
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
    timeout: 60000,
    env: {
      PATH: process.env.PATH,
      APP_ENV: "test",
      NODE_ENV: "test",
      DOTENV_CONFIG_PATH: devNull,
      PAYLOAD_SECRET: "fictional-offline-only-presales-test-value",
      DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused_offline",
      SUPPORT_AI_KEY: "offline-adapter-only",
      SUPPORT_AI_ENDPOINT: "https://presales.invalid",
      SUPPORT_AI_DAILY_TOKENS: "1000000",
    },
  },
);
if (run.error) throw run.error;
if (run.stderr) process.stderr.write(run.stderr);
if (run.status !== 0) process.exit(run.status ?? 1);
const results = JSON.parse(run.stdout);
if (process.argv.includes("--json")) process.stdout.write(run.stdout);
else {
  for (const r of results)
    console.log(
      r.id,
      r.locale,
      r.expected,
      "→",
      r.route,
      r.sections.join("/"),
      r.issues.join("；"),
    );
  console.log(
    "路由符合",
    results.filter((r) => r.route === r.expected).length,
    "/",
    results.length,
  );
  console.log(
    "无自动判卷偏差",
    results.filter((r) => !r.issues.length).length,
    "/",
    results.length,
  );
}
if (process.argv.includes("--strict") && results.some((r) => r.issues.length)) process.exitCode = 1;
