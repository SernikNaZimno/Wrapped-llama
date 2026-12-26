import { expect, test } from 'vitest';
import { diffLines, type DiffLine } from './diff';

const SIGN = { same: ' ', add: '+', del: '-', gap: '…' };
const drawn = (lines: DiffLine[]) => lines.map(({ kind, text, number }) => `${number ?? ''}${SIGN[kind]}${text}`);
const file = (count: number, line = (i: number) => `linia ${i}`) =>
  Array.from({ length: count }, (_, i) => `${line(i + 1)}\n`).join('');

test('zmiana, dodanie i usunięcie widać razem z otoczeniem', () => {
  expect(drawn(diffLines('a\nb\nc\nd\n', 'a\nB\nc\nd\ne\n'))).toEqual(['1 a', '2-b', '2+B', '3 c', '4 d', '5+e']);
  expect(drawn(diffLines('a\nb\nc\n', 'a\nc\n'))).toEqual(['1 a', '2-b', '2 c']);
});

test('nowy plik to same dodane linie, a pusty nie ma żadnych', () => {
  expect(drawn(diffLines('', 'Ala\n\nKot'))).toEqual(['1+Ala', '2+', '3+Kot']);
  expect(diffLines('', '')).toEqual([]);
});

test('odległe zmiany dzieli przerwa', () => {
  const changed = file(20, (i) => (i === 2 || i === 18 ? `nowa ${i}` : `linia ${i}`));
  expect(drawn(diffLines(file(20), changed))).toEqual([
    '1 linia 1', '2-linia 2', '2+nowa 2', '3 linia 3', '4 linia 4', '5 linia 5',
    '…',
    '15 linia 15', '16 linia 16', '17 linia 17', '18-linia 18', '18+nowa 18', '19 linia 19', '20 linia 20',
  ]);
});

test('różne końce linii nie udają zmian', () => {
  expect(diffLines('a\r\nb\r\n', 'a\nb')).toEqual([]);
  expect(drawn(diffLines('a\r\nb\r\n', 'a\nB\n'))).toEqual(['1 a', '2-b', '2+B']);
});

test('duży plik porównuje się szybko, także napisany od nowa', () => {
  const old = file(20_000);
  const start = performance.now();
  const small = diffLines(old, old.replace('linia 9999\n', 'inna\n'));
  const rewritten = diffLines(old, file(20_000, (i) => `całkiem ${i}`));
  expect(performance.now() - start).toBeLessThan(400);
  expect(small.filter((line) => line.kind !== 'same')).toHaveLength(2);
  expect(rewritten.filter((line) => line.kind === 'add')).toHaveLength(20_000);
  expect(rewritten.at(-1)).toEqual({ kind: 'add', text: 'całkiem 20000', number: 20_000 });
});
