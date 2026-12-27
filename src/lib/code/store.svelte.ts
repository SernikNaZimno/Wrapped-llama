import { SvelteMap } from 'svelte/reactivity';
import { Draft } from '../chat/store.svelte';
import { ipc } from '../ipc';
import { ollama } from '../ollama.svelte';
import { prefs } from '../prefs.svelte';
import type { Attachment, Model, Variant } from '../types';
import { errorText } from '../ui/notices.svelte';
import { Peer } from './peer';
import { applyUpdate, endTurn, type Item, type ToolItem, type Update } from './transcript';

/** Same instrukcje Qwen Code to ok. 11 tys. tokenów, więc mniejszy kontekst nie ma sensu. */
const CONTEXTS = [24576, 32768, 65536, 131072, 262144];
/** Ograniczenia Qwen Code: obrazy w jednym poleceniu i sesje na jednej stronie listy. */
const MAX_IMAGES = 4;
const MAX_LISTED = 100;
const MAX_FOLDERS = 10;
const START_LIMIT = 60_000;

export interface SessionInfo {
  id: string;
  folder: string;
  title: string;
  updatedAt: number;
}

export interface Question {
  question: string;
  header: string;
  options: { label: string; description: string }[];
  multiSelect: boolean;
}

/** Pytanie agenta, na które czeka: zgoda na narzędzie albo pytania do użytkownika. */
export interface Permission {
  id: number | string;
  tool: ToolItem;
  options: { optionId: string; name: string; kind: string }[];
  questions: Question[];
}

/** Trwająca odpowiedź na polecenie użytkownika. */
interface Turn {
  startedAt: number;
  sent: boolean;
  stopped: boolean;
}

interface SessionState {
  sessionId: string;
  models: { currentModelId: string };
  modes: { currentModeId: string };
}

const CANCELLED = { outcome: { outcome: 'cancelled' } };
const modelId = (variant: Variant) => `${variant.id}(openai)`;

export class Session {
  items = $state<Item[]>([]);
  permissions = $state.raw<Permission[]>([]);
  turn = $state.raw<Turn | null>(null);
  /** Agent pracuje sam z siebie, np. po zakończeniu podagenta. */
  background = $state(false);
  loading = $state(false);
  /** Wybór użytkownika, a zanim coś wybierze, tryb podany przez Qwen Code. */
  mode = $state('');
  /** Wybór użytkownika; w Qwen Code obowiązuje od następnego polecenia. */
  model = $state('');
  context = $state(0);
  /** Zajęta część kontekstu w tokenach. */
  used = $state(0);
  id = $state.raw<string | null>(null);
  /** Model i tryb, które Qwen Code ma w tej sesji naprawdę. */
  current = { model: '', mode: '' };
  /** Qwen Code ma ją na dysku, więc po ponownym uruchomieniu da się ją wczytać. */
  saved: boolean;
  /** Dawniejsze wiadomości są już w `items`. */
  loaded = $state(false);
  /** Tu trafia odtwarzana historia, żeby pokazać się naraz. */
  replay: Item[] | null = null;

  constructor(
    readonly folder: string,
    id: string | null = null,
    readonly draft = new Draft(),
  ) {
    this.id = id;
    this.saved = id !== null;
    this.loaded = !this.saved;
  }

  get busy() {
    return this.turn !== null || this.background;
  }

  receive(update: Update) {
    if (update.sessionUpdate === 'usage_update') {
      this.used = update.used ?? this.used;
    } else if (update.sessionUpdate === 'current_mode_update') {
      this.mode = this.current.mode = update.currentModeId ?? this.mode;
    } else {
      // Odtwarzana sesja podaje zużycie tylko przy odpowiedziach.
      const usage = this.replay && (update._meta?.usage as { inputTokens?: number } | undefined);
      if (usage?.inputTokens) this.used = usage.inputTokens;
      applyUpdate(this.replay ?? this.items, update);
    }
  }

