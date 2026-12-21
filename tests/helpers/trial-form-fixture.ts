import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";

export function trialFormFixture(mode: string, fetcher: typeof fetch = fetch) {
  const state: unknown[] = [],
    refs: { current: unknown }[] = [];
  let si = 0,
    ri = 0,
    keys = 0;
  const cache = new Map<string, Record<string, unknown>>();
  const native = createRequire(import.meta.url);
  const hooks = {
    ...React,
    // Focus effects need a mounted DOM and are exercised by intake-form-browser.
    useEffect: () => undefined,
    useState: (initial: unknown) => {
      const index = si++;
      if (!(index in state)) state[index] = initial;
      return [
        state[index],
        (v: unknown) => {
          state[index] = typeof v === "function" ? v(state[index]) : v;
        },
      ];
    },
    useRef: (initial: unknown) => refs[ri++] ?? (refs[ri - 1] = { current: initial }),
  };
  function load(filename: string): Record<string, unknown> {
    const file = [filename, filename + ".tsx", filename + ".ts"].find(existsSync)!;
    if (cache.has(file)) return cache.get(file)!;
    const output = {};
    cache.set(file, output);
    runInNewContext(
      ts.transpileModule(readFileSync(file, "utf8"), {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      }).outputText,
      {
        exports: output,
        process: { env: { NEXT_PUBLIC_FORM_MODE: mode } },
        fetch: fetcher,
        setTimeout: () => 0,
        clearTimeout: () => undefined,
        crypto: { randomUUID: () => `c599bb86-09c3-4c88-92f4-${String(++keys).padStart(12, "0")}` },
        require: (name: string) => {
          if (name === "react") return hooks;
          if (name === "./PublicNavigation") return { usePublicNavigation: () => null };
          if (name === "./SiteContext")
            return { useSiteConfig: () => ({ activeLocales: ["en", "zh"], features: {} }) };
          if (name === "next/link")
            return {
              __esModule: true,
              default: ({ children, ...p }: React.PropsWithChildren) =>
                React.createElement("a", p, children),
            };
          if (["./Header", "./GuideGrid", "./Icon", "./HousekeepingIntakeFields"].includes(name))
            return { [name.slice(2)]: () => null };
          if (name.startsWith("@/")) return load(resolve("src", name.slice(2)));
          if (name.startsWith(".")) return load(resolve(dirname(file), name));
          return native(name);
        },
      },
    );
    return output;
  }
  const render = (file: string, name: string, props: Record<string, unknown>) => {
    si = 0;
    ri = 0;
    return (load(resolve("src/components", file))[name] as (p: typeof props) => React.ReactElement)(
      props,
    );
  };
  return {
    state,
    refs,
    render,
    html: (file: string, name: string, props: Record<string, unknown>) =>
      renderToStaticMarkup(render(file, name, props)),
  };
}

export function formSubmit(
  element: React.ReactNode,
): (e: { preventDefault(): void }) => Promise<void> {
  if (
    React.isValidElement<{
      onSubmit?: (e: { preventDefault(): void }) => Promise<void>;
      children?: React.ReactNode;
    }>(element)
  ) {
    if (element.type === "form") return element.props.onSubmit!;
    for (const child of React.Children.toArray(element.props.children)) {
      try {
        return formSubmit(child);
      } catch {
        /* search remaining siblings */
      }
    }
  }
  throw Error("Actual form element missing");
}
