/**
 * Maps `items` with an async function while keeping at most `concurrency`
 * promises in flight at once. Preserves input order in the returned array.
 */
export async function parallelMap<T, R>(
  items: T[],
  fn: (item: T, index: number) => Promise<R>,
  concurrency = 5,
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const worker = async () => {
    while (true) {
      const idx = nextIndex;
      if (idx >= items.length) return;
      nextIndex += 1;
      results[idx] = await fn(items[idx], idx);
    }
  };

  await Promise.all(Array.from({ length: limit }, worker));
  return results;
}
