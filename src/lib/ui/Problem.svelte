<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  interface Props {
    children: Snippet;
    /** Napis na przycisku; bez `onaction` przycisku nie ma. */
    action?: string;
    onaction?: () => void;
  }
  let { children, action, onaction }: Props = $props();
</script>

<div role="alert">
  <Icon name="alert" />
  <span>{@render children()}</span>
  {#if onaction}<button class="secondary" onclick={onaction}>{action}</button>{/if}
</div>

<style>
  div {
    display: flex;
    align-items: center;
    gap: 12px;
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
    max-height: 30vh;
    overflow: auto;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }
  span :global(code) {
    font: 0.92em var(--mono);
  }
  .secondary {
    white-space: nowrap;
  }
</style>
