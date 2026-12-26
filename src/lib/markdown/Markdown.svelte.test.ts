import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import Markdown from './Markdown.svelte';
import { renderBlock } from './render';

vi.mock('./render', async (original) => {
  const actual = await original<typeof import('./render')>();
  return { ...actual, renderBlock: vi.fn(actual.renderBlock) };
});

const PARAGRAPHS = Array.from({ length: 30 }, (_, i) => `akapit ${i}`);
const target = document.createElement('div');
let component: object;

// Klamry są potrzebne: zwróconą funkcję Vitest wywołałby po teście jako sprzątanie.
beforeEach(() => {
  vi.mocked(renderBlock).mockClear();
});
afterEach(() => unmount(component));

test('w trakcie pisania od nowa powstaje tylko końcówka odpowiedzi', () => {
  const props = $state({ text: '', live: true });
  component = mount(Markdown, { target, props });
  for (let count = 1; count <= PARAGRAPHS.length; count++) {
    props.text = PARAGRAPHS.slice(0, count).join('\n\n');
    flushSync();
  }
  expect(target.querySelectorAll('p')).toHaveLength(PARAGRAPHS.length);
  expect(vi.mocked(renderBlock).mock.calls.length).toBeLessThanOrEqual(2 * PARAGRAPHS.length);
});

test('koniec pisania nie rusza gotowych akapitów, więc zaznaczenie w nich zostaje', () => {
  const props = $state({ text: PARAGRAPHS.join('\n\n'), live: true });
  component = mount(Markdown, { target, props });
  const first = target.querySelector('p');
  props.live = false;
  flushSync();
  expect(target.querySelector('p')).toBe(first);
});

test('gotowa wiadomość jest czytana raz', () => {
  component = mount(Markdown, { target, props: { text: PARAGRAPHS.join('\n\n') } });
  expect(target.querySelectorAll('p')).toHaveLength(PARAGRAPHS.length);
  expect(renderBlock).toHaveBeenCalledOnce();
});
