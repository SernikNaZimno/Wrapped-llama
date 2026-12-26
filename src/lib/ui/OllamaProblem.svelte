<script lang="ts">
  import { openUrl } from '@tauri-apps/plugin-opener';
  import { ollama } from '../ollama.svelte';
  import Icon from './Icon.svelte';
  import { report } from './notices.svelte';
</script>

{#if ollama.state === 'failed' || (ollama.state === 'ready' && ollama.models.length === 0)}
  <div role="alert">
    <Icon name="alert" />
    <span>
      {#if ollama.state === 'failed'}
        {ollama.error} Bez niej modele nie działają.
        <button class="link" onclick={() => openUrl('https://ollama.com/download').catch(report)}>Pobierz Ollamę</button>
      {:else}
        Ollama działa, ale nie ma jeszcze żadnego modelu. Pobierz go w aplikacji Ollama albo poleceniem
        <code>ollama pull gemma3:4b</code>.
      {/if}
    </span>
    <button class="secondary" onclick={() => ollama.connect()}>Spróbuj ponownie</button>
  </div>
{/if}

<style>
  div {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 10px;
    padding: 10px 10px 10px 14px;
    border: 1px solid var(--danger-border);
    border-radius: 14px;
    background: var(--danger-bg);
    font-size: 14px;
  }
  div > :global(svg) {
    color: var(--danger);
  }
  span {
    flex: 1;
  }
  code {
    font: 0.92em var(--mono);
  }
  .secondary {
    white-space: nowrap;
  }
</style>
