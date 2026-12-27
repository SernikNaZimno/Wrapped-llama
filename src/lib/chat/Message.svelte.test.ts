import { flushSync, mount, unmount } from 'svelte';
import { expect, test } from 'vitest';
import type { Message, Stats } from '../types';
import MessageView from './Message.svelte';

function shown(stats: Stats) {
  const message: Message = {
    id: 1, chatId: 1, role: 'assistant', content: 'Dawno temu', thinking: '', images: [], model: 'qwen',
    status: 'done', error: null, stats, createdAt: 0,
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
  expect(shown(stats)).not.toContain('urwała się');
  expect(shown({ ...stats, cut: true })).toContain('Odpowiedź urwała się na limicie długości. Pomoże większy kontekst albo nowa rozmowa.');
});
