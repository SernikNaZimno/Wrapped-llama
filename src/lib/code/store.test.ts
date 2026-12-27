import { beforeEach, expect, test, vi } from 'vitest';
import { ipc } from '../ipc';
import { ollama } from '../ollama.svelte';
import { prefs } from '../prefs.svelte';
import type { Model, Variant } from '../types';
import type { Incoming } from './peer';
import { CodeStore } from './store.svelte';
import type { Item, Update } from './transcript';

vi.mock('../ipc', () => ({
  ipc: Object.fromEntries(['connect', 'models', 'isFolder', 'qwenModel', 'qwenStart', 'qwenSend', 'variant'].map((name) => [name, vi.fn()])),
}));
const api = vi.mocked(ipc);

const model = (name: string, extra: Partial<Model> = {}): Model => ({
  name, parameterSize: '9B', quantization: 'Q4', size: 1, contextLength: 262144, vision: false, thinking: true, tools: true, ...extra,
});
const variant = (name: string, context: number): Variant => ({
  id: `wrapped-llama/${name}:${context / 1024}k`, model: name, context, vision: false,
});

interface Sent {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number };
}
type Reply = (params: Record<string, unknown>) => unknown;

/** Udaje proces Qwen Code: odpowiada na zapytania okna i wysyła zdarzenia, gdy chce tego test. */
class Agent {
  sent: Sent[] = [];
  emit!: (message: Incoming) => void;
  #sessions = 0;
  #turns: ((reply: object) => void)[] = [];
  replies: Record<string, Reply> = {
    initialize: () => ({ protocolVersion: 1 }),
    'session/new': () => ({ sessionId: `s${++this.#sessions}`, ...this.state() }),
    'session/load': () => this.state(),
    'session/prompt': () => new Promise((resolve) => this.#turns.push(resolve)),
    'session/list': () => ({ sessions: [] }),
    'session/set_model': () => ({}),
    'session/set_mode': () => null,
    'session/delete': () => ({}),
  };

  state = (modelId = 'wrapped-llama/qwen:32k(openai)', mode = 'auto') => ({
    models: { currentModelId: modelId }, modes: { currentModeId: mode },
  });

  receive(line: string) {
    const message = JSON.parse(line) as Sent;
    this.sent.push(message);
    const { id, method, params = {} } = message;
    if (id === undefined || !method) return;
    const reply = this.replies[method];
    if (!reply) throw new Error(`Test nie zna metody ${method}`);
    void Promise.resolve()
      .then(() => reply(params))
      .then(
        (result) => this.emit({ jsonrpc: '2.0', id, result }),
        (error: Error) => this.emit({ jsonrpc: '2.0', id, error: { code: -32603, message: error.message } }),
      );
  }

  update = (sessionId: string, update: Update) =>
    this.emit({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } });
  say = (sessionId: string, text: string) =>
    this.update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
  ask = (id: number, sessionId: string, options = ['proceed_once', 'cancel']) =>
    this.emit({
      jsonrpc: '2.0', id, method: 'session/request_permission',
      params: {
        sessionId,
        options: options.map((optionId) => ({ optionId, name: optionId, kind: 'allow_once' })),
        toolCall: { toolCallId: 't', title: 'Writing to a.txt', rawInput: { file_path: 'a.txt' }, _meta: { toolName: 'write_file' } },
      },
    });
  finish = (stopReason = 'end_turn') => this.#turns.shift()!({ stopReason });

  calls = (method: string) => this.sent.filter((message) => message.method === method).map((message) => message.params);
  answers = () => this.sent.filter((message) => !message.method).map(({ id, result, error }) => [id, result ?? error?.code]);
}

let agent: Agent;
/** Procesy w kolejności uruchamiania; pisze się zawsze do ostatniego. */
let agents: Agent[];
let store: CodeStore;
const until = (check: () => void) => vi.waitFor(check, { interval: 1 });
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
const texts = (items: Item[] | undefined) =>
  items?.map((item) => (item.type === 'tool' ? `[${item.name}]` : item.type === 'plan' ? '[plan]' : item.text));

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  Object.assign(prefs, { folder: '', codeModel: '', codeContext: 32768 });
  ollama.models = [model('gemma', { tools: false }), model('qwen'), model('mala', { contextLength: 8192 }), model('duza')];
  ollama.state = 'ready';
  api.connect.mockResolvedValue('1.0');
  api.models.mockImplementation(async () => ollama.models);
  agents = [];
  agent = new Agent();
  let next: Agent | null = agent;
  api.isFolder.mockResolvedValue(true);
  api.variant.mockImplementation(async (name, context) => variant(name, context).id);
  api.qwenStart.mockImplementation(async (_model, _context, contexts, onMessage) => {
    agent = next ?? new Agent();
    next = null;
    agent.emit = onMessage;
    agents.push(agent);
    return ollama.models.filter((item) => item.tools).flatMap((item) => contexts.map((context) => variant(item.name, context)));
  });
  api.qwenSend.mockImplementation(async (line) => agents.at(-1)!.receive(line));
  store = new CodeStore();
});

