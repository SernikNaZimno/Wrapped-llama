import { beforeEach, expect, test, vi } from 'vitest';
import { ipc } from '../ipc';
import type { ChatEvent, ChatSummary, Message, Started } from '../types';
import { ChatStore } from './store.svelte';

vi.mock('../ipc', () => ({
  ipc: Object.fromEntries(
    ['chats', 'messages', 'rename', 'remove', 'stop', 'send', 'retry'].map((name) => [name, vi.fn()]),
  ),
}));
const api = vi.mocked(ipc);
const OPTIONS = { think: null, context: 16384 };

const chat = (id: number, extra: Partial<ChatSummary> = {}): ChatSummary => ({
  id, title: `czat ${id}`, model: 'qwen', updatedAt: id, ...extra,
});
const message = (chatId: number, extra: Partial<Message> = {}): Message => ({
  id: 1, chatId, role: 'assistant', content: '', thinking: '', images: [], model: 'qwen',
  status: 'done', error: null, stats: null, createdAt: 0, ...extra,
});
const started = (id: number, content = 'pytanie'): Started => ({
  chat: chat(id),
  messages: [message(id, { id: 1, role: 'user', content }), message(id, { id: 2, status: 'streaming' })],
});
const delta = (content: string, thinking = ''): ChatEvent => ({ type: 'delta', content, thinking });
const texts = (store: ChatStore) => store.active?.messages.map((item) => item.content);

/** Wstrzymuje odpowiedź Rusta, żeby test sam ustalał kolejność zdarzeń. */
function hold<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => ([resolve, reject] = [yes, no]));
  return { promise, resolve, reject };
}

let saved: ChatSummary[];
beforeEach(() => {
  vi.resetAllMocks();
  saved = [chat(2), chat(1)];
  api.chats.mockImplementation(async () => saved);
  api.messages.mockImplementation(async (id) => [message(id, { content: `treść ${id}` })]);
  api.remove.mockResolvedValue();
  api.rename.mockResolvedValue();
  api.stop.mockResolvedValue();
});

test('nowy czat pokazuje się po wysłaniu i trafia na listę', async () => {
  const store = new ChatStore();
  api.send.mockResolvedValue(started(3));
  saved = [chat(3), ...saved];
  await store.send('qwen', 'pytanie', [], OPTIONS);
  expect([store.active?.id, store.active?.busy, texts(store)]).toEqual([3, true, ['pytanie', '']]);
  expect(store.chats.map((item) => item.id)).toEqual([3, 2, 1]);
  expect(api.send.mock.calls[0]![0]).toMatchObject({ chatId: null, model: 'qwen', content: 'pytanie' });
});

test('tekst, który przyszedł przed potwierdzeniem wysłania, nie ginie', async () => {
  const store = new ChatStore();
  const reply = hold<Started>();
  api.send.mockReturnValue(reply.promise);
  const sending = store.send('qwen', 'pytanie', [], OPTIONS);
  const emit = api.send.mock.calls[0]![1];
  emit(delta('Dzień '));
  emit(delta('dobry', 'myśl'));
  reply.resolve(started(3));
  await sending;
  emit(delta('!'));
  expect(store.active?.messages[1]).toMatchObject({ content: 'Dzień dobry!', thinking: 'myśl', status: 'streaming' });

  emit({ type: 'end', replies: [message(3, { id: 2, content: 'Dzień dobry!', status: 'done' })] });
  expect(store.active?.busy).toBe(false);
});

test('odpowiedź pisze się dalej w tle, a powrót do czatu pokazuje całość', async () => {
  const store = new ChatStore();
  api.send.mockResolvedValue(started(3));
  await store.send('qwen', 'pytanie', [], OPTIONS);
  const emit = api.send.mock.calls[0]![1];
  emit(delta('pierwsza '));

  await store.open(1);
  emit(delta('druga'));
  expect(texts(store)).toEqual(['treść 1']);
  expect([store.isBusy(3), store.isBusy(1)]).toEqual([true, false]);

  await store.open(3);
  expect(texts(store)).toEqual(['pytanie', 'pierwsza druga']);

  await store.open(1);
  emit({ type: 'end', replies: [message(3, { id: 2, content: 'pierwsza druga.' })] });
  expect(store.isBusy(3)).toBe(false);
  await store.open(3);
  expect(api.messages).toHaveBeenLastCalledWith(3); // skończony czat pochodzi już z bazy
});

