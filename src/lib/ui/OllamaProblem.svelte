<script lang="ts">
  import { openUrl } from '@tauri-apps/plugin-opener';
  import { ollama } from '../ollama.svelte';
  import { report } from './notices.svelte';
  import Problem from './Problem.svelte';

  const retry = { action: 'Spróbuj ponownie', onaction: () => void ollama.connect() };
</script>

{#if ollama.state === 'failed'}
  <Problem {...retry}>
    {ollama.error} Bez niej modele nie działają.
    <button class="link" onclick={() => openUrl('https://ollama.com/download').catch(report)}>Pobierz Ollamę</button>
  </Problem>
{:else if ollama.state === 'ready' && ollama.models.length === 0}
  <Problem {...retry}>
    Ollama działa, ale nie ma jeszcze żadnego modelu. Pobierz go w aplikacji Ollama albo poleceniem
    <code>ollama pull gemma3:4b</code>.
  </Problem>
{/if}
