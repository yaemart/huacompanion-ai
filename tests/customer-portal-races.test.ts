import assert from "node:assert/strict";
import test from "node:test";
import { portalMemory, portalTick as tick } from "./helpers/portal-memory.ts";
test("logout settling after blur/focus rereads cookie identity and leaves no former customer", async () => {
  const h = portalMemory();
  let signedIn = true;
  let settle!: (r: Response) => void;
  globalThis.fetch = async (_url, init) =>
    init?.method === "POST"
      ? new Promise<Response>((r) => (settle = r))
      : Response.json(
          signedIn
            ? { authenticated: true, email: "A", track: "v1", customerID: 1 }
            : { available: true, authenticated: false },
        );
  h.start();
  await tick();
  const action = h.find("button", "Sign out").props.onClick();
  await tick();
  h.listeners.blur();
  h.listeners.focus();
  await tick();
  signedIn = false;
  settle(Response.json({ ok: true }));
  await action;
  await tick();
  assert.equal(h.find("button", "Sign out"), undefined);
  assert.ok(h.find("form"));
});
test("wrong verification code retains challenge and retryable anonymous form", async () => {
  const h = portalMemory();
  globalThis.fetch = async (_url, init) =>
    !init?.method
      ? Response.json({ available: true, authenticated: false })
      : JSON.parse(String(init.body)).action === "request"
        ? Response.json({ handle: "mock" })
        : new Response("{}", { status: 401 });
  h.start();
  await tick();
  h.find("input").props.onChange({ target: { value: "x@example.invalid" } });
  h.find("form").props.onSubmit({ preventDefault() {} });
  await tick();
  h.find("form").props.onSubmit({ preventDefault() {} });
  await tick();
  assert.ok(h.find("form"));
  assert.equal(h.find("button", "Verify and sign in").props.disabled, false);
});
for (const status of [401, 403])
  test(`legacy write ${status} clears current business data`, async () => {
    const h = portalMemory();
    let expired = false;
    globalThis.fetch = async (url, init) =>
      init?.method === "POST"
        ? ((expired = true), new Response("{}", { status }))
        : String(url).startsWith("/api/business")
          ? Response.json({ cases: [] })
          : Response.json(
              expired
                ? { available: true, authenticated: false }
                : {
                    available: true,
                    email: "A",
                    customerID: 1,
                    track: "legacy",
                    notifications: [{ id: 1, type: "case-stage" }],
                  },
            );
    h.start();
    await tick();
    await h.find("button", "Mark as read").props.onClick();
    await tick();
    assert.equal(h.find("button", "Sign out"), undefined);
  });
test("resource 404 withdraws the parent rather than retaining revoked summary", async () => {
  const h = portalMemory();
  let expired = 0;
  globalThis.fetch = async () => new Response("{}", { status: 404 });
  h.resource({ onExpired: () => expired++ });
  await tick();
  assert.equal(expired, 1);
});
test("authentication POST cannot overlap a same-origin peer holding the auth lock", async () => {
  const h = portalMemory();
  let posts = 0;
  globalThis.fetch = async (_url, init) =>
    init?.method
      ? (posts++, Response.json({ handle: "mock" }))
      : Response.json({ available: true, authenticated: false });
  h.start();
  await tick();
  let release!: () => void;
  const peer = navigator.locks.request(
    "hua-customer-auth",
    {},
    async () => new Promise<void>((r) => (release = r)),
  );
  h.find("input").props.onChange({ target: { value: "x@example.invalid" } });
  h.find("form").props.onSubmit({ preventDefault() {} });
  await tick();
  const sent = posts;
  release();
  await peer;
  assert.equal(sent, 0);
});
for (const status of [401, 403])
  test(`legacy confirmation controller ${status} removes quote and customer`, async () => {
    const h = portalMemory();
    globalThis.fetch = async (url, init) =>
      init?.method === "POST"
        ? new Response("{}", { status })
        : String(url).startsWith("/api/business")
          ? Response.json({
              cases: [
                {
                  id: 2,
                  latestQuote: 17,
                  quotes: [
                    {
                      id: 17,
                      title: "Old quote",
                      status: "sent",
                      totalMinor: 0,
                      currency: "CNY",
                      expiresAt: new Date(Date.now() + 86400000).toISOString(),
                    },
                  ],
                },
              ],
            })
          : Response.json({ email: "A", customerID: 1, track: "legacy" });
    h.start();
    await tick();
    assert.ok([...h.nodes(h.render())].some((n) => n.props?.quote?.id === 17));
    const controller = [...h.nodes(h.render())].find((n) => n.props?.reload && n.props?.onExpired);
    controller.props.onExpired(status);
    await tick();
    assert.equal(h.find("button", "Sign out"), undefined);
    assert.equal(
      [...h.nodes(h.render())].some((n) => n.props?.quote?.id === 17),
      false,
    );
  });
test("summary failure clears data and offers a working refresh", async () => {
  const h = portalMemory();
  globalThis.fetch = async () => {
    throw Error("fictitious temporary failure");
  };
  h.start();
  await tick();
  assert.ok(h.find("button", "Refresh"));
  globalThis.fetch = async () => Response.json({ available: true, authenticated: false });
  await h.find("button", "Refresh").props.onClick();
  await tick();
  assert.ok(h.find("form"));
});

test("mobile orders distinguish lost access from an empty list and recheck on cache restore", async () => {
  const h = portalMemory();
  let signedIn = true;
  globalThis.fetch = async () =>
    Response.json(
      signedIn
        ? { authenticated: true, email: "sample@example.invalid", track: "v1", customerID: 13 }
        : { available: true, authenticated: false },
    );
  h.start();
  await tick();
  const nodes = () => [...h.nodes(h.render())];
  const hasAnchor = (id: string) => nodes().some((n) => n.props?.id === id);
  assert.ok(hasAnchor("account"));
  assert.ok(nodes().some((n) => n.props?.href === "#orders"));
  const scoped = nodes().find((n) => n.props?.onExpired);
  scoped.props.onExpired(403);
  assert.ok(nodes().some((n) => n.props?.role === "status" && /access/i.test(n.props.children)));
  assert.equal(h.find("button", "Sign out"), undefined);
  h.listeners.focus();
  await tick();
  assert.ok(!nodes().some((n) => n.props?.role === "status" && /access/i.test(n.props.children)));
  h.listeners.pagehide();
  signedIn = false;
  h.listeners.pageshow();
  await tick();
  assert.ok(h.find("form"));
  assert.ok(hasAnchor("orders"));
  assert.ok(!JSON.stringify(h.render()).includes("sample@example.invalid"));
});
