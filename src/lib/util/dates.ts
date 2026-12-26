export interface Group<T> {
  /** Gdy sama etykieta może się powtórzyć. */
  key?: string;
  label: string;
  items: T[];
}

/** Etykieta grupy i liczba dni wstecz, od której się zaczyna. */
const GROUPS: [string, number][] = [
  ['Dzisiaj', 0],
  ['Wczoraj', 1],
  ['Ostatnie 7 dni', 7],
  ['Ostatnie 30 dni', 30],
  ['Starsze', Infinity],
];

/** Dzieli listę według daty, zachowując kolejność. Puste grupy pomija. */
export function groupByDate<T extends { updatedAt: number }>(items: T[], now = Date.now()): Group<T>[] {
  const today = new Date(now);
  // Liczone w dniach kalendarza, bo przy zmianie czasu doba nie ma 24 godzin.
  const midnight = (daysAgo: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysAgo).getTime();
  const groups = GROUPS.map(([label, days]) => ({
    label,
    from: days === Infinity ? -Infinity : midnight(days),
    items: [] as T[],
  }));
  for (const item of items) groups.find((group) => item.updatedAt >= group.from)!.items.push(item);
  return groups.filter((group) => group.items.length > 0).map(({ label, items }) => ({ label, items }));
}
