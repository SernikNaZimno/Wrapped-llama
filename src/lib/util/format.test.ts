import { expect, test } from 'vitest';
import { formatSize, formatTokens, shortModel, speed } from './format';

test('nazwa modelu bez przestrzeni nazw i bez „latest”', () => {
  expect(shortModel('huihui_ai/qwen3.5-abliterated:latest')).toBe('qwen3.5-abliterated');
  expect(shortModel('qwen3.5:9b-q4_K_M')).toBe('qwen3.5:9b-q4_K_M');
});

test('rozmiary i liczby po polsku', () => {
  expect(formatSize(6_550_825_550)).toBe('6,6 GB');
  expect(formatSize(815_000_000)).toBe('815 MB');
  expect(formatTokens(16384)).toBe('16k');
  expect(formatTokens(24576)).toBe('24k');
  expect(formatTokens(262144)).toBe('256k');
});

test('szybkość odpowiedzi', () => {
  expect(speed({ promptTokens: 1, replyTokens: 61, replyMs: 2000, context: 1 })).toBe('30,5 tok/s');
  expect(speed({ promptTokens: 1, replyTokens: 0, replyMs: 0, context: 1 })).toBeNull();
});
