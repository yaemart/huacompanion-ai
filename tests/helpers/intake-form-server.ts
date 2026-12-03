import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { resolve, join } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";

/** Compiles the real client component in an isolated Next app, without Payload or a DB. */
export async function withIntakeFormServer(run: (base: string) => Promise<void>) {
  const root = resolve(".");
  mkdirSync(".local", { recursive: true });
  const dir = mkdtempSync(resolve(".local/intake-feedback-browser-"));
  const reserve = createServer();
  await new Promise<void>((done) => reserve.listen(0, "127.0.0.1", done));
  const address = reserve.address();
  if (!address || typeof address === "string") throw Error("Missing test listener");
  const port = address.port;
  await new Promise<void>((done, reject) => reserve.close((e) => (e ? reject(e) : done())));
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "dir");
  mkdirSync(join(dir, "app/[locale]/[kind]"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, type: "module" }));
  writeFileSync(
    join(dir, "next.config.mjs"),
    `export default { devIndicators: false, webpack(config) {
      config.resolve.alias['@'] = ${JSON.stringify(join(root, "src"))}; return config;
    } };`,
  );
  writeFileSync(
    join(dir, "app/layout.tsx"),
    `import ${JSON.stringify(join(root, "src/app/(frontend)/globals.css"))};
    export default function Layout({children}) { return <html><body>{children}</body></html>; }`,
  );
  writeFileSync(
    join(dir, "app/Ready.tsx"),
    `'use client'; import {useEffect} from 'react';
    export function Ready({token,children}) {
      useEffect(()=>{document.body.dataset.fixtureReady=token},[token]); return children;
    }`,
  );
  writeFileSync(
    join(dir, "app/[locale]/[kind]/page.tsx"),
    `import { InquiryForm } from ${JSON.stringify(join(root, "src/components/InquiryForm"))};
    import { Ready } from '../../Ready';
    export default async function Page({params,searchParams}) {
      const {locale,kind} = await params;
      const {token,support} = await searchParams;
      return <Ready token={token}><InquiryForm locale={locale} kind={kind} initialService="arrival"
        supportConversation={support==='yes'?1:undefined}
        initialValues={{city:'Shanghai',arrivalDate:'2027-01-01',name:'Fictional test',
          email:'fixture@example.invalid',...(kind==='apply'?{organisation:'Fictional partner',phone:'000000',
          languages:'English',capabilities:'Fictional coordination'}:{})}} /></Ready>;
    }`,
  );
  const child = spawn(
    process.execPath,
    [
      join(root, "node_modules/next/dist/bin/next"),
      "dev",
      dir,
      "--webpack",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      cwd: dir,
      env: { ...process.env, NEXT_PUBLIC_FORM_MODE: "trial", NEXT_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let log = "";
  for (const stream of [child.stdout, child.stderr]) stream?.on("data", (s) => (log += s));
  try {
    const base = `http://127.0.0.1:${port}`;
    const end = Date.now() + 120000;
    let ready = false;
    while (Date.now() < end && child.exitCode === null) {
      try {
        ready = (await fetch(`${base}/en/request`)).ok;
        if (ready) break;
      } catch {}
      await new Promise((done) => setTimeout(done, 300));
    }
    if (!ready) throw Error("Isolated Next fixture failed: " + log.slice(-6000));
    await run(base);
  } finally {
    const stopped = new Promise<void>((done) => child.once("exit", () => done()));
    child.kill("SIGTERM");
    await Promise.race([stopped, new Promise((done) => setTimeout(done, 3000))]);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await stopped;
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
