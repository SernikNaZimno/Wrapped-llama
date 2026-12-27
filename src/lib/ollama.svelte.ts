import { ipc } from './ipc';
import type { Model } from './types';
import { errorText } from './ui/notices.svelte';

class Ollama {
  state = $state<'connecting' | 'ready' | 'failed'>('connecting');
  version = $state('');
  error = $state('');
  models = $state.raw<Model[]>([]);
  #connecting: Promise<void> | null = null;

  /** Łączy się z Ollamą, a gdy nie działa, uruchamia ją. O wyniku mówi `state`. */
  connect() {
    return (this.#connecting ??= this.#connect().finally(() => (this.#connecting = null)));
  }

  async #connect() {
    this.state = 'connecting';
    try {
      this.version = await ipc.connect();
      this.models = await ipc.models();
      this.state = 'ready';
    } catch (error) {
      this.#fail(error);
    }
  }

  #fail(error: unknown) {
    this.error = errorText(error);
    this.state = 'failed';
  }

  /** Budzi Ollamę przed pracą, bo ktoś mógł ją zamknąć. Gdy działa, w oknie nic się nie zmienia. */
  async wake() {
    if (this.state === 'ready') await ipc.connect().catch((error) => this.#fail(error));
    else await this.connect();
    if (this.state === 'failed') throw new Error(this.error);
  }

  /** Wczytuje listę od nowa, bo model mógł dojść albo zniknąć poza aplikacją. */
  async refresh() {
    this.models = await ipc.models();
  }

  find(name: string | null | undefined): Model | undefined {
    return this.models.find((model) => model.name === name);
  }
}

export const ollama = new Ollama();
