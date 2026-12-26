import type { Attachment } from '../types';

/** Zdarzenie `session/update` z protokołu ACP. Pól jest więcej; tu są te, z których korzystamy. */
export interface Update {
  sessionUpdate: string;
  content?: unknown;
  toolCallId?: string;
  status?: string;
  title?: string;
  kind?: string;
  rawInput?: unknown;
  rawOutput?: unknown;
  locations?: { path: string }[];
  entries?: PlanEntry[];
  used?: number;
  currentModeId?: string;
  _meta?: Record<string, unknown>;
}

export interface PlanEntry {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
}

export interface FileChange {
  path: string;
  oldText: string;
  newText: string;
}

export interface TextItem {
  type: 'user' | 'assistant' | 'thought';
  text: string;
  images?: Attachment[];
  /** Następna porcja tekstu należy już do nowego elementu. */
  closed?: boolean;
  /** Wpis w pliku sesji; wczytane części jednej wiadomości mają ten sam. */
  record?: string;
}

export interface ToolItem {
  type: 'tool';
  id: string;
  name: string;
  title: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'cancelled';
  input: Record<string, unknown>;
  path: string | null;
  diffs: FileChange[];
  output: string;
  exitCode: number | null;
  durationMs: number | null;
  /** Praca podagenta. */
  children: Item[];
}

export interface NoticeItem {
  type: 'notice';
  kind: 'stopped' | 'error' | 'info';
  text: string;
}

export type Item = TextItem | ToolItem | NoticeItem | { type: 'plan'; entries: PlanEntry[] };

/** Pola, które Qwen Code dokłada do protokołu. */
interface Meta {
  executionLifecycle?: { phase: string; outcome?: string; subagentId?: string };
  toolLifecycle?: { outcome?: string };
  promptCancelled?: unknown;
  parentToolCallId?: string;
  subagentProgress?: boolean;
  toolName?: string;
  durationMs?: number;
  source?: string;
  backgroundTask?: { description?: string; label?: string; status?: string };
  qwenDiscreteMessage?: boolean;
  'qwen.session.recordId'?: string;
}

const STATUSES: Record<string, ToolItem['status']> = {
  pending: 'pending', in_progress: 'running', completed: 'done', failed: 'failed',
};
const TASK_ENDINGS: Record<string, string> = { failed: 'zakończona błędem', cancelled: 'zatrzymana' };
const STOPPED: NoticeItem = { type: 'notice', kind: 'stopped', text: 'Zatrzymano' };
const ENDINGS: Record<string, NoticeItem> = {
  cancelled: STOPPED,
  max_tokens: { type: 'notice', kind: 'info', text: 'Odpowiedź urwała się na limicie długości' },
  max_turn_requests: { type: 'notice', kind: 'info', text: 'Agent zatrzymał się, bo zrobił już bardzo wiele kroków' },
  refusal: { type: 'notice', kind: 'info', text: 'Model odmówił odpowiedzi' },
};
/** Tak Qwen Code opisuje narzędzie, na które użytkownik się nie zgodził albo które przerwał. */
const CANCELLED = /^(\[Operation Cancelled\]|Tool "[^"]*" was cancell?ed)/;

/** Dopisuje zdarzenie do rozmowy. Zmienia `items` w miejscu, bo okno śledzi te obiekty. */
export function applyUpdate(items: Item[], update: Update) {
  const meta = (update._meta ?? {}) as Meta;
  switch (update.sessionUpdate) {
    case 'user_message_chunk':
      return addText(items, 'user', update, meta);
    case 'agent_message_chunk':
      return addText(items, 'assistant', update, meta);
    case 'agent_thought_chunk':
      return addText(items, 'thought', update, meta);
    case 'tool_call':
    case 'tool_call_update':
      return updateTool(items, update, meta);
    case 'plan':
      return updatePlan(items, update.entries ?? []);
  }
}

/** Zamyka turę: nic już nie pracuje, a nietypowe zakończenie dostaje wyjaśnienie. */
export function endTurn(items: Item[], { stopReason = '', error }: { stopReason?: string; error?: string }) {
  settle(items);
  const notice = error === undefined ? ENDINGS[stopReason] : { ...STOPPED, kind: 'error' as const, text: error };
  if (notice) items.push({ ...notice });
}

function settle(items: Item[]) {
  for (const item of items) {
    if (item.type !== 'tool') continue;
    if (isOpen(item)) item.status = 'cancelled';
    settle(item.children);
  }
}

const isOpen = (tool: ToolItem) => tool.status === 'pending' || tool.status === 'running';

function addText(items: Item[], type: TextItem['type'], update: Update, meta: Meta) {
  if (meta.executionLifecycle) return followRequest(items, meta.executionLifecycle);
  if (meta.promptCancelled) return void items.push({ ...STOPPED });
  if (meta.source === 'background_notification' || meta.source === 'background_task_completed') {
    return addTaskEnding(items, meta.backgroundTask ?? {});
  }
  const target = placeFor(items, meta);
  const text = textOf([{ type: 'content', content: update.content }]);
  if (!target || !text) return;
  const record = meta['qwen.session.recordId'];
  const last = target.at(-1);
  if (last?.type === type && !last.closed && last.record === record) last.text += text;
  else target.push({ type, text, record, closed: meta.qwenDiscreteMessage });
}

