/**
 * Picks as many of `count` changes as can be made together while `safe` holds.
 *
 * All at once when that works, which is nearly always; then a kind at a time; then by halving,
 * repeated while that finds more, since a change can become safe once another has been made.
 *
 * `checks` caps how often `safe` is asked, because the halving costs most exactly where most
 * changes must be refused, and a document can be made of nothing else. What is left when it
 * runs out is not made, which is always allowed.
 */
export function largestSafeSet(
  count: number,
  safe: (chosen: ReadonlySet<number>) => boolean,
  options: { checks?: number; kindOf?: (i: number) => string; /** Kinds made together or not at all. */ whole?: string } = {},
): Set<number> {
  const chosen = new Set<number>();
  let checks = options.checks ?? 200;
  const all = (items: number[]): boolean => {
    if (items.length === 0) return true;
    if (checks-- <= 0) return false;
    for (const i of items) chosen.add(i);
    if (safe(chosen)) return true;
    for (const i of items) chosen.delete(i);
    return false;
  };
  const halve = (items: number[]): void => {
    if (checks <= 0 || all(items) || items.length === 1) return;
    const middle = items.length >> 1;
    halve(items.slice(0, middle));
    halve(items.slice(middle));
  };
  let left = Array.from({ length: count }, (_, i) => i);
  if (all(left)) return chosen;
  const { kindOf } = options;
  if (kindOf) for (const kind of new Set(left.map(kindOf))) all(left.filter((i) => kindOf(i) === kind));
  left = left.filter((i) => !chosen.has(i) && !(kindOf && options.whole?.includes(kindOf(i))));
  for (let before = -1; chosen.size > before && left.length > 0; left = left.filter((i) => !chosen.has(i))) {
    before = chosen.size;
    halve(left);
  }
  return chosen;
}
