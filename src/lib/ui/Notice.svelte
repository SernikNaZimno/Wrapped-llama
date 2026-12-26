<script lang="ts">
  import Icon from './Icon.svelte';
  import { notices } from './notices.svelte';
</script>

{#if notices.text}
  <div role="alert">
    <Icon name="alert" />
    <span>{notices.text}</span>
    <button class="icon" aria-label="Zamknij komunikat" onclick={() => notices.hide()}><Icon name="close" size={16} /></button>
  </div>
{/if}

<style>
  div {
    position: fixed;
    top: 16px;
    right: 20px;
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: min(460px, calc(100vw - 40px));
    box-sizing: border-box;
    padding: 10px 10px 10px 14px;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--surface);
    box-shadow: var(--shadow-menu);
    font-size: 14px;
  }
  div > :global(svg) {
    color: var(--danger);
  }
  span {
    overflow-wrap: anywhere;
  }
</style>