/** Granice zapytań do modelu: każde pisze od nowego akapitu, a tekst nieudanego znika, bo zaraz będzie następna próba. */
function followRequest(items: Item[], { phase, outcome, subagentId }: NonNullable<Meta['executionLifecycle']>) {
  if (subagentId) return;
  if (phase === 'started') {
    const last = items.at(-1);
    if (last?.type === 'assistant' || last?.type === 'thought') last.closed = true;
  } else if (outcome === 'error') {
    while (isUnfinished(items.at(-1))) items.pop();
  }
}

function isUnfinished(item: Item | undefined) {
  if (item?.type === 'tool') return item.status === 'pending';
  return (item?.type === 'assistant' || item?.type === 'thought') && !item.closed;
}

function addTaskEnding(items: Item[], { description = '', label, status = '' }: NonNullable<Meta['backgroundTask']>) {
  const name = label ?? description.replace(/^[\w-]+: /, '');
  const text = `Praca w tle „${name}” ${TASK_ENDINGS[status] ?? 'zakończona'}`;
  // Odtwarzana sesja mówi o tym dwa razy.
  const last = items.at(-1);
  if (last?.type !== 'notice' || last.text !== text) items.push({ type: 'notice', kind: 'info', text });
}

function updatePlan(items: Item[], entries: PlanEntry[]) {
  const last = items.at(-1);
  if (last?.type === 'plan') last.entries = entries;
  else items.push({ type: 'plan', entries });
}

function updateTool(items: Item[], update: Update, meta: Meta) {
  const id = update.toolCallId;
  if (!id) return;
  const created = update.sessionUpdate === 'tool_call';
  let tool = findTool(items, id);
  if (created && (!tool || !isOpen(tool))) {
    const target = placeFor(items, meta);
    target?.push({
      type: 'tool', id, name: '', title: '', status: 'pending', input: {}, path: null,
      diffs: [], output: '', exitCode: null, durationMs: null, children: [],
    });
    // Odczytane z listy, bo dopiero tam okno zaczyna śledzić obiekt.
    tool = target?.at(-1) as ToolItem | undefined;
  }
  if (!tool) return;

  if (meta.toolName) tool.name = meta.toolName;
  if (update.title) tool.title = update.title;
  if (meta.durationMs !== undefined) tool.durationMs = meta.durationMs;
  const input = update.rawInput as ToolItem['input'] | undefined;
  if (input && Object.keys(input).length > 0) tool.input = input;
  const path = update.locations?.[0]?.path ?? tool.input.file_path;
  if (typeof path === 'string') tool.path = path;

  // Postęp podagenta powtarza to, co widać w jego własnych krokach.
  const content = Array.isArray(update.content) && !meta.subagentProgress ? (update.content as Content[]) : [];
  const diffs = content.filter((part) => part.type === 'diff');
  if (diffs.length > 0) {
    tool.diffs = diffs.map(({ path = '', oldText, newText }) => ({ path, oldText: oldText ?? '', newText: newText ?? '' }));
  }
  const text = textOf(content);
  const shell = update.rawOutput as { type?: string; output?: string; exitCode?: number | null; outcome?: string } | undefined;
  if (shell?.type === 'shell_result') {
    tool.output = plain(shell.output ?? '');
    tool.exitCode = shell.exitCode ?? null;
  } else if (text && !CANCELLED.test(text)) {
    tool.output = plain(text);
  }

  // Odrzuconą zmianę wczytana sesja podaje jako nieudaną, ale z podglądem zamiast błędu.
  const refused = update.status === 'failed' && (CANCELLED.test(text) || (diffs.length > 0 && !text));
  const cancelled = [meta.toolLifecycle?.outcome, shell?.outcome].includes('cancelled');
  if (refused || cancelled) tool.status = 'cancelled';
  else if (update.status && tool.status !== 'cancelled') tool.status = STATUSES[update.status] ?? tool.status;
}

/** Miejsce na zdarzenie: rozmowa albo kroki podagenta, od którego pochodzi. */
const placeFor = (items: Item[], { parentToolCallId }: Meta): Item[] | undefined =>
  parentToolCallId === undefined ? items : findTool(items, parentToolCallId)?.children;

function findTool(items: Item[], id: string): ToolItem | undefined {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!;
    if (item.type !== 'tool') continue;
    const found = item.id === id ? item : findTool(item.children, id);
    if (found) return found;
  }
}

interface Content {
  type: string;
  path?: string;
  oldText?: string | null;
  newText?: string;
  content?: unknown;
}

const textOf = (content: Content[]) =>
  content.map((part) => (part.content as { text?: string } | undefined)?.text ?? '').filter(Boolean).join('\n');

/** Tekst bez kolorów terminala. */
const plain = (text: string) => text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replaceAll('\r\n', '\n');
