<script lang="ts">
  import logo from '../../../src-tauri/icons/icon.svg';
  import { ollama } from '../ollama.svelte';
  import { prefs } from '../prefs.svelte';
  import type { Attachment } from '../types';
  import Composer from '../ui/Composer.svelte';
  import Icon from '../ui/Icon.svelte';
  import ModelPicker from '../ui/ModelPicker.svelte';
  import { report } from '../ui/notices.svelte';
  import OllamaProblem from '../ui/OllamaProblem.svelte';
  import Scroller from '../ui/Scroller.svelte';
  import MessageView from './Message.svelte';
  import type { ChatStore } from './store.svelte';

  let { store }: { store: ChatStore } = $props();

  const CONTEXTS = [8192, 16384, 32768, 65536];

  let composer: Composer;
  let scroller = $state<Scroller>();
  const active = $derived(store.active);
  // Model czatu mógł zostać tymczasem usunięty z Ollamy; wtedy ostatnio używany albo pierwszy z listy.
  const model = $derived(ollama.find(active?.model) ?? ollama.find(prefs.chatModel) ?? ollama.models[0] ?? null);
  const limit = $derived(model?.contextLength || Infinity);
  const contexts = $derived(CONTEXTS.filter((tokens) => tokens <= limit));
  const context = $derived(Math.min(prefs.chatContext, limit));
  // Modele bez „myślenia” odrzucają całe zapytanie, w którym jest o nim mowa.
  const options = $derived({ think: model?.thinking ? prefs.think : null, context });

  function choose(name: string) {
    prefs.chatModel = name;
    if (active) active.model = name;
  }

  async function send(text: string, images: Attachment[]) {
    await store.send(model!.name, text, images, options);
    scroller?.toBottom();
  }

  export const focus = () => composer.focus();
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class={['chat', !active && 'new']} ondrop={(event) => composer.addFiles(event.dataTransfer?.files ?? [])}>
  {#if active}
    {#key active}
      <Scroller bind:this={scroller}>
        {#each active.messages as message, index (message.id)}
          {const last = $derived(index === active.messages.length - 1)}
          <MessageView {message} onretry={last && model ? () => store.retry(model.name, options).catch(report) : undefined} />
        {/each}
      </Scroller>
    {/key}
  {:else}
    <div class="welcome">
      <img src={logo} alt="" width="60" height="60" />
      <h1>W czym mogę pomóc?</h1>
    </div>
  {/if}

  <div class="bottom">
    <OllamaProblem />
    <Composer
      bind:this={composer}
      draft={store.draft}
      busy={active?.busy ?? false}
      ready={model !== null}
      placeholder={active ? 'Odpowiedz…' : 'Napisz wiadomość…'}
      images={model?.vision}
      onsend={send}
      onstop={() => store.stop().catch(report)}
    >
      {#snippet left()}
        {#if model?.thinking}
          <button
            class="chip"
            aria-pressed={prefs.think}
            title="Model najpierw się zastanawia. Odpowiada wolniej, ale trafniej."
            onclick={() => (prefs.think = !prefs.think)}
          >
            <Icon name="bulb" size={16} />Myślenie
          </button>
        {/if}
      {/snippet}
      {#snippet right()}
        <ModelPicker
          models={ollama.models}
          selected={model}
          {context}
          {contexts}
          onmodel={choose}
          oncontext={(tokens) => (prefs.chatContext = tokens)}
          onopen={() => ollama.refresh().catch(report)}
        />
      {/snippet}
    </Composer>
  </div>
</div>

<style>
  .chat {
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
</style>