/** Otwiera folder i czeka, aż sesja będzie gotowa. */
async function opened(folder = 'C:\\A') {
  store.openFolder(folder);
  const session = store.active!;
  await until(() => expect(session.id).not.toBeNull());
  await until(() => expect(session.mode).not.toBe(''));
  return session;
}

test('nowe sesje zaczynają od modelu z ustawień Qwen Code, dopóki użytkownik nie wybierze innego', async () => {
  for (const [usual, first] of [['duza', 'duza'], ['mala', 'qwen'], ['gpt-w-chmurze', 'qwen'], [null, 'qwen']] as const) {
    api.qwenModel.mockResolvedValue(usual);
    await store.prepare();
    expect(store.model?.name, `w ustawieniach ${usual}`).toBe(first);
  }
  api.qwenModel.mockResolvedValue('duza');
  await store.prepare();
  prefs.codeModel = 'qwen';
  expect(store.model?.name).toBe('qwen');
});

test('otwarcie folderu uruchamia Qwen Code z modelem, który ma narzędzia i dość kontekstu', async () => {
  expect(store.models.map((item) => item.name)).toEqual(['qwen', 'duza']);
  store.openFolder('C:\\A');
  expect(store.phase).toBe('starting');
  await until(() => expect(store.active?.mode).toBe('auto'));
  expect(store.phase).toBe('ready');
  expect(api.qwenStart.mock.calls[0]!.slice(0, 3)).toEqual(['qwen', 32768, [24576, 32768, 65536, 131072, 262144]]);
  expect(agent.calls('session/new')).toEqual([{ cwd: 'C:\\A', mcpServers: [] }]);
  expect([store.folders, prefs.folder]).toEqual([['C:\\A'], 'C:\\A']);
});

test('polecenie widać od razu, a wysyła się po starcie', async () => {
  store.openFolder('C:\\A');
  const picture = { mime: 'image/png', data: 'AAAA' };
  store.send('Zrób to', [picture]);
  expect([texts(store.active!.items), store.active!.busy]).toEqual([['Zrób to'], true]);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  expect(agent.calls('session/prompt')[0]).toEqual({
    sessionId: 's1',
    prompt: [{ type: 'text', text: 'Zrób to' }, { type: 'image', mimeType: 'image/png', data: 'AAAA' }],
  });
  expect(store.sessions).toMatchObject([{ id: 's1', folder: 'C:\\A', title: 'Zrób to' }]);

  agent.say('s1', 'Gotowe');
  agent.finish();
  await until(() => expect(store.active!.busy).toBe(false));
  expect(texts(store.active!.items)).toEqual(['Zrób to', 'Gotowe']);
});