  finish(turn: Turn, outcome: { stopReason?: string; error?: string }) {
    if (this.turn !== turn) return;
    this.turn = null;
    this.permissions = [];
    endTurn(this.items, outcome);
  }
}

export class CodeStore {
  phase = $state<'off' | 'starting' | 'ready' | 'failed'>('off');
  /** Dlaczego Qwen Code nie działa. */
  problem = $state('');
  /** Sesje z ostatnich folderów, od najnowszej. Zapamiętane, żeby były widoczne przed startem Qwen Code. */
  sessions = $state.raw(stored<SessionInfo>('sesje'));
  folders = $state.raw(stored<string>('foldery'));
  active = $state.raw<Session | null>(null);

  /** Modele, z którymi agent sobie poradzi. */
  models = $derived(ollama.models.filter((model) => model.tools && contextsOf(model).length > 0));
  /** Model z ustawień Qwen Code. */
  #usual = $state<string | null>(null);
  /** Model i kontekst dla nowych sesji. */
  model = $derived(
    this.models.find((model) => model.name === prefs.codeModel) ??
      this.models.find((model) => model.name === this.#usual) ??
      this.models[0] ??
      null,
  );
  context = $derived(closestContext(this.model, prefs.codeContext));

  /** Sesje, które są w pamięci okna. */
  #open = new SvelteMap<string, Session>();
  /** Nowa sesja, w której jeszcze nic nie napisano. */
  #unused: Session | null = null;

  // Bieżący proces i to, co o nim wiadomo.
  #peer: Peer | null = null;
  #connection: Promise<Peer> | null = null;
  #links = new Map<Session, Promise<Peer>>();
  #variants: Variant[] = [];
  /** Warianty, które na pewno są w Ollamie. */
  #prepared = new Set<string>();

  isBusy(id: string) {
    return this.#open.get(id)?.busy ?? false;
  }

  /** Agent czeka na decyzję użytkownika. */
  isWaiting(id: string) {
    return (this.#open.get(id)?.permissions.length ?? 0) > 0;
  }

  /** Do wywołania przed pierwszą sesją: sprawdza, od którego modelu zacząć. */
  async prepare() {
    this.#usual = await ipc.qwenModel();
  }

  openFolder(folder: string) {
    this.folders = [folder, ...this.folders.filter((other) => other !== folder)].slice(0, MAX_FOLDERS);
    store('foldery', this.folders);
    prefs.folder = folder;
    this.startNew();
  }

  /** Nowa sesja w ostatnim folderze. Zakłada się od razu, żeby pierwsze polecenie nie czekało. */
  startNew() {
    const { folder } = prefs;
    if (!folder) {
      this.active = null;
      return;
    }
    let session = this.#unused?.items.length === 0 ? this.#unused : null;
    if (session?.folder !== folder) session = new Session(folder, null, session?.draft);
    this.#unused = session;
    session.model = this.model?.name ?? '';
    session.context = this.context;
    this.active = session;
    // O kłopotach ze startem mówi `problem`, a o reszcie pierwsze polecenie.
    this.#attach(session).catch(() => {});
  }

  async open(id: string) {
    let session = this.#open.get(id);
    if (!session) {
      const info = this.sessions.find((item) => item.id === id);
      if (!info) return;
      session = new Session(info.folder, id);
      this.#open.set(id, session);
    }
    this.active = session;
    prefs.folder = session.folder;
    session.loading = !session.loaded;
    try {
      await this.#attach(session);
    } finally {
      session.loading = false;
    }
  }

  send(text: string, images: Attachment[]) {
    const session = this.active;
    if (!session || session.busy) return;
    if (images.length > MAX_IMAGES) throw new Error(`Qwen Code przyjmuje najwyżej ${MAX_IMAGES} obrazy naraz.`);
    session.items.push({ type: 'user', text, images });
    void this.#run(session, text, images);
  }

  stop() {
    if (this.active) this.#stop(this.active);
  }

  #stop(session: Session) {
    if (!session.busy) return;
    const { turn } = session;
    if (turn && !turn.sent) return session.finish(turn, { stopReason: 'cancelled' });
    if (turn) turn.stopped = true;
    session.background = false;
    this.#peer?.notify('session/cancel', { sessionId: session.id });
    for (const { id } of session.permissions) this.#peer?.respond(id, CANCELLED);
    session.permissions = [];
  }

  /** `answers` to odpowiedzi na pytania agenta, pod numerami pytań. */
  answer(permission: Permission, optionId: string, answers?: Record<string, string>) {
    const session = this.active;
    if (!session?.permissions.includes(permission)) return;
    session.permissions = session.permissions.filter((other) => other !== permission);
    this.#peer?.respond(permission.id, { outcome: { outcome: 'selected', optionId }, ...(answers && { answers }) });
  }

  async setMode(mode: string) {
    const session = this.active;
    if (!session) return;
    session.mode = mode;
    // W zaczętej sesji od razu, żeby zmiana dotyczyła także trwającej pracy.
    if (session.saved) await this.#applyMode(await this.#attach(session), session);
  }

  async setModel(name: string, context: number) {
    prefs.codeModel = name;
    prefs.codeContext = context;
    const session = this.active;
    if (!session) return;
    session.model = name;
    session.context = context;
    if (this.phase === 'ready' && !this.#variant(session)) {
      // Model doszedł do Ollamy już po starcie, a listę modeli Qwen Code czyta tylko na początku.
      if ([...this.#open.values()].some((other) => other.busy)) {
        throw new Error('Ten model będzie dostępny, gdy agent skończy pracę.');
      }
      return this.restart();
    }
  }

  async rename(id: string, title: string) {
    const peer = await this.#connect();
    await peer.request('renameSession', { sessionId: id, title, cwd: this.#folderOf(id) });
    this.#list(this.sessions.map((item) => (item.id === id ? { ...item, title } : item)));
  }

  async remove(id: string) {
    const session = this.#open.get(id);
    if (session) this.#stop(session);
    const peer = await this.#connect();
    await peer.request('session/delete', { sessionId: id, _meta: { cwd: this.#folderOf(id) } });
    this.#open.delete(id);
    if (session) this.#links.delete(session);
    this.#list(this.sessions.filter((item) => item.id !== id));
    if (session && this.active === session) this.startNew();
  }

  async restart() {
    this.#disconnect();
    await (this.active ? this.#attach(this.active) : this.#connect());
  }

  #folderOf(id: string) {
    return this.sessions.find((item) => item.id === id)?.folder;
  }

  #list(sessions: SessionInfo[]) {
    this.sessions = sessions.toSorted((a, b) => b.updatedAt - a.updatedAt);
    store('sesje', this.sessions);
  }

  async #refresh(folder: string) {
    const listed = await this.#peer?.request<{ sessions: { sessionId: string; title: string; updatedAt: string }[] }>(
      'session/list', { cwd: folder, _meta: { size: MAX_LISTED } },
    );
    if (!listed) return;
    const found = listed.sessions.map(({ sessionId, title, updatedAt }) => ({
      id: sessionId, folder, title: title === '(session)' ? 'Bez nazwy' : title, updatedAt: Date.parse(updatedAt),
    }));
    // Sesja, która dopiero zaczęła pierwszą odpowiedź, mogła jeszcze nie trafić na dysk.
    const others = this.sessions.filter(
      (item) => item.folder !== folder || (this.isBusy(item.id) && !found.some(({ id }) => id === item.id)),
    );
    this.#list([...others, ...found]);
  }

  async #run(session: Session, text: string, images: Attachment[]) {
    const turn: Turn = { startedAt: Date.now(), sent: false, stopped: false };
    session.turn = turn;
    try {
      await ollama.wake();
      const peer = await this.#attach(session);
      // Dopiero teraz, bo każda taka zmiana zapisuje sesję na dysku, nawet jeszcze pustą.
      await this.#applyModel(peer, session);
      await this.#applyMode(peer, session);
      if (session.turn !== turn) return; // zatrzymane przed wysłaniem
      turn.sent = true;
      if (!session.saved) {
        session.saved = true;
        // Lista mogła już znaleźć tę sesję na dysku, jeszcze bez nazwy.
        const others = this.sessions.filter(({ id }) => id !== session.id);
        this.#list([{ id: session.id!, folder: session.folder, title: text, updatedAt: turn.startedAt }, ...others]);
      }
      const prompt = [
        { type: 'text', text },
        ...images.map(({ mime, data }) => ({ type: 'image', mimeType: mime, data })),
      ];
      session.finish(turn, await peer.request('session/prompt', { sessionId: session.id, prompt }));
    } catch (error) {
      session.finish(turn, turn.stopped ? { stopReason: 'cancelled' } : { error: errorText(error) });
    }
    this.#refresh(session.folder).catch(() => {});
  }

  /** Podłącza sesję do działającego procesu, a gdy go nie ma, najpierw go uruchamia. */
  #attach(session: Session): Promise<Peer> {
    const links = this.#links;
    let link = links.get(session);
    if (!link) {
      link = this.#link(session);
      links.set(session, link);
      link.catch(() => links.delete(session));
    }
    return link;
  }

  async #link(session: Session): Promise<Peer> {
    const peer = await this.#connect();
    if (!(await ipc.isFolder(session.folder))) throw new Error(`Folder ${session.folder} nie istnieje.`);
    const place = { cwd: session.folder, mcpServers: [] };
    let state: SessionState;
    if (session.saved) {
      const replay: Item[] = (session.replay = []);
      try {
        state = await peer.request<SessionState>('session/load', { sessionId: session.id, ...place });
      } finally {
        session.replay = null;
      }
      if (!session.loaded) {
        endTurn(replay, {});
        session.items = [...replay, ...session.items];
        session.loaded = true;
      }
    } else {
      state = await peer.request<SessionState>('session/new', place);
      if (session.id) this.#open.delete(session.id);
      session.id = state.sessionId;
      this.#open.set(session.id, session);
    }
    session.current = { model: state.models.currentModelId, mode: state.modes.currentModeId };
    if (!session.model) {
      const variant = this.#variants.find((item) => modelId(item) === session.current.model);
      session.model = variant?.model ?? this.model!.name;
      session.context = variant?.context ?? this.context;
    }
    session.mode ||= session.current.mode;
    return peer;
  }

  #variant({ model, context }: Session) {
    return this.#variants.find((variant) => variant.model === model && variant.context === context);
  }

