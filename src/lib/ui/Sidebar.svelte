<script lang="ts" module>
  export interface Entry<Id> {
    id: Id;
    title: string;
    updatedAt: number;
    /** Trwa odpowiedź. */
    busy?: boolean;
    /** Druga linia, np. nazwa folderu. */
    hint?: string;
  }
</script>

<script lang="ts" generics="Id extends string | number">
  import type { Snippet } from 'svelte';
  import { groupByDate } from '../util/dates';
  import Icon from './Icon.svelte';
  import Menu from './Menu.svelte';

  interface Props {
    mode: 'chat' | 'code';
    onmode: (mode: 'chat' | 'code') => void;
    /** Nazwa listy dla czytników ekranu. */
    label: string;
    newLabel: string;
    onnew: () => void;
    entries: Entry<Id>[];
    active: Id | null;
    query: string;
    empty: string;
    onopen: (id: Id) => void;
    onrename?: (id: Id, title: string) => void;
    onremove: (entry: Entry<Id>) => void;
    footer: Snippet;
  }
  let {
    mode, onmode, label, newLabel, onnew, entries, active, query = $bindable(), empty, onopen, onrename, onremove, footer,
  }: Props = $props();

  let search: HTMLInputElement;
  let menu: Menu;
  let target = $state.raw<Entry<Id> | null>(null);
  let editing = $state.raw<Id | null>(null);

  const TABS = [
    { mode: 'chat', label: 'Czat', hint: 'Ctrl+1' },
    { mode: 'code', label: 'Code', hint: 'Ctrl+2' },
  ] as const;
  const groups = $derived(groupByDate(entries));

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
    if (save && title) onrename?.(id, title);
  }

  const select = (input: HTMLInputElement) => {
    input.focus();
    input.select();
  };
</script>

<aside>
  <div class="tabs" role="tablist" aria-label="Widok">
    {#each TABS as tab (tab.mode)}
      <button role="tab" aria-selected={mode === tab.mode} title={tab.hint} onclick={() => onmode(tab.mode)}>{tab.label}</button>
    {/each}
  </div>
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
    {#each groups as group (group.label)}
      <section style:contain-intrinsic-height="auto {group.items.length * 34 + 34}px">
        <h2>{group.label}</h2>
        <ul>
          {#each group.items as entry (entry.id)}
            <li class={{ active: entry.id === active }}>
              {#if editing === entry.id}
                <input
                  {@attach select}
                  class="rename"
                  aria-label="Nazwa czatu"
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
                  title={entry.hint ? `${entry.title}\n${entry.hint}` : entry.title}
                  onclick={() => onopen(entry.id)}
                  oncontextmenu={(event) => {
                    event.preventDefault();
                    openMenu(entry, { x: event.clientX, y: event.clientY });
                  }}
                >{entry.title}</button>
                {#if entry.busy}<span class="busy" title="Trwa odpowiedź"></span>{/if}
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

  <footer>{@render footer()}</footer>
</aside>

<Menu bind:this={menu} label="Opcje">
  {#if onrename}
    <button role="menuitem" onclick={() => (editing = target!.id)}><Icon name="pencil" size={16} />Zmień nazwę</button>
  {/if}
  <button role="menuitem" class="danger" onclick={() => onremove(target!)}><Icon name="trash" size={16} />Usuń</button>
</Menu>

<style>
  aside {
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--bg-side);
    border-right: 1px solid var(--border);
    font-size: 14px;
    user-select: none;
  }
  .tabs {
    display: flex;
    gap: 3px;
    margin: 8px 12px 10px;
    padding: 3px;
    border-radius: 11px;
    background: var(--track);
  }
  .tabs button {
    flex: 1;
    padding: 4px 0;
    border-radius: 8px;
    color: var(--text-2);
    font-weight: 500;
  }
  .tabs button[aria-selected='true'] {
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 1px 2px rgb(30 20 10 / 0.12);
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
    padding: 12px 10px 4px;
    color: var(--text-2);
    font-size: 12px;
    font-weight: 500;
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
  .busy {
    width: 7px;
    height: 7px;
    margin: 0 11px;
    border-radius: 50%;
    background: var(--accent);
    animation: pulse 1.2s ease-in-out infinite;
  }
  li:hover .busy {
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
  footer {
    padding: 10px 18px 12px;
    border-top: 1px solid var(--border);
    color: var(--text-2);
    font-size: 12.5px;
  }
</style>
