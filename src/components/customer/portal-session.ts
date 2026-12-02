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
export function portalAuthLease() {
  let pending = false;
  return {
    pending: () => pending,
    acquire: () => {
      if (pending) return false;
      pending = true;
      return true;
    },
    release: () => {
      pending = false;
    },
  };
}
