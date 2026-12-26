<script lang="ts">
  import type { Model } from '../types';
  import { formatSize, formatTokens, shortModel } from '../util/format';
  import Icon from './Icon.svelte';
  import Menu from './Menu.svelte';

  interface Props {
    models: Model[];
    selected: Model | null;
    context: number;
    contexts: number[];
    onmodel: (name: string) => void;
    oncontext: (tokens: number) => void;
    onopen?: () => void;
  }
  let { models, selected, context, contexts, onmodel, oncontext, onopen }: Props = $props();

  let menu: Menu;
  const details = (model: Model) =>
    [model.parameterSize, model.quantization, formatSize(model.size)].filter(Boolean).join(' · ');
</script>

<button
  class="chip"
  aria-haspopup="menu"
  aria-label={selected ? `Model: ${selected.name}` : 'Wybierz model'}
  title={selected?.name}
  disabled={models.length === 0}
  onclick={(event) => {
    onopen?.();
    menu.open(event.currentTarget, { above: true, end: true });
  }}
>
  <span>{selected ? shortModel(selected.name) : 'Brak modelu'}</span>
  <Icon name="down" size={15} />
</button>

<Menu bind:this={menu} label="Model">
  {#each models as model (model.name)}
    <button role="menuitemradio" aria-checked={model === selected} onclick={() => onmodel(model.name)}>
      <span class="model">
        <span class="name">{model.name}</span>
        <span class="details">
          {details(model)}{#if model.vision}<span class="tag">obrazy</span>{/if}{#if model.thinking}<span class="tag">myślenie</span>{/if}
        </span>
      </span>
      {#if model === selected}<Icon name="check" size={17} />{/if}
    </button>
  {/each}
  {#if selected}
    <div class="context" role="group" aria-label="Kontekst" data-keep-open>
      <span title="Ile rozmowy model pamięta naraz. Większy kontekst zajmuje więcej pamięci karty i spowalnia odpowiedzi.">
        Kontekst
      </span>
      {#each contexts as tokens (tokens)}
        <button role="menuitemradio" aria-checked={tokens === context} onclick={() => oncontext(tokens)}>
          {formatTokens(tokens)}
        </button>
      {/each}
    </div>
  {/if}
</Menu>

<style>
  .chip span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 220px;
  }
  .model {
    flex: 1;
    min-width: 0;
  }
  .name {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .details {
    color: var(--text-2);
    font-size: 12px;
  }
  .tag {
    margin-left: 6px;
    padding: 1px 6px;
    border-radius: 6px;
    background: var(--surface-2);
  }
  .context {
    display: flex;
    align-items: center;
    gap: 2px;
    margin-top: 6px;
    padding: 8px 4px 2px 10px;
    border-top: 1px solid var(--border);
  }
  .context span {
    margin-right: auto;
    padding-right: 12px;
    color: var(--text-2);
  }
  .context button {
    width: auto;
    padding: 4px 9px;
  }
  .context button[aria-checked='true'] {
    background: var(--surface-2);
    font-weight: 600;
  }
</style>
