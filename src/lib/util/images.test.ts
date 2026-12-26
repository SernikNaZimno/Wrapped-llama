import { expect, test } from 'vitest';
import { fit } from './images';

test('duży obraz mieści się w limicie i zachowuje proporcje', () => {
  expect(fit(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
  expect(fit(1000, 5000, 1600)).toEqual({ width: 320, height: 1600 });
});

test('małego obrazu nie powiększa, a bardzo wąski ma co najmniej piksel', () => {
  expect(fit(640, 480, 1600)).toEqual({ width: 640, height: 480 });
  expect(fit(10000, 2, 1600)).toEqual({ width: 1600, height: 1 });
});
