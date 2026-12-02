import assert from "node:assert/strict";
import { clickPortalAuth } from "./browser-readiness";
import { entryBrowserDriver, type EntryBrowser } from "./inquiry-entry-browser-driver";
export async function portalPeerBrowser(
  base: string,
  a: { token: string; email: string },
  b: { token: string; email: string },
) {
  await entryBrowserDriver(async (first) => {
    const second = await first.openPeer!();
    const setup = async (d: EntryBrowser, identity: typeof a, hold: boolean) => {
      await d.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await d.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(()=>{
        const native=fetch.bind(window); window.__verifyPosts=0; window.__logoutPosts=0;
        window.fetch=async (url,init={})=>{
          if(url==='/api/customer'&&init.method==='POST') {
            const body=JSON.parse(init.body);
            if(body.action==='request')return Response.json({handle:'MOCK-handle'});
            if(body.action==='verify') { window.__verifyPosts++;
              const complete=()=>{document.cookie='hua-customer=${identity.token}; path=/; SameSite=Strict';return Response.json({ok:true});};
              return ${hold} ? new Promise(resolve=>window.__releaseAuth=()=>resolve(complete())) : complete();
            }
            if(body.action==='logout'){window.__logoutPosts++;document.cookie='hua-customer=; path=/; max-age=0';return Response.json({ok:true});}
          }
          const r=await native(url,init);
          if(url==='/api/customer'&&!init.method) return Response.json({...await r.json(),available:true});
          return r;
        };
      })()`,
      });
      await d.send("Page.navigate", { url: base + "/en/account?peer=" + hold });
      await d.until(async () => (await d.evaluate("!!document.querySelector('form')")) === true);
      await d.evaluate(`(()=>{const e=document.querySelector('input[type=email]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(identity.email)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await d.click("Send verification code");
      await d.until(
        async () =>
          (await d.evaluate("!!document.querySelector('input[autocomplete=one-time-code]')")) ===
          true,
      );
      await d.evaluate(`(()=>{const e=document.querySelector('input[autocomplete=one-time-code]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'MOCK-code');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    };
    await setup(first, a, true);
    await setup(second, b, false);
    await first.evaluate("window.dispatchEvent(new Event('focus'))");
    await first.until(
      async () => (await first.evaluate("!!document.querySelector('form')")) === true,
    );
    await second.evaluate("window.dispatchEvent(new Event('focus'))");
    for (const d of [first, second])
      await d.until(
        async () =>
          (await d.evaluate(
            "[...document.querySelectorAll('button')].some(b=>b.textContent==='Verify and sign in'&&!b.disabled)",
          )) === true,
      );
    await second.evaluate(
      "window.__delayStorage=e=>e.stopImmediatePropagation();window.addEventListener('storage',window.__delayStorage,true)",
    );
    await second.evaluate(
      "window.__submitPeer=Object.values(document.querySelector('form')).find(v=>v&&typeof v.onSubmit==='function').onSubmit",
    );
    await first.click("Verify and sign in");
    await first.until(async () => (await first.evaluate("window.__verifyPosts")) === 1);
    // Both live documents share the native browser Cookie jar. Peer writes must not run.
    await second.evaluate("window.__submitPeer({preventDefault(){}})");
    await second.until(
      async () => (await second.evaluate("!!document.querySelector('form')")) === false,
    );
    assert.equal(await second.evaluate("window.__verifyPosts"), 0);
    await first.evaluate(
      "window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
    );
    assert.equal(await first.evaluate("!!document.querySelector('form')"), false);
    await second.evaluate("window.removeEventListener('storage',window.__delayStorage,true)");
    await first.evaluate("window.__releaseAuth()");
    for (const d of [first, second]) {
      await d.evaluate("window.dispatchEvent(new Event('focus'))");
      await d.until(
        async () =>
          (await d.evaluate(`document.body.innerText.includes(${JSON.stringify(a.email)})`)) ===
          true,
      );
      assert.equal(
        await d.evaluate("fetch('/api/customer').then(r=>r.json()).then(d=>d.email)"),
        a.email,
      );
      assert.equal(
        await d.evaluate(`document.body.innerText.includes(${JSON.stringify(b.email)})`),
        false,
      );
    }
    // Hold a real native peer read lock: logout must wait, never click and retry.
    await second.evaluate(
      "void navigator.locks.request('hua-customer-auth',{mode:'shared'},()=>new Promise(resolve=>{window.__peerReadHeld=true;window.__releaseRead=resolve}))",
    );
    await second.until(async () => (await second.evaluate("window.__peerReadHeld")) === true);
    let waitedForRead = false;
    const logout = clickPortalAuth(
      {
        ...first,
        evaluate: async (source) => {
          const value = await first.evaluate(source);
          if (value === false) waitedForRead = true;
          return value;
        },
      },
      "Sign out",
    );
    await second.until(async () => waitedForRead);
    assert.equal(await first.evaluate("window.__logoutPosts"), 0);
    await second.evaluate("window.__releaseRead()");
    await logout;
    await first.until(async () => (await first.evaluate("window.__logoutPosts")) === 1);
    for (const d of [first, second]) {
      await d.evaluate("window.dispatchEvent(new Event('focus'))");
      await d.until(async () => (await d.evaluate("!!document.querySelector('form')")) === true);
      assert.equal(
        await d.evaluate(`document.body.innerText.includes(${JSON.stringify(a.email)})`),
        false,
      );
    }
    // After A settles, B is a new explicit intent and both pages must reflect B.
    await second.evaluate(`(()=>{const e=document.querySelector('input[type=email]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(b.email)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await second.click("Send verification code");
    await second.until(
      async () =>
        (await second.evaluate("!!document.querySelector('input[autocomplete=one-time-code]')")) ===
        true,
    );
    await second.evaluate(`(()=>{const e=document.querySelector('input[autocomplete=one-time-code]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'MOCK-code');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await first.until(
      async () => (await first.evaluate("!!document.querySelector('form')")) === true,
    );
    await second.until(
      async () =>
        (await second.evaluate(
          "navigator.locks.query().then(q=>!q.held.length&&!q.pending.length)",
        )) === true,
    );
    await second.click("Verify and sign in");
    await second.until(async () => (await second.evaluate("window.__verifyPosts")) === 1);
    for (const d of [first, second]) {
      await d.evaluate("window.dispatchEvent(new Event('focus'))");
      try {
        await d.until(
          async () =>
            (await d.evaluate(`document.body.innerText.includes(${JSON.stringify(b.email)})`)) ===
            true,
        );
      } catch (e) {
        console.log(
          "D3b peer diagnostic",
          await d.evaluate(
            "Promise.all([fetch('/api/customer').then(r=>r.json()),navigator.locks.query()]).then(([identity,locks])=>({identity,locks,text:document.body.innerText,verify:window.__verifyPosts}))",
          ),
        );
        throw e;
      }
      assert.equal(
        await d.evaluate("fetch('/api/customer').then(r=>r.json()).then(d=>d.email)"),
        b.email,
      );
    }
  });
}
