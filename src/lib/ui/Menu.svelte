<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    label: string;
    children: Snippet;
    onclose?: () => void;
  }
  let { label, children, onclose }: Props = $props();

  type Place = Element | { x: number; y: number };
  const EDGE = 8;
  const GAP = 6;

  let panel: HTMLElement;
  let openedBy: Place;
  let closedAt = 0;

  /** Otwiera menu przy elemencie albo w miejscu kliknięcia. */
  export function open(place: Place, { above = false, end = false } = {}) {
    // Kliknięcie w przycisk otwartego menu najpierw je zamyka, a dopiero potem dociera tutaj.
    if (place === openedBy && performance.now() - closedAt < 200) return;
    openedBy = place;
    panel.showPopover();
    const box = place instanceof Element ? place.getBoundingClientRect() : new DOMRect(place.x, place.y);
    const { offsetWidth: width, offsetHeight: height } = panel;
    const over = box.top - height - GAP;
    const under = box.bottom + GAP;
    const fitsUnder = under + height <= innerHeight - EDGE;
    const top = above ? (over >= EDGE ? over : under) : fitsUnder ? under : over;
    const left = end ? box.right - width : box.left;
    panel.style.top = `${Math.max(EDGE, Math.min(top, innerHeight - height - EDGE))}px`;
    panel.style.left = `${Math.max(EDGE, Math.min(left, innerWidth - width - EDGE))}px`;
    (panel.querySelector<HTMLElement>('[aria-checked=true]') ?? items()[0])?.focus();
  }

  export function close() {
    panel.hidePopover();
  }

  const items = () => [...panel.querySelectorAll<HTMLElement>('[role^=menuitem]:not(:disabled)')];

  function onkeydown(event: KeyboardEvent) {
    const all = items();
    const current = all.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: -1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    all.at(next % all.length)?.focus();
  }

  function ontoggle(event: ToggleEvent) {
    if (event.newState !== 'closed') return;
    closedAt = performance.now();
    onclose?.();
  }

  function onclick(event: MouseEvent) {
    const item = (event.target as Element).closest('[role^=menuitem]');
    if (item && !item.closest('[data-keep-open]')) close();
  }
</script>

<div bind:this={panel} popover="auto" role="menu" tabindex="-1" aria-label={label} {onkeydown} {ontoggle} {onclick}>
  {@render children()}
</div>

<style>
  div {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 6px;
    box-sizing: border-box;
    min-width: 180px;
    max-width: 360px;
    max-height: min(480px, calc(100vh - 16px));
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow-menu);
    font-size: 14px;
  }
  div :global([role^='menuitem']) {
    display: flex;
    align-items: center;
    gap: 10px;
    box-sizing: border-box;
    width: 100%;
    padding: 7px 10px;
    border-radius: 9px;
    text-align: left;
  }
  div :global([role^='menuitem']:hover),
  div :global([role^='menuitem']:focus-visible) {
    background: var(--surface-2);
    outline: none;
  }
</style>
