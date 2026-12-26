<script lang="ts">
  import Icon from '../ui/Icon.svelte';
  import Menu from '../ui/Menu.svelte';
  import { folderName } from '../util/folders';

  interface Props {
    folder: string;
    recent: string[];
    onpick: (folder: string) => void;
    /** Otwiera okno wyboru folderu. */
    onbrowse: () => void;
  }
  let { folder, recent, onpick, onbrowse }: Props = $props();
  let menu: Menu;
</script>

<button
  class="chip"
  aria-haspopup="menu"
  aria-label="Folder: {folderName(folder)}"
  title={folder}
  onclick={(event) => menu.open(event.currentTarget, { above: true })}
>
  <Icon name="folder" size={16} />
  <span>{folderName(folder)}</span>
  <Icon name="down" size={15} />
</button>

<Menu bind:this={menu} label="Folder">
  {#each recent as path (path)}
    <button role="menuitemradio" aria-checked={path === folder} title={path} onclick={() => onpick(path)}>
      <span class="place"><span>{folderName(path)}</span><small>{path}</small></span>
      {#if path === folder}<Icon name="check" size={17} />{/if}
    </button>
  {/each}
  <button role="menuitem" class="other" onclick={onbrowse}><Icon name="folder" size={16} />Wybierz inny folder…</button>
</Menu>

<style>
  .chip span {
    overflow: hidden;
    max-width: 160px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .place {
    flex: 1;
    min-width: 0;
  }
  .place > * {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  small {
    color: var(--text-2);
    font-size: 12px;
  }
  .other {
    margin-top: 4px;
  }
</style>
