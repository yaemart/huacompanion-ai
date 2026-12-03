import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { intakeEnabled } from "../src/lib/deployment.ts";

test("actual closed intake route returns its precise marker before body, storage or quotas", async () => {
  let writes = 0,
    bodies = 0;
  const code = ts.transpileModule(readFileSync("src/app/(frontend)/api/intake/route.ts", "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {} as { POST(r: Request): Promise<Response> };
  const modules: Record<string, unknown> = {
    "@/lib/deployment": { intakeEnabled },
    "next/server": { NextResponse: Response },
    "@/server/intake": {
      saveIntake: () => {
        writes++;
        throw Error("must not save");
      },
    },
    "@/lib/intake-validation": {},
    "@/server/intake-client": {},
    "@/server/rate-limit": {
      intakeAllowed: () => {
        writes++;
        throw Error("must not count");
      },
    },
  };
  runInNewContext(code, {
    exports,
    require: (name: string) => {
      assert.ok(name in modules, name);
      return modules[name];
    },
    process: { env: { APP_ENV: "trial", INTAKE_ENABLED: "false" } },
  });
  const response = await exports.POST({
    get body() {
      bodies++;
      throw Error("must not read");
    },
  } as unknown as Request);
  assert.equal(response.status, 503);
  assert.match(response.headers.get("cache-control")!, /no-store/);
  assert.deepEqual(await response.json(), {
    error: "Intake is not enabled for this environment.",
    code: "INTAKE_DISABLED",
    saved: false,
  });
  assert.equal(writes, 0);
  assert.equal(bodies, 0);
});