test('sesja znaleziona na dysku przed pierwszym poleceniem jest na liście tylko raz', async () => {
  agent.replies['session/list'] = () => ({ sessions: [{ sessionId: 's1', title: '(session)', updatedAt: '2026-01-01T00:00:00Z' }] });
  await opened();
  await until(() => expect(store.sessions).toHaveLength(1));
  store.send('Zrób to', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  expect(store.sessions).toMatchObject([{ id: 's1', title: 'Zrób to' }]);
});

test('odpowiedź trafia do swojej sesji, także gdy widać inną', async () => {
  const first = await opened('C:\\A');
  store.send('Pierwsze', []);
  const second = await opened('C:\\B');
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  agent.say('s1', 'odpowiedź');
  expect([texts(first.items), texts(second.items)]).toEqual([['Pierwsze', 'odpowiedź'], []]);
  expect([store.isBusy('s1'), store.isBusy('s2')]).toEqual([true, false]);
  agent.finish();
  await until(() => expect(store.isBusy('s1')).toBe(false));
  await store.open('s1');
  expect(store.active).toBe(first);
  expect(agent.calls('session/load')).toEqual([]); // ta sesja cały czas jest w pamięci
});

test('zgoda wraca do agenta z wybraną opcją i odpowiedziami', async () => {
  const session = await opened();
  store.send('Zmień', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  agent.update('s1', { sessionUpdate: 'tool_call', toolCallId: 't', status: 'pending', title: 'WriteFile' });
  agent.ask(7, 's1');
  agent.ask(8, 's1');
  expect(session.permissions.map((item) => item.id)).toEqual([7, 8]);
  expect(session.items.at(-1)).toMatchObject({ name: 'write_file', path: 'a.txt' }); // podgląd jest od razu w rozmowie
  store.answer(session.permissions[0]!, 'proceed_once');
  store.answer(session.permissions[0]!, 'proceed_once', { '0': 'Niebieski' });
  expect(session.permissions).toEqual([]);
  expect(agent.answers()).toEqual([
    [7, { outcome: { outcome: 'selected', optionId: 'proceed_once' } }],
    [8, { outcome: { outcome: 'selected', optionId: 'proceed_once' }, answers: { '0': 'Niebieski' } }],
  ]);
});

test('zatrzymanie przerywa turę i odrzuca czekające pytania', async () => {
  const session = await opened();
  store.send('Zmień', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  agent.ask(7, 's1');
  store.stop();
  expect(session.permissions).toEqual([]);
  expect(agent.calls('session/cancel')).toEqual([{ sessionId: 's1' }]);
  agent.ask(8, 's1'); // wysłane, zanim agent dowiedział się o zatrzymaniu
  expect(session.permissions).toEqual([]);
  expect(agent.answers()).toEqual([[7, { outcome: { outcome: 'cancelled' } }], [8, { outcome: { outcome: 'cancelled' } }]]);
  agent.finish('cancelled');
  await until(() => expect(session.busy).toBe(false));
  expect(texts(session.items)).toEqual(['Zmień', 'Zatrzymano']);
});

test('zatrzymanie przed startem niczego nie wysyła', async () => {
  store.openFolder('C:\\A');
  store.send('Zrób to', []);
  store.stop();
  expect([texts(store.active!.items), store.active!.busy]).toEqual([['Zrób to', 'Zatrzymano'], false]);
  await until(() => expect(store.active!.mode).toBe('auto'));
  await settled();
  expect(agent.calls('session/prompt')).toEqual([]);
});

test('polecenie uruchamia Ollamę zamkniętą w międzyczasie', async () => {
  const session = await opened();
  store.send('Pierwsze', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  agent.finish();
  await until(() => expect(session.busy).toBe(false));

  let wake!: (version: string) => void;
  api.connect.mockReturnValue(new Promise((resolve) => (wake = resolve)));
  store.send('Drugie', []);
  await settled();
  expect(agent.calls('session/prompt')).toHaveLength(1); // najpierw Ollama
  expect(ollama.state).toBe('ready'); // sprawdzanie działającej niczym nie miga
  wake('1.0');
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(2));
});

test('gdy Ollama nie wraca, rozmowa i pasek mówią o tym, a ponowienie próbuje jeszcze raz', async () => {
  const session = await opened();
  api.connect.mockRejectedValue('Ollama nie odpowiada.');
  store.send('Zrób to', []);
  await until(() => expect(session.busy).toBe(false));
  expect(texts(session.items)).toEqual(['Zrób to', 'Ollama nie odpowiada.']);
  expect([ollama.state, ollama.error]).toEqual(['failed', 'Ollama nie odpowiada.']);
  expect(agent.calls('session/prompt')).toEqual([]);

  api.connect.mockResolvedValue('1.0');
  store.send('Zrób to', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  expect(ollama.state).toBe('ready');
});

test('sesja otwarta w trakcie uruchamiania Ollamy czeka na modele', async () => {
  const { models } = ollama;
  localStorage.setItem('sesje', JSON.stringify([{ id: 'stara', folder: 'C:\\A', title: 'x', updatedAt: 1 }]));
  store = new CodeStore();
  ollama.models = [];
  api.models.mockResolvedValue(models);
  let wake!: (version: string) => void;
  api.connect.mockReturnValueOnce(new Promise((resolve) => (wake = resolve)));
  void ollama.connect();
  const opening = store.open('stara');
  await settled();
  expect(store.phase).not.toBe('failed');
  wake('1.0');
  await opening;
  expect([store.phase, store.active?.loaded]).toEqual(['ready', true]);
});

test('gdy Ollama nie rusza, panel nie zgłasza awarii Qwen Code, a sesję da się otworzyć później', async () => {
  localStorage.setItem('sesje', JSON.stringify([{ id: 'stara', folder: 'C:\\A', title: 'x', updatedAt: 1 }]));
  store = new CodeStore();
  api.connect.mockRejectedValue('Ollama nie odpowiada.');
  await expect(store.open('stara')).rejects.toThrow('Ollama nie odpowiada.');
  expect([store.phase, ollama.state]).toEqual(['off', 'failed']);

  api.connect.mockResolvedValue('1.0');
  await store.open('stara');
  expect([store.phase, store.active?.loaded]).toEqual(['ready', true]);
});

test('śmierć procesu kończy turę, a następne polecenie wznawia sesję bez powtórzeń', async () => {
  const session = await opened();
  store.send('Pierwsze', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  agent.ask(7, 's1');
  agent.emit({ closed: 'Proces zakończył się z kodem 1.' });
  await until(() => expect(session.busy).toBe(false));
  expect([store.phase, store.problem, session.permissions]).toEqual(['failed', 'Proces zakończył się z kodem 1.', []]);
  expect(texts(session.items)).toEqual(['Pierwsze', 'Qwen Code zakończyło pracę.']);

  store.send('Drugie', []);
  await until(() => expect(agents).toHaveLength(2));
  agent.replies['session/load'] = () => {
    agent.update('s1', { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Pierwsze' } });
    return agent.state();
  };
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  expect(agent.calls('session/load')).toEqual([{ sessionId: 's1', cwd: 'C:\\A', mcpServers: [] }]);
  expect([store.phase, store.problem]).toEqual(['ready', '']);
  agent.say('s1', 'Jestem');
  expect(texts(session.items)).toEqual(['Pierwsze', 'Qwen Code zakończyło pracę.', 'Drugie', 'Jestem']);
});

test('nieudany start mówi dlaczego i da się powtórzyć', async () => {
  api.qwenStart.mockRejectedValueOnce('Nie znaleziono Qwen Code.');
  store.openFolder('C:\\A');
  await until(() => expect(store.phase).toBe('failed'));
  expect(store.problem).toBe('Nie znaleziono Qwen Code.');
  await store.restart();
  expect([store.phase, store.problem, store.active!.id]).toEqual(['ready', '', 's1']);
});

test('po ponownym uruchomieniu spóźniony koniec starego procesu nie przeszkadza', async () => {
  const session = await opened();
  const old = agents[0]!;
  await store.restart();
  old.emit({ closed: 'Proces zakończył się z kodem 1.' });
  expect([store.phase, store.problem]).toEqual(['ready', '']);
  expect(agent.calls('session/load')).toEqual([]); // pusta sesja nie jest nigdzie zapisana
  expect(agent.calls('session/new')).toHaveLength(1);
  expect(store.active).toBe(session);
});

test('zapisana sesja pokazuje się w całości po wczytaniu, z własnym modelem i trybem', async () => {
  agent.replies['session/list'] = ({ cwd }) => ({
    sessions: cwd === 'C:\\A' ? [{ sessionId: 'dawna', title: 'Dawna', updatedAt: '2026-12-20T10:00:00Z' }] : [],
  });
  await opened();
  await until(() => expect(store.sessions).toHaveLength(1));
  agent.replies['session/load'] = async () => {
    agent.update('dawna', { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Pytanie' } });
    await settled();
    agent.update('dawna', {
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Odpowiedź' }, _meta: { usage: { inputTokens: 12000 } },
    });
    return agent.state('wrapped-llama/duza:64k(openai)', 'plan');
  };
  const loading = store.open('dawna');
  expect([store.active!.id, store.active!.loading, store.active!.items]).toEqual(['dawna', true, []]);
  await until(() => expect(agent.calls('session/load')).toHaveLength(1));
  expect(store.active!.items).toEqual([]);
  await loading;
  const session = store.active!;
  expect([texts(session.items), session.loading]).toEqual([['Pytanie', 'Odpowiedź'], false]);
  expect([session.model, session.context, session.mode, session.used]).toEqual(['duza', 65536, 'plan', 12000]);
  expect(agent.calls('session/set_model')).toEqual([]);
});

test('sesja z modelem spoza Ollamy dostaje model wybrany w oknie', async () => {
  await opened();
  store.sessions = [{ id: 'z-terminala', folder: 'C:\\A', title: 'Z terminala', updatedAt: 1 }];
  agent.replies['session/load'] = () => agent.state('model-z-chmury(openai)');
  await store.open('z-terminala');
  expect(store.active!.model).toBe('qwen');
  store.send('Dalej', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  expect(agent.calls('session/set_model')).toEqual([{ sessionId: 'z-terminala', modelId: 'wrapped-llama/qwen:32k(openai)' }]);
});

test('zmiana modelu obowiązuje od następnego polecenia, najpierw przygotowana w Ollamie', async () => {
  const session = await opened();
  await store.setModel('duza', 65536);
  expect([session.model, session.context, prefs.codeModel, prefs.codeContext]).toEqual(['duza', 65536, 'duza', 65536]);
  store.send('Zrób to', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  expect(api.variant.mock.calls).toEqual([['duza', 65536]]);
  expect(agent.calls('session/set_model')).toEqual([{ sessionId: 's1', modelId: 'wrapped-llama/duza:64k(openai)' }]);
  agent.finish();
  await until(() => expect(session.busy).toBe(false));

  const next = await opened('C:\\B'); // nowa sesja zaczyna od ostatnio wybranego modelu
  expect(next.model).toBe('duza');
  store.send('I to', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(2));
  expect(agent.calls('session/set_model').at(-1)).toEqual({ sessionId: next.id, modelId: 'wrapped-llama/duza:64k(openai)' });
  expect(api.variant.mock.calls).toHaveLength(1);
  expect(agents).toHaveLength(1);
});

test('model dodany w trakcie pracy uruchamia Qwen Code od nowa', async () => {
  await opened();
  ollama.models = [...ollama.models, model('swiezy')];
  await store.setModel('swiezy', 32768);
  expect(agents).toHaveLength(2);
  expect(api.qwenStart.mock.lastCall!.slice(0, 2)).toEqual(['swiezy', 32768]);
  expect(store.active!.model).toBe('swiezy');
});

test('w nieużytej sesji model i tryb czekają na pierwsze polecenie, bo ich zmiana zapisałaby pustą sesję', async () => {
  const session = await opened();
  await store.setModel('duza', 65536);
  await store.setMode('plan');
  await settled();
  expect([session.model, session.mode]).toEqual(['duza', 'plan']);
  expect(agent.sent.map(({ method }) => method)).toEqual(['initialize', 'session/list', 'session/new']);
  store.send('Zrób to', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  expect(agent.sent.slice(3).map(({ method }) => method)).toEqual(['session/set_model', 'session/set_mode', 'session/prompt']);
  expect(agent.calls('session/set_mode')).toEqual([{ sessionId: 's1', modeId: 'plan' }]);
});

test('tryb zmienia się od razu także w trakcie pracy i nadąża za agentem', async () => {
  const session = await opened();
  store.send('Zrób to', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  await store.setMode('yolo');
  expect(agent.calls('session/set_mode')).toEqual([{ sessionId: 's1', modeId: 'yolo' }]);
  expect(session.mode).toBe('yolo');
  agent.update('s1', { sessionUpdate: 'current_mode_update', currentModeId: 'default' });
  expect(session.mode).toBe('default');
  agent.finish();
  await until(() => expect(session.busy).toBe(false));
  store.send('I to', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(2));
  expect(agent.calls('session/set_mode')).toHaveLength(1);
});

test('tryb zmieniony w chwili wysyłania obowiązuje już dla tego polecenia', async () => {
  const session = await opened();
  await store.setMode('yolo');
  agent.replies['session/set_mode'] = ({ modeId }) => {
    if (modeId === 'yolo') void store.setMode('default');
    return {};
  };
  store.send('Zrób to', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  expect(agent.calls('session/set_mode').map((params) => params?.modeId)).toEqual(['yolo', 'default']);
  expect(session.mode).toBe('default');
});

test('tryb wybrany w nieużytej sesji przeżywa ponowne uruchomienie Qwen Code', async () => {
  const session = await opened();
  await store.setMode('plan');
  await store.restart();
  expect(session.mode).toBe('plan');
  store.send('Zrób to', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  expect(agent.calls('session/set_mode')).toEqual([{ sessionId: session.id, modeId: 'plan' }]);
});

test('lista zbiera sesje z ostatnich folderów, od najnowszej, i przeżywa ponowne uruchomienie', async () => {
  localStorage.setItem('foldery', JSON.stringify(['C:\\A', 'C:\\B']));
  store = new CodeStore();
  agent.replies['session/list'] = ({ cwd }) => {
    if (cwd === 'C:\\B') return { sessions: [{ sessionId: 'b', title: 'B', updatedAt: '2026-12-22T10:00:00Z' }] };
    return { sessions: [{ sessionId: 'a', title: 'A', updatedAt: '2026-12-21T10:00:00Z' }] };
  };
  await opened('C:\\A');
  await until(() => expect(store.sessions.map((item) => [item.id, item.folder])).toEqual([['b', 'C:\\B'], ['a', 'C:\\A']]));
  expect(new CodeStore().sessions.map((item) => item.title)).toEqual(['B', 'A']);
});

test('usunięcie sesji podaje jej folder i wraca do nowej', async () => {
  await opened();
  store.sessions = [
    { id: 'dawna', folder: 'C:\\B', title: 'Dawna', updatedAt: 2 },
    { id: 'inna', folder: 'C:\\B', title: 'Inna', updatedAt: 1 },
  ];
  await store.open('dawna');
  await store.remove('dawna');
  expect(agent.calls('session/delete')).toEqual([{ sessionId: 'dawna', _meta: { cwd: 'C:\\B' } }]);
  expect(store.sessions.map((item) => item.id)).toEqual(['inna']);
  expect([store.active!.folder, store.active!.items]).toEqual(['C:\\B', []]);
});

test('usunięcie pracującej sesji najpierw ją zatrzymuje', async () => {
  const session = await opened();
  store.send('Zmień', []);
  await until(() => expect(agent.calls('session/prompt')).toHaveLength(1));
  store.startNew(); // widać już inną
  const removed = store.remove(session.id!);
  await removed;
  const methods = agent.sent.map((message) => message.method);
  expect(methods.indexOf('session/cancel')).toBeGreaterThan(0);
  expect(methods.indexOf('session/cancel')).toBeLessThan(methods.indexOf('session/delete'));
});

test('nieużyta nowa sesja jest używana ponownie', async () => {
  const session = await opened();
  session.draft.text = 'zaczęte';
  store.startNew();
  expect(store.active).toBe(session);
  store.send('Zrób to', []);
  store.startNew();
  expect(store.active).not.toBe(session);
  await until(() => expect(agent.calls('session/new')).toHaveLength(2));
});

test('zmiana folderu przed pierwszym poleceniem nie gubi tego, co już napisane', async () => {
  const session = await opened('C:\\A');
  const picture = { mime: 'image/png', data: 'AAAA' };
  session.draft.text = 'Zaczęte polecenie';
  session.draft.images = [picture];
  store.openFolder('C:\\B');
  expect(store.active!.folder).toBe('C:\\B');
  expect([store.active!.draft.text, store.active!.draft.images]).toEqual(['Zaczęte polecenie', [picture]]);
});

test('folder, którego nie ma, nie dostaje sesji', async () => {
  api.isFolder.mockResolvedValue(false);
  store.openFolder('C:\\Nie ma');
  store.send('Zrób to', []);
  await until(() => expect(store.active!.busy).toBe(false));
  expect(texts(store.active!.items)).toEqual(['Zrób to', 'Folder C:\\Nie ma nie istnieje.']);
  expect(agent.calls('session/new')).toEqual([]);
  expect(store.phase).toBe('ready');
});

test('tura w tle zajmuje sesję, a nieznane pytania dostają odmowę', async () => {
  const session = await opened();
  agent.emit({ jsonrpc: '2.0', id: 5, method: '_qwencode/start_turn', params: { sessionId: 's1' } });
  expect([session.busy, store.isBusy('s1')]).toEqual([true, true]);
  agent.emit({ jsonrpc: '2.0', method: '_qwencode/end_turn', params: { sessionId: 's1', reason: 'end_turn' } });
  expect(session.busy).toBe(false);
  agent.emit({ jsonrpc: '2.0', id: 6, method: 'craft/drainMidTurnQueue', params: { sessionId: 's1' } });
  agent.ask(9, 'nieznana');
  expect(agent.answers()).toEqual([[5, -32601], [6, -32601], [9, { outcome: { outcome: 'cancelled' } }]]);
});

test('zbyt wiele obrazów zostaje w polu z wyjaśnieniem', async () => {
  const session = await opened();
  const picture = { mime: 'image/png', data: 'AAAA' };
  expect(() => store.send('Patrz', Array(5).fill(picture))).toThrow('najwyżej 4 obrazy');
  expect(session.items).toEqual([]);
});
