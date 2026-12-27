<script lang="ts">
  import { tick, untrack } from 'svelte';
  import ChatView from './lib/chat/ChatView.svelte';
  import { ChatStore } from './lib/chat/store.svelte';
  import type CodePanel from './lib/code/CodeView.svelte';
  import { CodeStore } from './lib/code/store.svelte';
  import { ollama } from './lib/ollama.svelte';
  import { prefs } from './lib/prefs.svelte';
  import Confirm from './lib/ui/Confirm.svelte';
  import { confirmation } from './lib/ui/confirmation.svelte';
  import EntryList from './lib/ui/EntryList.svelte';
  import Notice from './lib/ui/Notice.svelte';
  import { report } from './lib/ui/notices.svelte';
  import { groupByDate } from './lib/util/dates';
  import { groupByFolder } from './lib/util/folders';
  import { blockedBrowserKey, shortcut } from './lib/util/shortcuts';

  const chat = new ChatStore();
  const code = new CodeStore();
  let chatQuery = $state('');
  let codeQuery = $state('');
  let chatList: { focusSearch: () => void };
  let codeList: { focusSearch: () => void };
  let chatView: ChatView;
  let codeView = $state<CodePanel>();

  /** Oba panele zostają w oknie, więc przełączenie jest natychmiastowe i niczego nie przerywa. */
  const panels = {
    chat: {
      startNew: () => chat.startNew(),
      stop: () => chat.stop().catch(report),
      search: () => chatList.focusSearch(),
      focus: () => chatView.focus(),
    },
    code: {
      startNew: () => code.startNew(),
      stop: () => code.stop(),
      search: () => codeList.focusSearch(),
      focus: () => codeView?.focus(),
    },
  };
  const panel = $derived(panels[prefs.mode]);
  const TABS = [
    { mode: 'chat', label: 'Czat', hint: 'Ctrl+1' },
    { mode: 'code', label: 'Code', hint: 'Ctrl+2' },
  ] as const;

  const chats = $derived(groupByDate(chat.chats.map((item) => ({ ...item, busy: chat.isBusy(item.id) }))));
  const sessions = $derived.by(() => {
    const text = codeQuery.trim().toLowerCase();
    const found = code.sessions.filter(({ title, folder }) => `${title}\n${folder}`.toLowerCase().includes(text));
    return groupByFolder(found.map((item) => ({ ...item, busy: code.isBusy(item.id), waiting: code.isWaiting(item.id) })));
  });

  void ollama.connect();
  $effect(() => {
    // Krótka zwłoka, żeby nie szukać po każdej literze.
    const text = chatQuery;
    const timer = setTimeout(() => chat.search(text).catch(report), text ? 120 : 0);
    return () => clearTimeout(timer);
  });

  // Panel Code i samo Qwen Code ruszają dopiero przy pierwszym wejściu w tę zakładkę.
  let codeOpened = $state(false);
  $effect(() => {
    if (prefs.mode === 'code' && !codeOpened) void code.prepare().finally(() => (codeOpened = true));
    if (codeOpened && code.model && !code.active) untrack(() => code.startNew());
  });

  function startNew() {
    panel.startNew();
    void tick().then(panel.focus);
  }

  function show(mode: typeof prefs.mode) {
    prefs.mode = mode;
    void tick().then(panel.focus);
  }

  async function open<Id>(store: { open: (id: Id) => Promise<void> }, id: Id) {
    const opening = store.open(id);
    await tick();
    panel.focus();
    await opening;
  }

  async function remove<Id>(store: { remove: (id: Id) => Promise<void> }, id: Id, title: string, text: string) {
    if (await confirmation.ask({ title, text, action: 'Usuń' })) await store.remove(id);
  }

  function onkeydown(event: KeyboardEvent) {
    if (import.meta.env.PROD && blockedBrowserKey(event)) return event.preventDefault();
    const action = shortcut(event);
    if (!action) return;
    if (action === 'stop') {
      // Otwarte menu albo okienko zamyka się samo i to jemu należy się Esc.
      if (!document.querySelector(':popover-open, dialog[open]')) panel.stop();
      return;
    }
    event.preventDefault();
    if (action === 'new') startNew();
    else if (action === 'search') panel.search();
    else show(action);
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

<aside>
  <div class="tabs" role="tablist" aria-label="Widok">
    {#each TABS as { mode, label, hint } (mode)}
      <button role="tab" aria-selected={prefs.mode === mode} title={hint} onclick={() => show(mode)}>{label}</button>
    {/each}
  </div>
  <EntryList
    bind:this={chatList}
    hidden={prefs.mode !== 'chat'}
    label="Rozmowy"
    newLabel="Nowa rozmowa"
    onnew={startNew}
    groups={chats}
    active={chat.active?.id ?? null}
    bind:query={chatQuery}
    empty="Tu pojawią się Twoje rozmowy."
    onopen={(id) => open(chat, id).catch(report)}
    onrename={(id, title) => chat.rename(id, title).catch(report)}
    onremove={({ id, title }) => remove(chat, id, `Usunąć czat „${title}”?`, 'Wszystkie jego wiadomości znikną na stałe.').catch(report)}
  />
  <EntryList
    bind:this={codeList}
    hidden={prefs.mode !== 'code'}
    label="Sesje"
    newLabel="Nowa sesja"
    onnew={startNew}
    groups={sessions}
    active={code.active?.id ?? null}
    bind:query={codeQuery}
    empty="Tu pojawią się sesje z Twoich folderów."
    onopen={(id) => open(code, id).catch(report)}
    onrename={(id, title) => code.rename(id, title).catch(report)}
    onremove={({ id, title }) =>
      remove(code, id, `Usunąć sesję „${title}”?`, 'Zniknie na stałe, także z Qwen Code. Pliki w folderze zostaną.').catch(report)}
  />
  {#if prefs.mode === 'code' && ollama.state === 'ready' && code.phase !== 'off'}
    <footer class={code.phase}>
      {#if code.phase === 'ready'}Qwen Code działa{:else if code.phase === 'starting'}Uruchamiam Qwen Code…{:else}Qwen Code nie działa{/if}
    </footer>
  {:else}
    <footer class={ollama.state}>
      {#if ollama.state === 'ready'}Ollama {ollama.version}{:else if ollama.state === 'connecting'}Łączę z Ollamą…{:else}Ollama nie działa{/if}
    </footer>
  {/if}
</aside>
<main hidden={prefs.mode !== 'chat'}><ChatView bind:this={chatView} store={chat} /></main>
{#if codeOpened}
  {#await import('./lib/code/CodeView.svelte') then { default: CodeView }}
    <main hidden={prefs.mode !== 'code'}><CodeView bind:this={codeView} store={code} /></main>
  {/await}
{/if}
<Confirm />
<Notice />

<style>
  aside {
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--bg-side);
    border-right: 1px solid var(--border);
    font-size: 14px;
    user-select: none;
  }
  .tabs {
    display: flex;
    gap: 3px;
    margin: 8px 12px 10px;
    padding: 3px;
    border-radius: 11px;
    background: var(--track);
  }
  .tabs button {
    flex: 1;
    padding: 4px 0;
    border-radius: 8px;
    color: var(--text-2);
    font-weight: 500;
  }
  .tabs button[aria-selected='true'] {
    background: var(--tab);
    color: var(--text);
    box-shadow: 0 1px 2px rgb(30 20 10 / 0.12);
  }
  main {
    min-width: 0;
    min-height: 0;
  }
  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 18px 12px;
    border-top: 1px solid var(--border);
    color: var(--text-2);
    font-size: 12.5px;
  }
  footer::before {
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
  .connecting::before,
  .starting::before {
    animation: pulse 1.2s ease-in-out infinite;
  }
</style>
