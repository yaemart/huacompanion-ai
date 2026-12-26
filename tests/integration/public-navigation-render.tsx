import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  PathnameContext,
  SearchParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { Header } from "../../src/components/Header";
import { MobileGuestActions } from "../../src/components/mobile/MobilePublic";
import { PublishedGuides } from "../../src/components/content/PublishedGuides";
import {
  PublicNavigationProvider,
  PublishedLink,
  VisaCheckerLink,
} from "../../src/components/PublicNavigation";
import { SiteProvider } from "../../src/components/SiteContext";
import { buildPublicNavigation } from "../../src/lib/public-navigation";
import type { ContentBody } from "../../src/lib/content-model";
const docs: ContentBody[] = [
  {
    kind: "guide",
    locale: "en",
    slug: "test",
    contentKey: "test",
    title: "Published guide",
    category: 2,
    blocks: [],
    sources: [],
  },
];
const data = buildPublicNavigation(docs, "http://127.0.0.1:3137");
const router = {
  bfcacheId: "test",
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {},
  hmrRefresh() {},
};
function render(child: React.ReactNode, enabled = true, query = "") {
  return renderToStaticMarkup(
    <SiteProvider
      value={{
        activeLocales: ["en", "zh"],
        features: { customerCenter: false, textChat: false },
        visaChecker: enabled,
      }}
    >
      <PublicNavigationProvider value={data}>
        <PathnameContext.Provider value="/en">
          <SearchParamsContext.Provider value={new URLSearchParams(query)}>
            <AppRouterContext.Provider value={router}>{child}</AppRouterContext.Provider>
          </SearchParamsContext.Provider>
        </PathnameContext.Provider>
      </PublicNavigationProvider>
    </SiteProvider>,
  );
}
const emptyMenu =
  render(
    <PublicNavigationProvider value={buildPublicNavigation([], "http://127.0.0.1:3137")}>
      <Header locale="en" />
    </PublicNavigationProvider>,
    false,
  ).match(/<nav id="main-nav"[\s\S]*?<\/nav>/)?.[0] || "";
assert.match(emptyMenu, /href="\/en\/?"/);
assert.doesNotMatch(emptyMenu, /href="\/en\/(services|guides|tools)/);
const menu = render(<Header locale="en" />);
assert.match(menu, /href="\/en\/guides"/);
assert.doesNotMatch(
  menu,
  /href="\/en\/(services|providers|life|institutions|exhibitions|partners|about|contact)"/,
);
assert.match(menu, /href="\/en\/tools\/china-visa-free-checker"/);
assert.doesNotMatch(render(<Header locale="en" />, false), /china-visa-free-checker/);
assert.match(
  render(<VisaCheckerLink locale="en" />),
  /href="\/en\/tools\/china-visa-free-checker"/,
);
assert.doesNotMatch(render(<VisaCheckerLink locale="en" />, false), /href=/);
assert.doesNotMatch(render(<VisaCheckerLink locale="fr" />), /href=/);
assert.match(
  render(<PublishedLink href="/en/services/missing">Unavailable service</PublishedLink>),
  /<span>Unavailable service<\/span>/,
);
assert.match(
  render(
    <PublishedLink href="https://elsewhere.example/en/services/missing">
      External source
    </PublishedLink>,
  ),
  /href="https:\/\/elsewhere.example/,
);
const guides = render(<PublishedGuides items={docs} locale="en" />);
assert.match(guides, /Business &amp; exhibitions/);
assert.doesNotMatch(guides, /Stays &amp; everyday life|>0\s*published/);
const empty = render(<PublishedGuides items={docs} locale="en" />, true, "section=stays");
assert.match(empty, /0 results/);
assert.match(empty, /All content/);
assert.doesNotMatch(empty, /href="\/en\/guides\/test"/);
console.log(
  "PASS navigation, bilingual feature gate, protected links and empty knowledge category rendering",
);

const { registerHooks } = await import("node:module");
const css = registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".css")) return { format: "module", source: "export {}", shortCircuit: true };
    return nextLoad(url, context);
  },
});
const { CatalogPage } = await import("../../src/components/catalog/CatalogPage");
const { PublishedSite } = await import("../../src/components/content/PublishedSite");
css.deregister();
const emptyCatalog = render(<CatalogPage items={[]} locale="en" kind="provider-profile" />);
assert.doesNotMatch(emptyCatalog, /aria-label="Service navigation"/);
const project = {
  ...docs[0],
  kind: "service-project" as const,
  slug: "factory",
  contentKey: "project",
};
const catalog = render(<CatalogPage items={[project]} locale="en" kind="provider-profile" />);
const subnavigation =
  catalog.match(/<nav aria-label="Service navigation"[\s\S]*?<\/nav>/)?.[0] || "";
assert.match(subnavigation, /href="\/en\/services\/projects"/);
assert.doesNotMatch(subnavigation, /href="\/en\/providers"/);
console.log("PASS catalog subnavigation hides empty directories");
const home = render(<PublishedSite locale="en" slug={[]} contents={[]} />);
assert.doesNotMatch(home, /HUA COMPANION · SHANGHAI/);

