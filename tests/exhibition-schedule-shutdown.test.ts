import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

for (const signal of ["SIGINT", "SIGTERM"] as const)
  for (const close of ["adapter", "payload"] as const)
    test(
      "shutdown acceptance waits for native " + signal + " before " + close + " teardown",
      () => {
        fs.mkdirSync(".local", { recursive: true, mode: 0o700 });
        const root = fs.mkdtempSync(join(fs.realpathSync(".local"), "schedule-once-"));
        const state = join(root, "run");
        try {
          const child = spawnSync(
            process.execPath,
            [
              "--import",
              "tsx",
              "--import",
              "./tests/helpers/exhibition-schedule-process.ts",
              "--input-type=module",
              "-e",
              `import {createScheduleStop,drainScheduleSignals} from './scripts/lib/exhibition-schedule-stop.ts';
          const {destroy}=await import('@payloadcms/drizzle');
          const {BasePayload}=await import('payload');
          const stop=createScheduleStop();
          const nativeKill=process.kill.bind(process);
          process.kill=(pid,signal)=>{
            if(pid===process.pid && signal===${JSON.stringify(signal)}) {
              setTimeout(()=>nativeKill(pid,signal),120);
              return true;
            }
            return nativeKill(pid,signal);
          };
          process.once(${JSON.stringify(signal)},()=>process.stderr.write('native:${signal}\\n'));
          const adapter={schema:{},tables:{},relations:{},fieldConstraints:{},drizzle:{}};
          const payload=new BasePayload();
          payload.db={destroy:()=>destroy.call(adapter)};
          console.log('本轮本地处理完成，未发送邮件。');
          await ${close === "payload" ? "payload.destroy()" : "destroy.call(adapter)"};
          if(adapter.drizzle!==undefined)throw Error("Actual adapter destroy was not reached");
          await drainScheduleSignals();
          process.exit(stop.reason==='sigint'?130:stop.reason==='sigterm'?143:0);`,
            ],
            {
              cwd: resolve("."),
              encoding: "utf8",
              timeout: 8000,
              env: {
                ...process.env,
                NODE_OPTIONS: "",
                APP_ENV: "local",
                DATABASE_URL:
                  "postgresql://hua_demo@127.0.0.1:55442/hua_subscriptions_" + "a".repeat(32),
                DOTENV_CONFIG_PATH: "/dev/null",
                HUA_SCHEDULE_TEST_DIR: state,
                HUA_SCHEDULE_TEST_STAGE: "shutdown",
                HUA_SCHEDULE_TEST_SIGNAL: signal,
              },
            },
          );
          assert.equal(child.error, undefined);
          assert.equal(child.signal, null, child.stderr);
          assert.equal(child.status, signal === "SIGINT" ? 130 : 143, child.stderr);
          assert.match(child.stderr, new RegExp("native:" + signal));
          assert.equal(fs.existsSync(state + ".network"), false);
        } finally {
          fs.rmSync(root, { recursive: true, force: true });
        }
      },
    );
