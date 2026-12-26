<script lang="ts">
  import ChatView from './lib/chat/ChatView.svelte';
  import { ChatStore } from './lib/chat/store.svelte';
  import { ollama } from './lib/ollama.svelte';
  import { prefs } from './lib/prefs.svelte';
  import Confirm from './lib/ui/Confirm.svelte';
  import { confirmation } from './lib/ui/confirmation.svelte';
  import Notice from './lib/ui/Notice.svelte';
  import { report } from './lib/ui/notices.svelte';
  import type { Entry } from './lib/ui/Sidebar.svelte';
  import Sidebar from './lib/ui/Sidebar.svelte';
  import { blockedBrowserKey, shortcut } from './lib/util/shortcuts';

  const store = new ChatStore();
  let query = $state('');
  let sidebar: { focusSearch: () => void };
  let view: ChatView;

  const entries = $derived(
    store.chats.map(({ id, title, updatedAt }) => ({ id, title, updatedAt, busy: store.isBusy(id) })),
  );

  void ollama.connect();
  $effect(() => {
    // Krótka zwłoka, żeby nie szukać po każdej literze.
    const text = query;
    const timer = setTimeout(() => store.search(text).catch(report), text ? 120 : 0);
    return () => clearTimeout(timer);
  });

  function startNew() {
    store.startNew();
    view.focus();
  }

  async function open(id: number) {
    await store.open(id);
    view.focus();
  }

  async function remove({ id, title }: Entry<number>) {
    const yes = await confirmation.ask({
      title: `Usunąć czat „${title}”?`,
      text: 'Wszystkie jego wiadomości znikną na stałe.',
      action: 'Usuń',
    });
    if (yes) await store.remove(id);
  }

  function onkeydown(event: KeyboardEvent) {
    if (import.meta.env.PROD && blockedBrowserKey(event)) return event.preventDefault();
    const action = shortcut(event);
    if (!action) return;
    if (action === 'stop') {
      // Otwarte menu albo okienko zamyka się samo i to jemu należy się Esc.
      if (!document.querySelector(':popover-open, dialog[open]')) store.stop().catch(report);
      return;
    }
    event.preventDefault();
    if (action === 'new') startNew();
    else if (action === 'search') sidebar.focusSearch();
    else prefs.mode = action;
  }

  /** Menu przeglądarki ma sens tylko tam, gdzie można coś skopiować albo wkleić. */
  function oncontextmenu(event: MouseEvent) {
    const editable = (event.target as Element).closest('input, textarea');
    if (!editable && !getSelection()?.toString()) event.preventDefault();
  }
</script>

<svelte:window
  {onkeydown}
  {oncontextmenu}
  ondragover={(event) => event.preventDefault()}
  ondrop={(event) => event.preventDefault()}
/>

<Sidebar
  bind:this={sidebar}
  mode={prefs.mode}
  onmode={(mode) => (prefs.mode = mode)}
  label="Rozmowy"
  newLabel="Nowa rozmowa"
  onnew={startNew}
  {entries}
  active={store.active?.id ?? null}
  bind:query
  empty="Tu pojawią się Twoje rozmowy."
  onopen={(id) => open(id).catch(report)}
  onrename={(id, title) => store.rename(id, title).catch(report)}
  onremove={(entry) => remove(entry).catch(report)}
>
  {#snippet footer()}
    <span class="status {ollama.state}">
      {#if ollama.state === 'ready'}Ollama {ollama.version}{:else if ollama.state === 'connecting'}Łączę z Ollamą…{:else}Ollama nie działa{/if}
    </span>
  {/snippet}
</Sidebar>
<main><ChatView bind:this={view} {store} /></main>
<Confirm />
<Notice />

<style>
  main {
    min-width: 0;
    min-height: 0;
  }
  .status {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .status::before {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--text-2);
    content: '';
  }
  .ready::before {
    background: var(--ok);
  }
  .failed::before {
    background: var(--danger);
  }
  .connecting::before {
    animation: pulse 1.2s ease-in-out infinite;
  }
</style>
