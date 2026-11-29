/** An old panel may finish after its parent has moved to a different resource. */
export async function readIfCurrent<T>(
  read: () => Promise<T>,
  current: () => boolean,
  success: (value: T) => void,
  failure: (error: unknown) => void,
) {
  try {
    const value = await read();
    if (current()) success(value);
  } catch (error) {
    if (current()) failure(error);
  }
}
