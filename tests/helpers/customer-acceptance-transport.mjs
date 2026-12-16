import http from "node:http";
import net from "node:net";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";

assertCrmTarget(process.env.DATABASE_URL ?? "");
if (process.env.HUA_CRM_ISOLATED !== "true") throw Error("Isolated transport required");
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const options = typeof first === "object" ? first : { port: first, host: args[1] };
  if (!options.path && !["127.0.0.1", "::1"].includes(options.host ?? "localhost"))
    throw Error("Acceptance transport denies non-loopback connections");
  return Reflect.apply(connect, this, args);
};
syncBuiltinESMExports();
const fetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!["http:", "https:"].includes(url.protocol) || !["127.0.0.1", "[::1]"].includes(url.hostname))
    return Promise.reject(new TypeError("Acceptance fetch requires loopback"));
  return fetch(input, { ...init, redirect: "error" });
};
const flag = resolve(".local/d4c-drop-response.json");
const dropPaths = new Set([
  "/api/business/delivery",
  "/api/customer/access",
  "/api/business/customer",
  "/api/business/quotes-v3",
  "/api/business/customer/quote-v3",
]);
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, ...args) {
  if (event === "request") {
    const [request, response] = args;
    response.setHeader("X-Hua-Acceptance-Run", process.env.HUA_CRM_HTTP_RUN ?? "");
    const end = response.end;
    response.end = function (...params) {
      if (
        request.method === "POST" &&
        response.statusCode === 200 &&
        dropPaths.has(request.url?.split("?")[0]) &&
        existsSync(flag) &&
        JSON.parse(readFileSync(flag, "utf8")).path === request.url?.split("?")[0]
      ) {
        unlinkSync(flag);
        response.destroy();
        return response;
      }
      return Reflect.apply(end, this, params);
    };
  }
  return Reflect.apply(emit, this, [event, ...args]);
};
