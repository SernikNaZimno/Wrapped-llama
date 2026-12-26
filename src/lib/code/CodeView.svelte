<script lang="ts">
  import { open } from '@tauri-apps/plugin-dialog';
  import { revealItemInDir } from '@tauri-apps/plugin-opener';
  import logo from '../../../src-tauri/icons/icon.svg';
  import { ollama } from '../ollama.svelte';
  import type { Attachment } from '../types';
  import Composer from '../ui/Composer.svelte';
  import Icon from '../ui/Icon.svelte';
  import ModelPicker from '../ui/ModelPicker.svelte';
  import { report } from '../ui/notices.svelte';
  import OllamaProblem from '../ui/OllamaProblem.svelte';
  import Problem from '../ui/Problem.svelte';
  import Scroller from '../ui/Scroller.svelte';
  import Waiting from '../ui/Waiting.svelte';
  import { folderName } from '../util/folders';
  import { formatCount, formatTokens } from '../util/format';
  import FolderPicker from './FolderPicker.svelte';
  import ModePicker from './ModePicker.svelte';
  import PermissionCard from './Permission.svelte';
  import { contextsOf, type CodeStore } from './store.svelte';
  import type { TextItem } from './transcript';
  import Transcript from './Transcript.svelte';

  let { store }: { store: CodeStore } = $props();

  let composer = $state<Composer>();
  let scroller = $state<Scroller>();
  const session = $derived(store.active);
  const started = $derived(session !== null && (session.saved || session.items.length > 0));
  const model = $derived(store.models.find(({ name }) => name === session?.model) ?? store.model);
  const context = $derived(session?.context || store.context);
  const permission = $derived(session?.permissions[0]);
  const asking = $derived(session?.permissions.map(({ tool }) => tool.id) ?? []);
  const toolless = $derived(ollama.state === 'ready' && ollama.models.length > 0 && store.models.length === 0);

  export const focus = () => composer?.focus();

  async function browse() {
    const folder = await open({ directory: true, title: 'Wybierz folder dla agenta', defaultPath: session?.folder });
    if (!folder) return;
    store.openFolder(folder);
    focus();
  }

  async function send(text: string, images: Attachment[]) {
    store.send(text, images);
    scroller?.toBottom();
  }

  function retry() {
    const last = session?.items.findLast((item): item is TextItem => item.type === 'user');
    if (last) send(last.text, last.images ?? []).catch(report);
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class={['code', !started && 'new']} ondrop={(event) => composer?.addFiles(event.dataTransfer?.files ?? [])}>
  {#if session && started}
    {#if session.loading}
      <p class="middle" role="status">Wczytuję rozmowę…</p>
    {:else if !session.loaded}
      <div class="middle">
        <p>Nie udało się wczytać tej rozmowy.</p>
        <button class="secondary" onclick={() => store.open(session.id!).catch(report)}>Spróbuj ponownie</button>
      </div>
    {:else}
      {#key session}
        <Scroller bind:this={scroller}>
          <Transcript items={session.items} folder={session.folder} {asking} live={session.busy} onretry={session.busy || store.phase === 'failed' ? undefined : retry} />
          {#if session.busy && !permission}
            <Waiting since={session.turn?.startedAt ?? Date.now()} label={store.phase === 'starting' ? 'Uruchamiam Qwen Code…' : 'Pracuję…'} />
          {/if}
        </Scroller>
      {/key}
    {/if}
  {:else}
    <div class="welcome">
      <img src={logo} alt="" width="60" height="60" />
      <h1>Nad czym pracujemy?</h1>
    </div>
  {/if}

  <div class="bottom">
    <OllamaProblem />
    {#if toolless}
      <Problem action="Sprawdź ponownie" onaction={() => ollama.refresh().catch(report)}>
        Żaden zainstalowany model nie obsługuje narzędzi, a bez nich agent nie może czytać ani zmieniać plików. Pobierz taki model, np.
        poleceniem <code>ollama pull qwen3.5:9b</code>.
      </Problem>
    {:else if store.phase === 'failed'}
      <Problem action="Uruchom ponownie" onaction={() => store.restart().catch(() => {})}>{store.problem}</Problem>
    {/if}
    {#if session}
      {#if permission}
        {#key permission}
          <PermissionCard {permission} folder={session.folder} onanswer={(id, answers) => store.answer(permission, id, answers)} />
        {/key}
      {/if}
      <Composer
        bind:this={composer}
        draft={session.draft}
        busy={session.busy}
        ready={model !== null && !session.loading}
        placeholder={started ? 'Odpowiedz…' : 'Opisz, co zrobić…'}
        images={model?.vision}
        onsend={send}
        onstop={() => store.stop()}
      >
        {#snippet left()}
          {#if started}
            <button class="chip" title="{session.folder}&#10;Pokaż w Eksploratorze" onclick={() => revealItemInDir(session.folder).catch(report)}>
              <Icon name="folder" size={16} />{folderName(session.folder)}
            </button>
          {:else}
            <FolderPicker folder={session.folder} recent={store.folders} onpick={(folder) => store.openFolder(folder)} onbrowse={() => browse().catch(report)} />
          {/if}
          {#if session.mode}<ModePicker mode={session.mode} onpick={(mode) => store.setMode(mode).catch(report)} />{/if}
        {/snippet}
        {#snippet right()}
          {#if session.used > 0}
            <span class="used" title="Zajęta część kontekstu: {formatCount(session.used)} z {formatCount(context)} tokenów. Gdy zacznie brakować miejsca, Qwen Code skróci historię.">
              {formatTokens(session.used)} z {formatTokens(context)}
            </span>
          {/if}
          <ModelPicker
            models={store.models}
            selected={model}
            {context}
            contexts={model ? contextsOf(model) : []}
            onmodel={(name) => store.setModel(name, context).catch(report)}
            oncontext={(tokens) => store.setModel(model!.name, tokens).catch(report)}
            onopen={() => ollama.refresh().catch(report)}
          />
        {/snippet}
      </Composer>
    {:else if !toolless}
      <div class="start">
        <p>Qwen Code czyta i zmienia pliki oraz uruchamia komendy w folderze, który wybierzesz.</p>
        <button class="primary" onclick={() => browse().catch(report)}>Wybierz folder</button>
      </div>
    {/if}
  </div>
</div>

<style>
  .code {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .new {
    justify-content: center;
    padding-bottom: 9vh;
    box-sizing: border-box;
  }
  .bottom {
    display: grid;
    gap: 10px;
    width: 100%;
    max-width: var(--column);
    box-sizing: border-box;
    margin: 0 auto;
    padding: 0 18px 18px;
  }
  .welcome {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 16px;
    margin-bottom: 26px;
    user-select: none;
  }
  h1 {
    margin: 0;
    font: 400 32px/1.2 var(--serif);
    letter-spacing: -0.01em;
  }
  .middle {
    flex: 1;
    align-content: center;
    margin: 0;
    color: var(--text-2);
    text-align: center;
  }
  .start {
    display: grid;
    justify-items: center;
    gap: 16px;
  }
  .start p {
    margin: 0;
    color: var(--text-2);
    text-align: center;
  }
  .used {
    padding: 0 6px;
    color: var(--text-2);
    font-size: 12.5px;
    white-space: nowrap;
  }
</style>
