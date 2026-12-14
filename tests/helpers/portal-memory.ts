/* eslint-disable @typescript-eslint/no-explicit-any -- Controlled React hook harness for response ordering. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
const nativeRequire = createRequire(import.meta.url);
const load = (file: string, request: (id: string) => any): any => loadPortalModule(file, request);
export function loadPortalModule(file: string, request: (id: string) => any): any {
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  new Function("require", "exports", "module", code)(request, module.exports, module);
  return module.exports;
}
export function portalMemory() {
  const states: any[] = [],
    refs: any[] = [],
    effects: (() => void)[] = [];
  const waiters: (() => void)[] = [];
  const listeners: Record<string, () => void> = {};
  let cursor = 0,
    first = true,
    held = false,
    readers = 0;
  const react = {
    useState(value: any) {
      const i = cursor++;
      if (first) states[i] = value;
      return [states[i], (v: any) => (states[i] = typeof v === "function" ? v(states[i]) : v)];
    },
    useRef(value: any) {
      return (refs[cursor++] ??= { current: value });
    },
    useMemo(f: () => any) {
      return f();
    },
    useCallback(f: any) {
      return f;
    },
    useEffect(f: () => void) {
      if (first) effects.push(f);
    },
  };
  const jsx = (type: any, props: any, key?: string) => ({ type, props, key });
  const session = load("src/components/customer/portal-session.ts", nativeRequire);
  const slots = new Map<string, string>();
  const copy = load("src/lib/customer-copy.ts", nativeRequire);
  const request = (id: string) =>
    id.includes("QuoteConfirm")
      ? { useQuoteConfirmation: () => ({ panel: () => null }) }
      : id === "react"
        ? react
        : id === "react/jsx-runtime"
          ? { jsx, jsxs: jsx }
          : id.includes("customer-copy")
            ? copy
            : id.includes("quote-time")
              ? load("src/lib/quote-time.ts", nativeRequire)
              : id.includes("quote-confirm-draft")
                ? nativeRequire("../../src/components/customer/quote-confirm-draft.ts")
                : id.includes("quote-v3/coordinator")
                  ? nativeRequire("../../src/components/customer/quote-v3/coordinator.ts")
                  : id.includes("portal-session")
                    ? session
                    : {};
  const Component = load("src/components/customer/CustomerPortal.tsx", request).default;
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      hidden: false,
      addEventListener() {},
      removeEventListener() {},
    },
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      sessionStorage: {
        getItem: (key: string) => slots.get(key) ?? null,
        setItem: (key: string, value: string) => slots.set(key, value),
        removeItem: (key: string) => slots.delete(key),
      },
      addEventListener(k: string, f: () => void) {
        listeners[k] = f;
      },
      removeEventListener() {},
    },
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { setItem() {} },
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      locks: {
        async request(_key: string, options: any, work: any) {
          const shared = options.mode === "shared";
          if (held || (!shared && readers)) {
            if (options.ifAvailable) return work(null);
            await new Promise<void>((resolve) => waiters.push(resolve));
            return navigator.locks.request(_key, options, work);
          }
          if (shared) readers++;
          else held = true;
          try {
            return await work({});
          } finally {
            if (shared) readers--;
            else held = false;
            if (!held && !readers) waiters.splice(0).forEach((wake) => wake());
          }
        },
      },
    },
  });
  const render = () => {
    cursor = 0;
    const tree = Component({ locale: "en" });
    first = false;
    return tree;
  };
  const nodes = function* (node: any): Generator<any> {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const child of node) yield* nodes(child);
      return;
    }
    yield node;
    yield* nodes(node.props?.children);
  };
  const find = (type: string, label?: string) =>
    [...nodes(render())].find((n) => n.type === type && (!label || n.props.children === label));
  return {
    render,
    find,
    listeners,
    nodes,
    start() {
      render();
      effects[0]();
    },
    resource(props: any) {
      const Scoped = load("src/components/customer/ScopedPortal.tsx", request).default;
      cursor = 0;
      const tree = Scoped({ locale: "en", customerID: 1, onExpired: props.onExpired });
      const resource = [...nodes(tree)].find((n) => typeof n.type === "function");
      effects.length = 0;
      first = true;
      cursor = 0;
      resource.type({ ...resource.props, ...props });
      first = false;
      effects[0]();
    },
  };
}
export const portalTick = () => new Promise<void>((r) => setImmediate(r));
