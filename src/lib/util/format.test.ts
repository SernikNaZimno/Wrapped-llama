import { expect, test } from 'vitest';
import { clip, formatDuration, formatSize, formatTokens, shortModel, speed, withAdvice } from './format';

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
  expect(speed({ promptTokens: 1, replyTokens: 61, replyMs: 2000, context: 1, cut: false })).toBe('30,5 tok/s');
  expect(speed({ promptTokens: 1, replyTokens: 0, replyMs: 0, context: 1, cut: false })).toBeNull();
});

test('czas trwania', () => {
  expect([40, 400, 9_960, 12_300, 60_000, 80_400, 3_725_000].map(formatDuration)).toEqual([
    '0,1 s', '0,4 s', '10 s', '12 s', '1 min', '1 min 20 s', '62 min 5 s',
  ]);
});

test('początek długiego tekstu', () => {
  expect(clip('a\nb\nc', 2)).toBe('a\nb');
  expect(clip('a\nb', 2)).toBe('a\nb');
  expect(clip('a\nb\n', 2)).toBe('a\nb');
  expect(clip('x'.repeat(5000), 2)).toHaveLength(500);
});

test('przy braku pamięci błąd mówi, co pomoże', () => {
  for (const error of [
    'Ollama zgłosiła błąd: model is too large for system memory',
    'Ollama zgłosiła błąd: model runner has unexpectedly stopped, this may be due to resource limitations or an internal error',
    'Qwen Code zgłosiło błąd: 500 CUDA out of memory',
  ]) expect(withAdvice(error)).toBe(`${error}\nGdy brakuje pamięci, pomaga mniejszy kontekst albo mniejszy model.`);
  const other = 'Ollama zgłosiła błąd: model "lama" not found';
  expect(withAdvice(other)).toBe(other);
});
