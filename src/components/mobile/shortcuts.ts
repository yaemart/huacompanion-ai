import type { ContentBody } from "../../lib/content-model";
import { serviceSlugs } from "../../lib/routes";
import type { Shortcut } from "./MobilePublic";

const targets = [
  ["sh-arrival-assistance", "arrival"],
  ["sh-driving-assistance", "permit"],
  ["sh-car-rental-coordination", "transport"],
  ["hua-project-arrival-and-check-in", "arrival"],
  ["airport-pickup", "arrival"],
  ["arrival", "arrival"],
  ["transport", "transport"],
] as const;
export function categoryFor(item: ContentBody) {
  const slug = serviceSlugs.find((id) => item.contentKey === "service-" + id);
  if (slug) return slug;
  if (item.slug === "airport-pickup") return "transport";
  return serviceSlugs.includes(item.slug) ? item.slug : undefined;
}
export function shortcuts(contents: ContentBody[]): Shortcut[] {
  const choices = contents.filter((d) => d.kind === "service" || d.kind === "service-project");
  const result: Shortcut[] = [];
  const used = new Set<ContentBody>();
  function add(d: ContentBody, icon: string) {
    if (used.has(d) || result.length >= 3) return;
    used.add(d);
    const prefix = d.kind === "service" ? "services" : "services/projects";
    result.push({ title: d.title, icon, href: `/${d.locale}/${prefix}/${d.slug}` });
  }
  for (const [key, icon] of targets) {
    const item = choices.find((d) => d.contentKey === key || d.slug === key);
    if (item && !result.some((link) => link.icon === icon)) add(item, icon);
  }
  for (const item of choices) add(item, categoryFor(item) || "services");
  return result;
}
