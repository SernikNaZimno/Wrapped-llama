import { flushSync, mount, unmount } from 'svelte';
import { expect, test } from 'vitest';
import Transcript from './Transcript.svelte';

test('gdy modelowi zabraknie pamięci, pod powodem jest rada', () => {
  const text = 'Qwen Code zgłosiło błąd: 500 model is too large for system memory';
  const target = document.createElement('div');
  const component = mount(Transcript, { target, props: { items: [{ type: 'notice', kind: 'error', text }], folder: 'C:\\A', asking: [] } });
  flushSync();
  expect(target.textContent).toContain(`${text}\nGdy brakuje pamięci, pomaga mniejszy kontekst`);
  void unmount(component);
});
