<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  let { children }: { children: Snippet } = $props();

  /** Tyle pikseli od dołu nadal znaczy „na dole”. */
  const NEAR = 48;
  let atBottom = $state(true);
  let view: HTMLElement;
  let position = 0;

  export function toBottom() {
    atBottom = true;
    view.scrollTop = view.scrollHeight;
  }

  /** Od dołu odrywa tylko ruch w górę; oddala się on też sam, gdy przybywa treści. */
  function onscroll() {
    const below = view.scrollHeight - view.scrollTop - view.clientHeight;
    if (view.scrollTop < position && below > 1) atBottom = false;
    else if (below < NEAR) atBottom = true;
    position = view.scrollTop;
  }

  /** Trzyma dół rozmowy, gdy przybywa tekstu, dopóki użytkownik sam nie przewinie w górę. */
  function follow(element: HTMLElement) {
    view = element;
    toBottom();
    const observer = new ResizeObserver(() => atBottom && toBottom());
    observer.observe(view);
    observer.observe(view.firstElementChild!);
    return () => observer.disconnect();
  }
</script>

<div class="frame">
  <div class="view" {@attach follow} {onscroll}>
    <div class="column">{@render children()}</div>
  </div>
  {#if !atBottom}
    <button aria-label="Na dół" title="Na dół" onclick={toBottom}><Icon name="down" /></button>
  {/if}
</div>

<style>
  .frame {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  .view {
    height: 100%;
    overflow-y: auto;
    /* Pasek przewijania nie przesuwa treści. */
    scrollbar-gutter: stable both-edges;
  }
  .column {
    box-sizing: border-box;
    max-width: var(--column);
    margin: 0 auto;
    padding: 28px 18px 8px;
  }
  .column > :global(*) {
    content-visibility: auto;
    contain-intrinsic-height: auto 160px;
  }
  button {
    position: absolute;
    bottom: 12px;
    left: calc(50% - 17px);
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border: 1px solid var(--border);
    border-radius: 50%;
    background: var(--surface);
    box-shadow: var(--shadow);
  }
</style>
