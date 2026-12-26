"use client";
import { useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Locale } from "../../lib/locales";
import { toolLocales, visaToolPath } from "../../lib/visa-search";
import { ClosedEnquiry, usePublicNavigation } from "../PublicNavigation";
import { useSiteConfig } from "../SiteContext";
import { Icon } from "../Icon";

const paths = {
  home: "M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z",
  services:
    "M4 8h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM8 8V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v3M7 12v5m10-5v5",
  support: "M3 14v-3a9 9 0 1 1 18 0v6q0 4-5 4h-3M3 12h4v6H3zm14 0h4v6h-4Z",
  orders: "M5 3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2ZM9 10h6m-6 4h4",
  account: "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0",
  arrival: "m3 6 2-1 5 6 11 3q2 1 0 3l-16-4Zm8 5 1-9 2 1 2 9M3 21h18",
  permit:
    "M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2Zm6 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-5 6q3-4 6 0m3-6h5m-5 4h4",
  guide: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14",
  events: "M3 5h18v16H3zM7 3v5m10-5v5M3 11h18m-13 4h2m4 0h2",
};
function Mark({ name }: { name: string }) {
  if (!Object.hasOwn(paths, name)) return <Icon name={name} size={22} />;
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name as keyof typeof paths]} />
    </svg>
  );
}
function subscribeHash(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}
export function MobileGuestActions({
  locale,
  onNavigate,
}: {
  locale: Locale;
  onNavigate: () => void;
}) {
  const data = usePublicNavigation();
  const { features } = useSiteConfig();
  if (!data || (locale !== "en" && locale !== "zh")) return null;
  const zh = locale === "zh";
  const open = data.intakeOpen !== false;
  if (!open && !features.textChat) return null;
  return (
    <div className="mobile-guest-actions">
      {open && (
        <Link href={`/${locale}/request`} prefetch={false} onClick={onNavigate}>
          {zh ? "提交咨询" : "Send an enquiry"}
          <small>{zh ? "无需登录" : "No account needed"}</small>
        </Link>
      )}
      {features.textChat && (
        <Link href={`/${locale}/support`} prefetch={false} onClick={onNavigate}>
          {zh ? "联系人工" : "Human support"}
        </Link>
      )}
    </div>
  );
}

export function MobileNav({ locale }: { locale: Locale }) {
  const path = usePathname();
  const hash = useSyncExternalStore(
    subscribeHash,
    () => window.location.hash,
    () => "",
  );
  const data = usePublicNavigation();
  const { features } = useSiteConfig();
  if (!data || (locale !== "en" && locale !== "zh")) return null;
  const zh = locale === "zh";
  const base = "/" + locale;
  const account = path === base + "/account";
  const viewingOrders = hash === "#orders";
  const links = [[base, "home", zh ? "首页" : "Home"]];
  if (data.paths.includes(base + "/services"))
    links.push([base + "/services", "services", zh ? "来华服务" : "Services"]);
  if (features.textChat) links.push([base + "/support", "support", zh ? "帮助" : "Help"]);
  if (features.customerCenter)
    links.push(
      [base + "/account#orders", "orders", zh ? "订单" : "Orders"],
      [base + "/account", "account", zh ? "我的" : "Account"],
    );
  if (links.length === 1 && data.paths.includes(base + "/guides"))
    links.push([base + "/guides", "guide", zh ? "指南" : "Guides"]);
  return (
    <nav className="mobile-nav" aria-label={zh ? "手机导航" : "Mobile navigation"}>
      {links.map(([href, key, label]) =>
        account && (key === "account" || key === "orders") ? (
          <a
            key={key}
            href={key === "orders" ? "#orders" : "#account"}
            aria-current={(key === "orders") === viewingOrders ? "page" : undefined}
          >
            <Mark name={key} />
            {label}
          </a>
        ) : (
          <Link
            key={key}
            href={href}
            prefetch={false}
            aria-current={
              path === href || (key === "services" && path.startsWith(href + "/"))
                ? "page"
                : undefined
            }
          >
            <Mark name={key} />
            {label}
          </Link>
        ),
      )}
    </nav>
  );
}

export type Shortcut = { title: string; href: string; icon: string };
export function MobileHome({ locale, items }: { locale: "en" | "zh"; items: Shortcut[] }) {
  const data = usePublicNavigation();
  const { activeLocales, visaChecker } = useSiteConfig();
  const zh = locale === "zh";
  const base = "/" + locale;
  const published = (part: string) => data?.paths.includes(base + "/" + part);
  const arrival = items.find((s) => s.icon === "arrival");
  const more: Shortcut[] = [];
  if (published("guides"))
    more.push({
      href: base + "/guides",
      title: zh ? "来华指南" : "Before you arrive",
      icon: "guide",
    });
  if (published("exhibitions"))
    more.push({
      href: base + "/exhibitions",
      title: zh ? "展会与活动" : "Trade fairs & events",
      icon: "events",
    });
  if (toolLocales(activeLocales, !!visaChecker).includes(locale))
    more.push({
      href: base + "/" + visaToolPath,
      title: zh ? "免签查询" : "Visa checker",
      icon: "permit",
    });
  const open = data?.intakeOpen !== false;
  const start =
    arrival?.href || (items.length ? base + "/services" : open ? base + "/request" : more[0]?.href);
  return (
    <div className="mobile-home">
      <div className="mobile-scene">
        <p>
          {zh ? "你好，" : "Welcome to"}
          <br />
          <em>{zh ? "上海" : "Shanghai"}</em>
        </p>
        {start && (
          <Link href={start}>
            {arrival
              ? zh
                ? "安排抵达"
                : "Plan my arrival"
              : items.length
                ? zh
                  ? "查看服务"
                  : "See services"
                : zh
                  ? "开始了解"
                  : "Get started"}
            <Icon name="arrow" size={18} />
          </Link>
        )}
      </div>
      {items.length > 0 && (
        <>
          <div className="mobile-heading">
            <h2>{zh ? "来华服务" : "Local services"}</h2>
            <Link href={base + "/services"}>{zh ? "查看全部" : "View all"} ›</Link>
          </div>
          <div className="mobile-choices">
            {items.map((item) => (
              <Link key={item.href} href={item.href}>
                <Mark name={item.icon} />
                {item.title}
              </Link>
            ))}
          </div>
        </>
      )}
      {open ? (
        <Link className="mobile-enquire" href={base + "/request"}>
          <span>{zh ? "行程咨询 · 无需登录" : "No account needed"}</span>
          <strong>{zh ? "告诉我们您的安排" : "Tell us about your trip"}</strong>
          <small>{zh ? "时间和费用需另行核实" : "Timing and fees are confirmed separately"}</small>
          <Icon name="arrow" size={34} />
        </Link>
      ) : (
        <ClosedEnquiry locale={locale} />
      )}
      {more.length > 0 && (
        <section className="mobile-explore">
          <h2>{zh ? "探索上海" : "Explore Shanghai"}</h2>
          {more.map((item) => (
            <Link key={item.href} href={item.href}>
              <Mark name={item.icon} />
              {item.title}
              <span aria-hidden="true">›</span>
            </Link>
          ))}
        </section>
      )}
    </div>
  );
}
