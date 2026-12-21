export function portalEpoch() {
  let generation = 0;
  return {
    begin: () => ++generation,
    invalidate: () => {
      generation++;
    },
    current: (token: number) => token === generation,
  };
}

// Only customer delivery intents belong to the departing account. Preserve other recovery slots.
export function retainCustomerDeliveries(customerID?: number, binding?: string) {
  const prefix = "hua.delivery.v1.customer.";
  const keep = prefix + customerID + "." + (binding ? binding + "." : "");
  try {
    const storage = window.sessionStorage;
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key?.startsWith(prefix) && (!customerID || !key.startsWith(keep))) {
        storage.removeItem(key);
        if (storage.getItem(key) !== null) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function scrollToOrders(target: HTMLElement | null) {
  if (!target || window.location.hash !== "#orders") return;
  // A successful confirmation remounts the order list alongside the receipt.
  if (target.closest("main")?.querySelector(".quote-success")) return;
  target.scrollIntoView({ block: "start" });
}
