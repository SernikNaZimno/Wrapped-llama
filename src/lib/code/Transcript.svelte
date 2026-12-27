<script lang="ts">
  import Markdown from '../markdown/Markdown.svelte';
  import Bubble from '../ui/Bubble.svelte';
  import Icon from '../ui/Icon.svelte';
  import Problem from '../ui/Problem.svelte';
  import Thinking from '../ui/Thinking.svelte';
  import { withAdvice } from '../util/format';
  import { pictureUrl } from '../util/images';
  import ToolCall from './ToolCall.svelte';
  import type { Item } from './transcript';

  interface Props {
    items: Item[];
    folder: string;
    asking: string[];
    /** Ostatni tekst jeszcze się pisze. */
    live?: boolean;
    /** Powtarza ostatnie polecenie, gdy skończyło się błędem. */
    onretry?: () => void;
  }
  let { items, folder, asking, live = false, onretry }: Props = $props();
</script>

{#each items as item, index (index)}
  {const last = $derived(index === items.length - 1)}
  {#if item.type === 'user'}
    <Bubble text={item.text} images={item.images?.map(pictureUrl)} />
  {:else if item.type === 'assistant'}
    <div class="text" data-role="assistant"><Markdown text={item.text} live={live && last} /></div>
  {:else if item.type === 'thought'}
    <Thinking text={item.text} live={live && last} />
  {:else if item.type === 'tool'}
    <ToolCall tool={item} {folder} {asking} />
  {:else if item.type === 'plan'}
    <ul>
      {#each item.entries as { content, status }, step (step)}
        <li class={status}><span class="mark">{#if status === 'completed'}<Icon name="check" size={13} />{/if}</span>{content}</li>
      {/each}
    </ul>
  {:else if item.type === 'notice' && item.kind === 'error'}
    <div class="problem"><Problem action="Ponów" onaction={last ? onretry : undefined}>{withAdvice(item.text)}</Problem></div>
  {:else if item.type === 'notice'}
    <p>{item.text}</p>
  {/if}
{/each}

<style>
  .text {
    margin: 6px 0 16px;
  }
  .problem {
    margin: 12px 0 16px;
  }
  p {
    margin: 10px 0 18px;
    color: var(--text-2);
    font-size: 13px;
  }
  ul {
    margin: 0 0 12px;
    padding: 11px 14px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface);
    font-size: 14px;
    list-style: none;
  }
  li {
    display: flex;
    gap: 10px;
    padding: 2px 0;
  }
  .mark {
    display: grid;
    flex: none;
    place-items: center;
    width: 15px;
    height: 15px;
    margin-top: 3px;
    border: 1.5px solid var(--border-strong);
    border-radius: 50%;
  }
  .in_progress {
    font-weight: 600;
  }
  .in_progress .mark {
    border-color: var(--accent-text);
    background: radial-gradient(var(--accent-text) 38%, transparent 42%);
  }
  .completed {
    color: var(--text-2);
  }
  .completed .mark {
    border-color: transparent;
    background: var(--ok);
    color: var(--surface);
  }
</style>