test('przejście do innego czatu w chwili wysyłania nie cofa widoku', async () => {
  const store = new ChatStore();
  const reply = hold<Started>();
  api.send.mockReturnValue(reply.promise);
  const sending = store.send('qwen', 'pytanie', [], OPTIONS);
  await store.open(1);
  reply.resolve(started(3));
  await sending;
  expect(store.active?.id).toBe(1);
  expect(store.isBusy(3)).toBe(true);
});

test('przy szybkim przełączaniu liczy się ostatni wybór', async () => {
  const store = new ChatStore();
  const slow = hold<Message[]>();
  api.messages.mockReturnValueOnce(slow.promise);
  const first = store.open(1);
  await store.open(2);
  slow.resolve([message(1, { content: 'spóźniona' })]);
  await first;
  expect([store.active?.id, texts(store)]).toEqual([2, ['treść 2']]);
});

test('nieudane wysłanie zgłasza błąd i nie zmienia rozmowy', async () => {
  const store = new ChatStore();
  await store.open(1);
  api.send.mockRejectedValue('Ten czat jeszcze odpowiada.');
  await expect(store.send('qwen', 'pytanie', [], OPTIONS)).rejects.toBe('Ten czat jeszcze odpowiada.');
  expect(texts(store)).toEqual(['treść 1']);
  expect(store.active?.busy).toBe(false);
});

test('ponowienie zastępuje ostatnią odpowiedź', async () => {
  const store = new ChatStore();
  api.messages.mockResolvedValue([
    message(1, { id: 1, role: 'user', content: 'pytanie' }),
    message(1, { id: 2, content: 'zła', status: 'error', error: 'brak pamięci' }),
  ]);
  await store.open(1);
  api.retry.mockResolvedValue({ chat: chat(1), messages: [message(1, { id: 3, status: 'streaming' })] });
  await store.retry('gemma', OPTIONS);
  api.retry.mock.calls[0]![3](delta('dobra'));
  expect(api.retry.mock.calls[0]!.slice(0, 3)).toEqual([1, 'gemma', OPTIONS]);
  expect(store.active?.messages.map((item) => [item.id, item.content])).toEqual([[1, 'pytanie'], [3, 'dobra']]);
});

test('gotowa odpowiedź wraca, gdy nowa się nie udała', async () => {
  const store = new ChatStore();
  const question = message(1, { id: 1, role: 'user', content: 'pytanie' });
  const old = message(1, { id: 2, content: 'stara' });
  const shown = () => store.active?.messages.map(({ id, status }) => `${id} ${status}`);
  const retry = async (id: number) => {
    api.retry.mockResolvedValueOnce({ chat: chat(1), messages: [message(1, { id, status: 'streaming' })] });
    await store.retry('gemma', OPTIONS);
    return api.retry.mock.lastCall![3];
  };
  api.messages.mockResolvedValue([question, old]);
  await store.open(1);

  let emit = await retry(3);
  expect(shown()).toEqual(['1 done', '3 streaming']);
  emit({ type: 'end', replies: [old, message(1, { id: 3, status: 'error', error: 'brak pamięci' })] });
  expect(shown()).toEqual(['1 done', '2 done', '3 error']);
  expect(store.active?.busy).toBe(false);

  emit = await retry(4);
  expect(shown()).toEqual(['1 done', '4 streaming']);
  emit({ type: 'end', replies: [old] }); // zatrzymana przed pierwszym słowem
  expect(shown()).toEqual(['1 done', '2 done']);
});

test('usunięcie otwartego czatu wraca do nowego, a innego nie rusza widoku', async () => {
  const store = new ChatStore();
  await store.open(1);
  await store.remove(2);
  expect(store.active?.id).toBe(1);
  await store.remove(1);
  expect(store.active).toBeNull();
  expect(api.remove.mock.calls).toEqual([[2], [1]]);
});

test('szukanie pokazuje wyniki dla ostatnio wpisanego tekstu', async () => {
  const store = new ChatStore();
  const slow = hold<ChatSummary[]>();
  api.chats.mockReturnValueOnce(slow.promise);
  const first = store.search('la');
  api.chats.mockResolvedValueOnce([chat(9)]);
  await store.search('lama');
  slow.resolve([chat(8)]);
  await first;
  expect(store.chats.map((item) => item.id)).toEqual([9]);
  expect(api.chats).toHaveBeenLastCalledWith('lama');
});

test('szkic wiadomości zostaje przy swoim czacie', async () => {
  const store = new ChatStore();
  store.draft.text = 'do nowego';
  await store.open(1);
  expect(store.draft.text).toBe('');
  store.draft.text = 'do pierwszego';
  store.startNew();
  expect(store.draft.text).toBe('do nowego');
  await store.open(1);
  expect(store.draft.text).toBe('do pierwszego');
});
