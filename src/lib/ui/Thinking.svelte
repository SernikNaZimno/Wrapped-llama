<script lang="ts">
  import Markdown from '../markdown/Markdown.svelte';
  import Icon from './Icon.svelte';

  /** „Myślenie” modelu, zwinięte. `live`, gdy jeszcze trwa. */
  let { text, live }: { text: string; live: boolean } = $props();
  let open = $state(false);
</script>

<details bind:open>
  <summary class={{ live }}><Icon name="bulb" size={16} />{live ? 'Myślę…' : 'Myślenie'}</summary>
  {#if open}<div><Markdown {text} {live} /></div>{/if}
</details>

<style>
  details {
    margin-bottom: 12px;
    color: var(--text-2);
    font-size: 14px;
  }
  summary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-left: -8px;
    padding: 4px 10px 4px 8px;
    border-radius: 8px;
    cursor: pointer;
    user-select: none;
  }
  summary:hover {
    background: var(--hover);
  }
  .live {
    animation: pulse 1.6s ease-in-out infinite;
  }
  div {
    margin: 6px 0 14px;
    padding-left: 14px;
    border-left: 2px solid var(--border);
  }
</style>
