<script lang="ts">
  import { clip } from '../util/format';

  /** Tekst z narzędzia. `command` wygląda jak wpisany w terminalu. */
  let { text, command = false }: { text: string; command?: boolean } = $props();

  let limit = $state(400);
  const shown = $derived(clip(text, limit));
</script>

<pre class={{ command }}>{shown}</pre>
{#if shown.length < text.trimEnd().length}
  <button class="link" onclick={() => (limit += 2000)}>Pokaż więcej</button>
{/if}

<style>
  pre {
    overflow: auto;
    max-height: 360px;
    margin: 0;
    padding: 10px 14px;
    font: 12.5px/1.55 var(--mono);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .command {
    padding-left: 30px;
    text-indent: -16px;
  }
  .command::before {
    content: '› ';
    color: var(--accent-text);
    font-weight: 600;
  }
  .link {
    margin: 0 14px 10px;
    font-size: 13px;
  }
</style>
