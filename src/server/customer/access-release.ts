/** Product writes stay unavailable until D1d completes its full acceptance gate. */
export function customerAccessReleased(): boolean {
  return false;
}
