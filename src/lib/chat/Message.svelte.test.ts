import { flushSync, mount, unmount } from 'svelte';
import { expect, test } from 'vitest';
import type { Message } from '../types';
import MessageView from './Message.svelte';

function shown(extra: Partial<Message>) {
  const message: Message = {
    id: 1, chatId: 1, role: 'assistant', content: 'Dawno temu', thinking: '', images: [], model: 'qwen',
    status: 'done', error: null, stats: null, createdAt: 0, ...extra,
  };
  const target = document.createElement('div');
  const component = mount(MessageView, { target, props: { message } });
  flushSync();
  const text = target.textContent!;
  void unmount(component);
  return text;
}

test('ucięta odpowiedź mówi, że jest ucięta i co pomoże', () => {
  const stats = { promptTokens: 3000, replyTokens: 1096, replyMs: 1000, context: 4096, cut: false };
  expect(shown({ stats })).not.toContain('urwała się');
  expect(shown({ stats: { ...stats, cut: true } })).toContain('Odpowiedź urwała się na limicie długości. Pomoże większy kontekst albo nowa rozmowa.');
});

test('gdy modelowi zabraknie pamięci, pod powodem jest rada', () => {
  const text = shown({ status: 'error', error: 'Ollama zgłosiła błąd: model is too large for system memory' });
  expect(text).toContain('model is too large for system memory\nGdy brakuje pamięci, pomaga mniejszy kontekst');
});
