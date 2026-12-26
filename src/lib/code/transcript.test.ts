import { expect, test } from 'vitest';
import subagentRecording from './fixtures/podagent.jsonl?raw';
import sessionRecording from './fixtures/sesja.jsonl?raw';
import { applyUpdate, endTurn, type Item, type ToolItem, type Update } from './transcript';

// Nagrania prawdziwego Qwen Code: najpierw sesja na żywo, a po znaku `load` ta sama odtworzona.
interface Row {
  prompt?: string;
  update?: Update;
  permission?: object;
  end?: string;
  failed?: string;
  load?: true;
}

function play(recording: string): { live: Item[]; loaded: Item[] } {
  const live: Item[] = [];
  const loaded: Item[] = [];
  let items = live;
  for (const line of recording.trim().split('\n')) {
    const { prompt, update, permission, end, failed, load } = JSON.parse(line) as Row;
    if (load) items = loaded;
    if (prompt) items.push({ type: 'user', text: prompt, images: [] });
    if (update) applyUpdate(items, update);
    if (permission) applyUpdate(items, { sessionUpdate: 'tool_call_update', ...permission });
    if (end) endTurn(items, { stopReason: end });
    if (failed) endTurn(items, { error: failed });
  }
  return { live, loaded };
}

const layout = (items: Item[]) =>
  items.map((item) => {
    if (item.type === 'tool') return `${item.name} ${item.status}${item.diffs.length > 0 ? ' +zmiana' : ''}`;
    if (item.type === 'plan') return `plan ${item.entries.map((entry) => entry.status).join(' ')}`;
    if (item.type === 'notice') return `(${item.kind}) ${item.text}`;
    return `${item.type}: ${item.text}`.slice(0, 60);
  });
const tool = (items: Item[], id: string) =>
  items.find((item): item is ToolItem => item.type === 'tool' && item.id === id)!;
const text = (value: string, extra: object = {}): Update => ({
  sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: value }, ...extra,
});

const session = play(sessionRecording);
const subagent = play(subagentRecording);

test('nagrana sesja układa się w rozmowę', () => {
  expect(layout(session.live)).toEqual([
    'user: Utwórz plik nowy.txt',
    'write_file done +zmiana',
    'assistant: Plik jest **gotowy**.',
    'user: Uruchom komendę echo',
    'run_shell_command done',
    'assistant: Komenda wykonana.',
    'user: Lista zadań proszę',
    'assistant: Mam listę zadań.',
    'user: Pomyśl chwilę',
    'thought: Najpierw sprawdzam, o co chodzi.',
    'assistant: Wynik to `42`.',
    'user: Wyślij podagenta',
    'agent done',
    'assistant: Podagent skończył.',
    '(info) Praca w tle „Czytanie pliku” zakończona',
    'assistant: Podagent skończył.',
    'user: Zmień plik stary.txt',
    'read_file done',
    'edit cancelled +zmiana',
    'user: Zapytaj mnie o kolor',
    'ask_user_question done',
    'assistant: Dziękuję za odpowiedź.',
    'user: Zapytaj mnie jeszcze raz',
    'ask_user_question cancelled',
    'user: Przygotuj plan zmian',
    'exit_plan_mode done',
    'assistant: Plan przyjęty.',
    'user: Pisz powoli',
    'assistant: słowo1 słowo2 słowo3 słowo4 słowo5 słowo6 słowo7 ',
    '(stopped) Zatrzymano',
    'user: Utwórz plik jeszcze raz',
    'write_file cancelled +zmiana',
    '(stopped) Zatrzymano',
    'user: Przeczytaj plik',
    'read_file done',
    'assistant: W pliku są trzy linie.',
    'user: Awaria proszę',
    '(error) terminated (cause: UND_ERR_SOCKET: other side closed)',
  ]);
});

test('odtworzona sesja wygląda tak samo jak na żywo', () => {
  // Błędu Qwen Code nie zapisuje, więc po wczytaniu zostaje samo pytanie.
  expect(layout(session.loaded)).toEqual(layout(session.live).slice(0, -1));
  expect(layout(subagent.loaded)).toEqual(layout(subagent.live));
});

test('narzędzie zbiera to, co przyszło w kolejnych zdarzeniach', () => {
  expect(tool(session.live, 'call_6')).toMatchObject({
    name: 'write_file',
    status: 'done',
    path: 'C:\\Projekty\\Zażółć gęślą jaźń\\nowy.txt',
    diffs: [{ path: 'C:\\Projekty\\Zażółć gęślą jaźń\\nowy.txt', oldText: '', newText: 'Ala ma kota\nKot ma Alę\n' }],
  });
  expect(tool(session.live, 'call_8')).toMatchObject({
    input: { command: 'echo hej z komendy', description: 'Wypisz tekst' },
    output: 'hej z komendy',
    exitCode: 0,
    durationMs: 548,
  });
  expect(tool(session.live, 'call_19').output).toBe('linia pierwsza\nlinia druga\nlinia trzecia\n');
});

