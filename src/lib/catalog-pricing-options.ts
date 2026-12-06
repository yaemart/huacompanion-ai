const product = <T extends string>(category: "arrival" | "transport", actions: T[]) =>
  Object.freeze({ category, actions: Object.freeze(actions) });

export const serviceProductMap = Object.freeze({
  "sh-arrival-assistance": product("arrival", [
    "arrival-checklist",
    "arrival-coordination",
    "life-orientation",
  ]),
  "sh-driving-assistance": product("transport", [
    "driving-screening",
    "driving-materials",
    "driving-translation",
    "driving-booking",
    "driving-accompaniment",
  ]),
  "sh-car-rental-coordination": product("transport", [
    "rental-needs",
    "rental-terms",
    "rental-handover",
  ]),
});

export type ProductKey = keyof typeof serviceProductMap;
