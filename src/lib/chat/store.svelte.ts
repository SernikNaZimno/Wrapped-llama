import { SvelteMap } from 'svelte/reactivity';
import { ipc } from '../ipc';
import type { Attachment, ChatEvent, ChatOptions, ChatSummary, Message, Started } from '../types';

/** Wiadomość zaczęta, ale jeszcze nie wysłana. */
export class Draft {
  text = $state('');
  images = $state.raw<Attachment[]>([]);

  clear() {
    this.text = '';
    this.images = [];
  }
}

export class Conversation {
  messages = $state<Message[]>([]);
  /** Model dla następnej wiadomości. */
  model = $state<string | null>(null);

  constructor(
    readonly id: number,
    messages: Message[],
  ) {
    this.messages = messages;
    this.model = messages.findLast((message) => message.model)?.model ?? null;
  }

  get busy() {
    return this.messages.at(-1)?.status === 'streaming';
  }

  apply(event: ChatEvent) {
    if (event.type === 'end') {
      // Zwykle jest jedna. Po nieudanej próbie wraca też poprzednia, bo nic jej nie zastąpiło.
      this.messages.splice(-1, 1, ...event.replies);
      return;
    }
    const reply = this.messages.at(-1)!;
    reply.content += event.content;
    reply.thinking += event.thinking;
  }
}

export class ChatStore {
  chats = $state.raw<ChatSummary[]>([]);
  /** Otwarta rozmowa; `null` to nowa, jeszcze pusta. */
  active = $state.raw<Conversation | null>(null);

  /** Rozmowy, w których model właśnie pisze. Żyją tu także wtedy, gdy użytkownik ogląda inną. */
  #running = new SvelteMap<number, Conversation>();
  #drafts = new Map<number | null, Draft>();
  #query = '';
  /** Rosną z każdą zmianą widoku i zapytaniem o listę; dzięki temu widać, co przyszło za późno. */
  #view = 0;
  #listing = 0;

  get draft(): Draft {
    const key = this.active?.id ?? null;
    let draft = this.#drafts.get(key);
    if (!draft) this.#drafts.set(key, (draft = new Draft()));
    return draft;
  }

  isBusy(id: number) {
    return this.#running.has(id);
  }

  startNew() {
    this.#view++;
    this.active = null;
  }

  async open(id: number) {
    const view = ++this.#view;
    if (this.active?.id === id) return;
    const conversation = this.#running.get(id) ?? new Conversation(id, await ipc.messages(id));
    if (this.#view === view) this.active = conversation;
  }

  async search(query: string) {
    this.#query = query;
    await this.refresh();
  }

  async refresh() {
    const listing = ++this.#listing;
    const chats = await ipc.chats(this.#query);
    if (this.#listing === listing) this.chats = chats;
  }

  send(model: string, content: string, images: Attachment[], options: ChatOptions) {
    const chatId = this.active?.id ?? null;
    return this.#run((onEvent) => ipc.send({ chatId, model, content, images, options }, onEvent));
  }

  async retry(model: string, options: ChatOptions) {
    const conversation = this.active;
    if (!conversation) return;
    await this.#run(async (onEvent) => {
      const started = await ipc.retry(conversation.id, model, options, onEvent);
      while (conversation.messages.at(-1)?.role === 'assistant') conversation.messages.pop();
      return started;
    });
  }

  async stop() {
    if (this.active?.busy) await ipc.stop(this.active.id);
  }

  async rename(id: number, title: string) {
    await ipc.rename(id, title);
    await this.refresh();
  }

  async remove(id: number) {
    await ipc.remove(id);
    this.#drafts.delete(id);
    if (this.active?.id === id) this.startNew();
    await this.refresh();
  }

  async #run(request: (onEvent: (event: ChatEvent) => void) => Promise<Started>) {
    const view = this.#view;
    let conversation = this.active;
    // Pierwsze słowa potrafią wyprzedzić potwierdzenie wysłania.
    let early: ChatEvent[] | null = [];
    const { chat, messages } = await request((event) => {
      if (early) early.push(event);
      else this.#receive(conversation!, event);
    });
    if (conversation) {
      conversation.messages.push(...messages);
      conversation.model = chat.model;
    } else {
      conversation = new Conversation(chat.id, messages);
    }
    this.#running.set(chat.id, conversation);
    if (this.#view === view) this.active = conversation;
    for (const event of early) this.#receive(conversation, event);
    early = null;
    await this.refresh();
  }

  #receive(conversation: Conversation, event: ChatEvent) {
    conversation.apply(event);
    if (event.type === 'end') this.#running.delete(conversation.id);
  }
}