const mobileItems: ContentBody[] = [
  ...docs,
  ...["sh-car-rental-coordination", "sh-arrival-assistance", "sh-driving-assistance"].map(
    (contentKey) => ({
      ...project,
      contentKey,
      slug: "published-" + contentKey,
      title: contentKey,
    }),
  ),
  { ...project, locale: "zh", slug: "other-language" },
  {
    ...docs[0],
    kind: "service",
    slug: "transport",
    contentKey: "service-transport",
    title: "Transport",
  },
];
function mobile(child: React.ReactNode, intakeOpen = true) {
  return render(
    <PublicNavigationProvider
      value={{ ...buildPublicNavigation(mobileItems, data.origin), intakeOpen }}
    >
      {child}
    </PublicNavigationProvider>,
  );
}
const landing = mobile(<PublishedSite locale="en" slug={[]} contents={mobileItems} />);
assert.match(landing, /Welcome to/);
assert.match(landing, /No account needed/);
for (const locale of ["en", "zh"] as const) {
  for (const textChat of [true, false]) {
    for (const intake of [true, false]) {
      const actions = mobile(
        <SiteProvider
          value={{ activeLocales: ["en", "zh"], features: { textChat, customerCenter: false } }}
        >
          <MobileGuestActions locale={locale} onNavigate={() => {}} />
        </SiteProvider>,
        intake,
      );
      assert.equal(actions.includes('href="/' + locale + '/request"'), intake);
      assert.equal(actions.includes(locale === "en" ? "No account needed" : "无需登录"), intake);
      assert.equal(actions.includes('href="/' + locale + '/support"'), textChat);
      assert.doesNotMatch(actions, /\/account|\/admin/);
      if (!textChat && !intake) assert.equal(actions, "");
    }
  }
}
assert.equal(mobile(<MobileGuestActions locale="fr" onNavigate={() => {}} />), "");
console.log("PASS mobile guest actions follow language, intake and text chat independently");
assert.match(landing, /href="\/en\/services\/projects\/published-sh-driving-assistance"/);
assert.doesNotMatch(landing, /other-language|Cedar Studio|SHA-0316/);
assert.match(landing, /aria-label="Mobile navigation"/);
const phoneNav = landing.match(/<nav[^>]+aria-label="Mobile navigation"[\s\S]*?<\/nav>/)?.[0] || "";
assert.match(phoneNav, /href="\/en\/services"/);
assert.doesNotMatch(phoneNav, /\/account|\/support/);
const closed = mobile(<PublishedSite locale="en" slug={[]} contents={mobileItems} />, false);
assert.match(closed, /Enquiries are closed/);
assert.doesNotMatch(
  closed.split('class="mobile-home"')[1].split('<section class="section">')[0],
  /href="\/en\/request"/,
);
const serviceDetail = mobile(
  <PublishedSite locale="en" slug={["services", "transport"]} contents={mobileItems} />,
);
assert.match(serviceDetail, /href="\/en\/request\?service=transport"/);
assert.doesNotMatch(home, /published-sh-driving|\/services\/projects|Cedar Studio/);
console.log("PASS mobile published services, locale, navigation and closed intake");

const enabledNav =
  mobile(
    <SiteProvider
      value={{ activeLocales: ["en", "zh"], features: { textChat: true, customerCenter: true } }}
    >
      <Header locale="zh" />
    </SiteProvider>,
  ).match(/<nav[^>]+aria-label="手机导航"[\s\S]*?<\/nav>/)?.[0] || "";
for (const path of ["services", "support", "account#orders", "account"])
  assert.ok(enabledNav.includes('href="/zh/' + path + '"'));
assert.doesNotMatch(enabledNav, /\/en\//);

import { InquiryForm } from "../../src/components/InquiryForm";
const paused = mobile(<InquiryForm locale="zh" kind="request" />, false);
assert.match(paused, /在线咨询暂未开放/);
assert.doesNotMatch(paused, /<form|\/zh\/contact/);
const closedService = mobile(
  <PublishedSite locale="en" slug={["services", "transport"]} contents={mobileItems} />,
  false,
);
assert.match(closedService, /Enquiries are closed/);
assert.doesNotMatch(closedService, /href="\/en\/request\?service=transport"/);
const contact = render(
  <PublicNavigationProvider value={{ ...data, paths: ["/en/contact"], intakeOpen: false }}>
    <InquiryForm locale="en" kind="request" />
  </PublicNavigationProvider>,
);
assert.match(contact, /href="\/en\/contact"/);
assert.doesNotMatch(contact, /<form/);
console.log("PASS gated account, help, paused service and published contact fallback");

const attributed = mobile(
  <InquiryForm
    locale="en"
    kind="request"
    initialService="business"
    catalogSelection={{ summary: "Fair & visits", city: "Shanghai" }}
  />,
  false,
);
assert.match(attributed, /Fair &amp; visits/);
assert.match(attributed, /<fieldset[^>]*disabled/);
assert.match(attributed, /value="Shanghai" selected/);
assert.doesNotMatch(attributed, /type="submit"/);
const restricted = render(
  <PublicNavigationProvider value={{ ...data, intakeOpen: false, restrictedTrial: true }}>
    <InquiryForm locale="en" kind="request" />
  </PublicNavigationProvider>,
);
assert.match(restricted, /Enquiries are closed/);
assert.match(restricted, /<form/);
assert.match(restricted, /type="submit"/);
console.log("PASS paused catalog attribution and restricted rehearsal");
