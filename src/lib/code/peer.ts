/** Linia od procesu: wiadomość JSON-RPC albo informacja, że proces się skończył. */
export type Incoming = { closed: string } | Message;

interface Message {
  jsonrpc?: '2.0';
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

export interface Handlers {
  notification(method: string, params: unknown): void;
  /** Pytanie agenta. Trzeba na nie odpowiedzieć przez `respond` albo `refuse`. */
  request(id: number | string, method: string, params: unknown): void;
  closed(reason: string): void;
}

interface Waiting {
  resolve(result: unknown): void;
  reject(reason: unknown): void;
}

/** Rozmowa JSON-RPC 2.0 z agentem. Wiadomości wychodzą i przychodzą w kolejności. */
export class Peer {
  #waiting = new Map<number | string, Waiting>();
  #lastId = 0;
  #closed = false;
  #send;
  #handlers;

  constructor(send: (line: string) => Promise<void>, handlers: Handlers) {
    this.#send = send;
    this.#handlers = handlers;
  }

  request<T>(method: string, params: object): Promise<T> {
    if (this.#closed) return Promise.reject(ended());
    const id = ++this.#lastId;
    return new Promise<T>((resolve, reject) => {
      this.#waiting.set(id, { resolve: resolve as Waiting['resolve'], reject });
      this.#write({ id, method, params }).catch((reason) => {
        this.#waiting.delete(id);
        reject(reason instanceof Error ? reason : new Error(String(reason)));
      });
    });
  }

  // Poniższe wysyłki nie mają na co czekać: jeśli proces nie działa, powie o tym `closed`.

  notify(method: string, params: object) {
    void this.#write({ method, params }).catch(() => {});
  }

  respond(id: number | string, result: object) {
    void this.#write({ id, result }).catch(() => {});
  }

  refuse(id: number | string, method: string) {
    void this.#write({ id, error: { code: -32601, message: `Method not found: ${method}` } }).catch(() => {});
  }

  receive(message: Incoming) {
    if ('closed' in message) {
      this.#closed = true;
      for (const { reject } of this.#waiting.values()) reject(ended());
      this.#waiting.clear();
      this.#handlers.closed(message.closed);
      return;
    }
    const { id, method } = message;
    if (method !== undefined) {
      if (id === undefined) this.#handlers.notification(method, message.params);
      else this.#handlers.request(id, method, message.params);
    } else if (id !== undefined) {
      const waiting = this.#waiting.get(id);
      this.#waiting.delete(id);
      if (message.error) waiting?.reject(new Error(errorText(message.error)));
      else waiting?.resolve(message.result);
    }
  }

  #write(message: Message): Promise<void> {
    return this.#send(JSON.stringify({ jsonrpc: '2.0', ...message }));
  }
}

function ended() {
  return new Error('Qwen Code zakończyło pracę.');
}

function errorText({ message = 'Nieznany błąd', data }: NonNullable<Message['error']>): string {
  const details = (data as { details?: unknown } | null | undefined)?.details;
  return typeof details === 'string' && details !== message ? `${message}: ${details}` : message;
}