test('praca podagenta zostaje przy nim i nie miesza się z odpowiedzią', () => {
  expect(layout(subagent.live)).toEqual([
    'user: Lista zadań',
    'plan completed in_progress',
    'assistant: Mam listę zadań.',
    'user: Podagent od razu',
    'agent done',
    'assistant: Podagent odpowiedział.',
    'user: Pomyśl o obrazie',
    'thought: Najpierw sprawdzam, o co chodzi.',
    'assistant: Wynik to `42`.',
  ]);
  const agent = tool(subagent.live, 'call_4');
  expect(layout(agent.children)).toEqual(['read_file done', 'assistant: W pliku są trzy linie.']);
  expect(agent.output).toBe('W pliku są trzy linie.');
});

test('porcje tekstu łączą się, a puste nic nie dodają', () => {
  const items: Item[] = [];
  applyUpdate(items, text(''));
  expect(items).toEqual([]);
  for (const part of ['Dzień ', '', 'dobry']) applyUpdate(items, text(part));
  expect(layout(items)).toEqual(['assistant: Dzień dobry']);
});

test('kolejne zapytanie do modelu zaczyna nowy akapit, a nieudane znika', () => {
  const lifecycle = (extra: object) => text('', { _meta: { executionLifecycle: { kind: 'request', ...extra } } });
  const items: Item[] = [];
  applyUpdate(items, lifecycle({ phase: 'started' }));
  applyUpdate(items, text('Pierwsza.'));
  applyUpdate(items, lifecycle({ phase: 'ended', outcome: 'success' }));
  applyUpdate(items, lifecycle({ phase: 'started' }));
  applyUpdate(items, text('Urwa'));
  applyUpdate(items, { sessionUpdate: 'tool_call', toolCallId: 'x', status: 'pending', title: 'Edit' });
  applyUpdate(items, lifecycle({ phase: 'ended', outcome: 'error', subagentId: 'podagent' }));
  expect(items).toHaveLength(3); // błąd podagenta w tle nie dotyczy tej odpowiedzi
  applyUpdate(items, lifecycle({ phase: 'ended', outcome: 'error' }));
  applyUpdate(items, lifecycle({ phase: 'started' }));
  applyUpdate(items, text('Druga.'));
  expect(layout(items)).toEqual(['assistant: Pierwsza.', 'assistant: Druga.']);
});

test('dwa pytania pod rząd zostają osobno, a części jednego razem', () => {
  const question = (value: string, record: string): Update => ({
    sessionUpdate: 'user_message_chunk', content: { type: 'text', text: value }, _meta: { 'qwen.session.recordId': record },
  });
  const items: Item[] = [];
  applyUpdate(items, question('Pierwsze', 'a'));
  applyUpdate(items, question('Drugie, ', 'b'));
  applyUpdate(items, question('dłuższe', 'b'));
  expect(layout(items)).toEqual(['user: Pierwsze', 'user: Drugie, dłuższe']);
});

test('koniec tury zamyka narzędzia, które nie dostały wyniku', () => {
  const items: Item[] = [];
  applyUpdate(items, { sessionUpdate: 'tool_call', toolCallId: 'a', status: 'in_progress', title: 'Agent', _meta: { toolName: 'agent' } });
  applyUpdate(items, {
    sessionUpdate: 'tool_call', toolCallId: 'b', status: 'pending', title: 'Shell',
    _meta: { toolName: 'run_shell_command', parentToolCallId: 'a' },
  });
  endTurn(items, { stopReason: 'end_turn' });
  expect(layout(items)).toEqual(['agent cancelled']);
  expect(layout(tool(items, 'a').children)).toEqual(['run_shell_command cancelled']);
});

test('urwana albo odrzucona odpowiedź mówi dlaczego', () => {
  const notice = (stopReason: string) => {
    const items: Item[] = [];
    endTurn(items, { stopReason });
    return layout(items);
  };
  expect(notice('end_turn')).toEqual([]);
  expect(notice('max_tokens')).toEqual(['(info) Odpowiedź urwała się na limicie długości']);
  expect(notice('refusal')).toEqual(['(info) Model odmówił odpowiedzi']);
});

test('kolory z terminala nie trafiają do wyniku', () => {
  const items: Item[] = [];
  applyUpdate(items, { sessionUpdate: 'tool_call', toolCallId: 'a', status: 'in_progress', title: 'Shell' });
  applyUpdate(items, {
    sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'failed',
    rawOutput: { type: 'shell_result', output: '\u001b[31mbłąd\u001b[0m\r\nkoniec', exitCode: 2 },
  });
  expect(tool(items, 'a')).toMatchObject({ status: 'failed', output: 'błąd\nkoniec', exitCode: 2 });
});

test('komenda przerwana przez użytkownika nie jest błędem', () => {
  const items: Item[] = [];
  applyUpdate(items, { sessionUpdate: 'tool_call', toolCallId: 'a', status: 'in_progress', title: 'Shell' });
  applyUpdate(items, {
    sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'failed',
    rawOutput: { type: 'shell_result', output: 'krok 1', exitCode: 1, outcome: 'cancelled' },
  });
  expect(tool(items, 'a')).toMatchObject({ status: 'cancelled', output: 'krok 1' });
});

test('nieznane i uszkodzone zdarzenia niczego nie psują', () => {
  const items: Item[] = [];
  for (const update of [
    { sessionUpdate: 'cos_nowego' },
    { sessionUpdate: 'tool_call_update', toolCallId: 'nieznane', status: 'completed' },
    { sessionUpdate: 'agent_message_chunk' },
    text('obcy', { _meta: { parentToolCallId: 'nieznane' } }),
  ]) applyUpdate(items, update);
  expect(items).toEqual([]);
});
