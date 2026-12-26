import { expect, test } from 'vitest';
import { blockedBrowserKey, shortcut } from './shortcuts';

const press = (key: string, modifiers: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key, ...modifiers });

test('skróty aplikacji', () => {
  expect(shortcut(press('n', { ctrlKey: true }))).toBe('new');
  expect(shortcut(press('N', { ctrlKey: true }))).toBe('new'); // włączony Caps Lock
  expect(shortcut(press('k', { ctrlKey: true }))).toBe('search');
  expect(shortcut(press('1', { ctrlKey: true }))).toBe('chat');
  expect(shortcut(press('2', { ctrlKey: true }))).toBe('code');
  expect(shortcut(press('Escape'))).toBe('stop');
});

test('polskie znaki z AltGr niczego nie uruchamiają', () => {
  // Windows zgłasza AltGr jako Ctrl+Alt.
  for (const key of ['ń', 'n', 'ł', 'k', '1', '2']) {
    expect(shortcut(press(key, { ctrlKey: true, altKey: true }))).toBeNull();
  }
  expect(blockedBrowserKey(press('r', { ctrlKey: true, altKey: true }))).toBe(false);
});

test('zwykłe pisanie i inne kombinacje to nie skróty', () => {
  expect(shortcut(press('n'))).toBeNull();
  expect(shortcut(press('n', { ctrlKey: true, shiftKey: true }))).toBeNull();
  expect(shortcut(press('n', { metaKey: true }))).toBeNull();
  expect(shortcut(press('c', { ctrlKey: true }))).toBeNull();
});

test('klawisze przeglądarki, które przeładowałyby okno albo je drukowały', () => {
  for (const event of [press('F5'), press('r', { ctrlKey: true }), press('R', { ctrlKey: true, shiftKey: true }), press('p', { ctrlKey: true })]) {
    expect(blockedBrowserKey(event)).toBe(true);
  }
  expect(blockedBrowserKey(press('f', { ctrlKey: true }))).toBe(false); // szukanie na stronie zostaje
  expect(blockedBrowserKey(press('r'))).toBe(false);
});
