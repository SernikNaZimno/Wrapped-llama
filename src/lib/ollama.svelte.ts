import { ipc } from './ipc';
import type { Model } from './types';
import { errorText } from './ui/notices.svelte';

class Ollama {
  state = $state<'connecting' | 'ready' | 'failed'>('connecting');
  version = $state('');
  error = $state('');
  models = $state.raw<Model[]>([]);

  /** Łączy się z Ollamą, a gdy nie działa, uruchamia ją. */
  async connect() {
    this.state = 'connecting';
    try {
      this.version = await ipc.connect();
      this.models = await ipc.models();
      this.state = 'ready';
    } catch (error) {
      this.error = errorText(error);
      this.state = 'failed';
    }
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
