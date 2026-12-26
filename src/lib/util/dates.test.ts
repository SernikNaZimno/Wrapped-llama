import { expect, test } from 'vitest';
import { groupByDate } from './dates';

const at = (...parts: [number, number, number, number?, number?, number?]) => new Date(...parts).getTime();
const labels = (now: number, times: number[]) =>
  groupByDate(times.map((updatedAt) => ({ updatedAt })), now).map((group) => [group.label, group.items.length]);

test('grupy zmieniają się dokładnie o północy', () => {
  const now = at(2026, 11, 26, 0, 5);
  expect(
    labels(now, [
      at(2026, 11, 26, 0, 0, 0),
      at(2026, 11, 25, 23, 59, 59),
      at(2026, 11, 25, 0, 0, 0),
      at(2026, 11, 24, 23, 59, 59),
      at(2026, 11, 19, 0, 0, 0),
      at(2026, 11, 18, 23, 59, 59),
      at(2026, 10, 26, 0, 0, 0),
      at(2026, 10, 25, 23, 59, 59),
    ]),
  ).toEqual([
    ['Dzisiaj', 1],
    ['Wczoraj', 2],
    ['Ostatnie 7 dni', 2],
    ['Ostatnie 30 dni', 2],
    ['Starsze', 1],
  ]);
});

test('dzień zmiany czasu nadal jest jednym dniem', () => {
  expect(labels(at(2026, 2, 29, 23, 30), [at(2026, 2, 29, 0, 0), at(2026, 2, 28, 0, 0)])).toEqual([
    ['Dzisiaj', 1],
    ['Wczoraj', 1],
  ]);
});

test('zachowuje kolejność, pomija puste grupy, a czas z przyszłości to dzisiaj', () => {
  const now = at(2026, 11, 26, 12);
  const items = [{ id: 'a', updatedAt: now + 5000 }, { id: 'b', updatedAt: now - 1000 }, { id: 'c', updatedAt: 0 }];
  const groups = groupByDate(items, now);
  expect(groups.map((group) => group.items.map((item) => item.id))).toEqual([['a', 'b'], ['c']]);
  expect(groupByDate([], now)).toEqual([]);
});
