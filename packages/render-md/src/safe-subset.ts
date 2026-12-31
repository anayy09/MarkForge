/**
 * Picks as many of `count` changes as can be made together while `safe` holds.
 *
 * All at once when that works, which is nearly always, and by halving when it does not, so the
 * cost follows the number of changes that must be refused and not the number there are. Repeated
 * while that finds more, since a change can become safe once another has been made.
 */
export function largestSafeSet(count: number, safe: (chosen: ReadonlySet<number>) => boolean): Set<number> {
  const chosen = new Set<number>();
  const take = (items: number[]): void => {
    if (items.length === 0) return;
    for (const i of items) chosen.add(i);
    if (safe(chosen)) return;
    for (const i of items) chosen.delete(i);
    if (items.length === 1) return;
    const middle = items.length >> 1;
    take(items.slice(0, middle));
    take(items.slice(middle));
  };
  let left = Array.from({ length: count }, (_, i) => i);
  for (let before = -1; chosen.size > before && left.length > 0; left = left.filter((i) => !chosen.has(i))) {
    before = chosen.size;
    take(left);
  }
  return chosen;
}