  async #applyModel(peer: Peer, session: Session) {
    const variant = this.#variant(session);
    if (!variant) throw new Error(`Qwen Code nie ma modelu ${session.model}. Wybierz inny.`);
    if (!this.#prepared.has(variant.id)) {
      await ipc.variant(variant.model, variant.context);
      this.#prepared.add(variant.id);
    }
    const model = modelId(variant);
    if (session.current.model === model) return;
    await peer.request('session/set_model', { sessionId: session.id, modelId: model });
    session.current.model = model;
  }

  async #applyMode(peer: Peer, session: Session) {
    // W pętli, bo użytkownik może zmienić zdanie, zanim Qwen Code odpowie.
    while (session.current.mode !== session.mode) {
      const { mode } = session;
      await peer.request('session/set_mode', { sessionId: session.id, modeId: mode });
      session.current.mode = mode;
    }
  }

  #connect(): Promise<Peer> {
    return (this.#connection ??= this.#start());
  }

  async #start(): Promise<Peer> {
    this.phase = 'starting';
    this.problem = '';
    const peer: Peer = new Peer(ipc.qwenSend, {
      notification: (method, params) => this.#notified(method, params as Notified),
      request: (id, method, params) => this.#asked(peer, id, method, params as Asked),
      closed: (reason) => this.#failed(peer, reason),
    });
    this.#peer = peer;
    try {
      await ollama.wake();
      if (!this.model) throw new Error('W Ollamie nie ma modelu, który obsługuje narzędzia.');
      const { name } = this.model;
      const { context } = this;
      this.#variants = await ipc.qwenStart(name, context, CONTEXTS, (message) => peer.receive(message));
      this.#prepared = new Set(
        this.#variants.filter((variant) => variant.model === name && variant.context === context).map(({ id }) => id),
      );
      await withLimit(
        peer.request('initialize', {
          protocolVersion: 1,
          clientInfo: { name: 'wrapped-llama', version: '1' },
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } },
        }),
      );
    } catch (error) {
      this.#failed(peer, errorText(error));
      throw error;
    }
    if (this.#peer === peer) {
      this.phase = 'ready';
      for (const folder of this.folders) this.#refresh(folder).catch(() => {});
    }
    return peer;
  }

  #failed(peer: Peer, reason: string) {
    if (this.#peer !== peer) return; // tego procesu już nie używamy
    this.#disconnect();
    // O niedziałającej Ollamie mówi już osobny komunikat, a Qwen Code ruszy przy następnej próbie.
    this.phase = ollama.state === 'failed' ? 'off' : 'failed';
    this.problem = reason;
  }

  /** Zapomina o procesie. Sesje zostają w oknie i podłączą się do następnego. */
  #disconnect() {
    this.#peer = null;
    this.#connection = null;
    this.#links = new Map();
    for (const session of this.#open.values()) {
      session.permissions = [];
      session.background = false;
    }
  }

  #notified(method: string, { sessionId, update, reason }: Notified) {
    const session = this.#open.get(sessionId);
    if (!session) return;
    if (method === 'session/update') {
      session.receive(update);
    } else if (method === '_qwencode/start_turn') {
      session.background = true;
    } else if (method === '_qwencode/end_turn') {
      session.background = false;
      if (!session.turn) endTurn(session.items, { stopReason: reason });
      this.#refresh(session.folder).catch(() => {});
    }
  }

  #asked(peer: Peer, id: number | string, method: string, { sessionId, toolCall, options }: Asked) {
    const session = this.#open.get(sessionId);
    if (method !== 'session/request_permission') {
      if (session && method === '_qwencode/start_turn') session.background = true;
      // Tych rozszerzeń nie obsługujemy; Qwen Code radzi sobie wtedy bez nich.
      return peer.refuse(id, method);
    }
    if (!session || session.turn?.stopped) return peer.respond(id, CANCELLED);
    applyUpdate(session.items, { ...toolCall, sessionUpdate: 'tool_call_update' });
    const preview: Item[] = [];
    applyUpdate(preview, { ...toolCall, sessionUpdate: 'tool_call' });
    const questions = (toolCall._meta?.qwenQuestions ?? []) as Question[];
    session.permissions = [...session.permissions, { id, options, questions, tool: preview[0] as ToolItem }];
  }
}

interface Notified {
  sessionId: string;
  update: Update;
  reason?: string;
}
interface Asked {
  sessionId: string;
  toolCall: Update;
  options: Permission['options'];
}

/** Konteksty do wyboru. Model o nieznanym limicie dostaje wszystkie. */
export const contextsOf = ({ contextLength }: Model) =>
  CONTEXTS.filter((context) => contextLength === 0 || context <= contextLength);

const closestContext = (model: Model | null, wanted: number) =>
  model ? (contextsOf(model).findLast((context) => context <= wanted) ?? contextsOf(model)[0]!) : wanted;

function withLimit<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Qwen Code nie odpowiada.')), START_LIMIT);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

function stored<T>(key: string): T[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

const store = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
