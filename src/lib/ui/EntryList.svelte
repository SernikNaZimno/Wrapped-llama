<script lang="ts" module>
  export interface Entry<Id> {
    id: Id;
    title: string;
    /** Trwa odpowiedź. */
    busy?: boolean;
    /** Agent czeka na decyzję użytkownika. */
    waiting?: boolean;
  }
</script>

<script lang="ts" generics="Id extends string | number">
  import type { Group } from '../util/dates';
  import Icon from './Icon.svelte';
  import Menu from './Menu.svelte';

  interface Props {
    hidden: boolean;
    /** Nazwa listy dla czytników ekranu. */
    label: string;
    newLabel: string;
    onnew: () => void;
    groups: Group<Entry<Id>>[];
    active: Id | null;
    query: string;
    empty: string;
    onopen: (id: Id) => void;
    onrename: (id: Id, title: string) => void;
    onremove: (entry: Entry<Id>) => void;
  }
  let { hidden, label, newLabel, onnew, groups, active, query = $bindable(), empty, onopen, onrename, onremove }: Props = $props();

  let search: HTMLInputElement;
  let menu: Menu;
  let target = $state.raw<Entry<Id> | null>(null);
  let editing = $state.raw<Id | null>(null);

  export function focusSearch() {
    search.focus();
    search.select();
  }

  function openMenu(entry: Entry<Id>, place: Parameters<Menu['open']>[0]) {
    target = entry;
    menu.open(place);
  }

  function finishRename(id: Id, input: HTMLInputElement, save: boolean) {
    if (editing !== id) return;
    editing = null;
    const title = input.value.trim();
    if (save && title) onrename(id, title);
  }

  const select = (input: HTMLInputElement) => {
    input.focus();
    input.select();
  };
</script>

<div class="list" {hidden}>
  <button class="new" title="Ctrl+N" onclick={onnew}><Icon name="plus" />{newLabel}</button>
  <div class="search">
    <Icon name="search" size={16} />
    <input
      bind:this={search}
      bind:value={query}
      type="search"
      placeholder="Szukaj"
      aria-label="Szukaj"
      title="Ctrl+K"
      spellcheck="false"
      onkeydown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        query = '';
      }}
    />
  </div>

  <nav aria-label={label}>
    {#each groups as group (group.key ?? group.label)}
      <section style:contain-intrinsic-height="auto {group.items.length * 34 + 34}px">
        <h2 title={group.key}>{group.label}</h2>
        <ul>
          {#each group.items as entry (entry.id)}
            <li class={{ active: entry.id === active }}>
              {#if editing === entry.id}
                <input
                  {@attach select}
                  class="rename"
                  aria-label="Nazwa"
                  value={entry.title}
                  onblur={(event) => finishRename(entry.id, event.currentTarget, true)}
                  onkeydown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Enter' || event.key === 'Escape') {
                      finishRename(entry.id, event.currentTarget, event.key === 'Enter');
                    }
                  }}
                />
              {:else}
                <button
                  class="entry"
                  aria-current={entry.id === active ? 'page' : undefined}
                  title={entry.title}
                  onclick={() => onopen(entry.id)}
                  oncontextmenu={(event) => {
                    event.preventDefault();
                    openMenu(entry, { x: event.clientX, y: event.clientY });
                  }}
                >{entry.title}</button>
                {#if entry.waiting}
                  <span class="mark waiting" role="img" aria-label="Czeka na Twoją decyzję" title="Czeka na Twoją decyzję"></span>
                {:else if entry.busy}
                  <span class="mark" role="img" aria-label="Trwa odpowiedź" title="Trwa odpowiedź"></span>
                {/if}
                <button class="more" aria-label="Opcje: {entry.title}" onclick={(event) => openMenu(entry, event.currentTarget)}>
                  <Icon name="dots" size={16} />
                </button>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {:else}
      <p>{query.trim() ? 'Nic nie znaleziono' : empty}</p>
    {/each}
  </nav>
</div>

<Menu bind:this={menu} label="Opcje">
  <button role="menuitem" onclick={() => (editing = target!.id)}><Icon name="pencil" size={16} />Zmień nazwę</button>
  <button role="menuitem" class="danger" onclick={() => onremove(target!)}><Icon name="trash" size={16} />Usuń</button>
</Menu>

<style>
  .list {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  .new {
    display: flex;
    align-items: center;
    gap: 9px;
    margin: 0 8px;
    padding: 7px 10px;
    border-radius: 9px;
    font-weight: 500;
  }
  .new :global(svg) {
    color: var(--accent-text);
  }
  .new:hover,
  li:hover,
  li:focus-within {
    background: var(--hover);
  }
  .search {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 2px 8px 8px;
    padding: 0 10px 0 11px;
    border-radius: 9px;
    color: var(--text-2);
  }
  .search:hover,
  .search:focus-within {
    background: var(--hover);
  }
  .search input {
    flex: 1;
    min-width: 0;
    padding: 7px 0;
    border: 0;
    outline: 0;
    background: none;
    color: var(--text);
    font: inherit;
  }
  .search input::placeholder {
    color: var(--text-2);
  }
  nav {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 8px 12px;
  }
  section {
    content-visibility: auto;
  }
  h2 {
    margin: 0;
    overflow: hidden;
    padding: 12px 10px 4px;
    color: var(--text-2);
    font-size: 12px;
    font-weight: 500;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    position: relative;
    display: flex;
    align-items: center;
    height: 33px;
    margin-bottom: 1px;
    border-radius: 9px;
  }
  li.active {
    background: var(--selected);
  }
  .entry {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0 10px;
    overflow: hidden;
    border-radius: 9px;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .more {
    display: none;
    place-items: center;
    width: 26px;
    height: 26px;
    margin-right: 4px;
    border-radius: 7px;
    color: var(--text-2);
  }
  .more:hover {
    background: var(--hover);
    color: var(--text);
  }
  li:hover .more,
  li:focus-within .more {
    display: grid;
  }
  .mark {
    flex: none;
    width: 7px;
    height: 7px;
    margin: 0 11px;
    border-radius: 50%;
    background: var(--accent);
    animation: pulse 1.2s ease-in-out infinite;
  }
  .waiting {
    outline: 3px solid color-mix(in srgb, var(--accent) 28%, transparent);
    animation: none;
  }
  li:hover .mark {
    display: none;
  }
  .rename {
    flex: 1;
    min-width: 0;
    height: 27px;
    margin: 0 4px;
    padding: 0 6px;
    border: 1px solid var(--border-strong);
    border-radius: 7px;
    outline: 0;
    background: var(--surface);
    color: inherit;
    font: inherit;
  }
  p {
    padding: 14px 10px;
    margin: 0;
    color: var(--text-2);
  }
</style>
