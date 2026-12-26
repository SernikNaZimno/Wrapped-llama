<script lang="ts">
  import Icon from '../ui/Icon.svelte';
  import Menu from '../ui/Menu.svelte';
  import { MODES, modeName } from './permissions';

  let { mode, onpick }: { mode: string; onpick: (mode: string) => void } = $props();
  let menu: Menu;
</script>

<button
  class="chip"
  aria-haspopup="menu"
  aria-label="Tryb: {modeName(mode)}"
  title="Co agent robi sam, a o co pyta"
  onclick={(event) => menu.open(event.currentTarget, { above: true })}
>
  <Icon name="shield" size={16} /><span>{modeName(mode)}</span><Icon name="down" size={15} />
</button>

<Menu bind:this={menu} label="Tryb">
  {#each MODES as { id, name, hint } (id)}
    <button role="menuitemradio" aria-checked={id === mode} onclick={() => onpick(id)}>
      <span><span>{name}</span><small>{hint}</small></span>
      {#if id === mode}<Icon name="check" size={17} />{/if}
    </button>
  {/each}
</Menu>

<style>
  /* Przy braku miejsca skraca się nazwa folderu, a nie tryb. */
  .chip {
    flex: none;
  }
  [role='menuitemradio'] > span {
    flex: 1;
  }
  [role='menuitemradio'] > span > * {
    display: block;
  }
  small {
    color: var(--text-2);
    font-size: 12px;
  }
</style>
