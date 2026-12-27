<script lang="ts">
  import Markdown from '../markdown/Markdown.svelte';
  import type { Message } from '../types';
  import Bubble from '../ui/Bubble.svelte';
  import Icon from '../ui/Icon.svelte';
  import { report } from '../ui/notices.svelte';
  import Problem from '../ui/Problem.svelte';
  import Thinking from '../ui/Thinking.svelte';
  import Waiting from '../ui/Waiting.svelte';
  import { formatCount, speed, withAdvice } from '../util/format';

  /** `onretry` jest tylko przy ostatniej odpowiedzi, bo tylko ją można napisać od nowa. */
  let { message, onretry }: { message: Message; onretry?: () => void } = $props();

  const writing = $derived(message.status === 'streaming');
  const thinking = $derived(writing && !message.content);
  let copied = $state(false);

  async function copy() {
    await navigator.clipboard.writeText(message.content).catch(report);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }
</script>

{#if message.role === 'user'}
  <Bubble text={message.content} images={message.images.map((id) => `http://img.localhost/${id}`)} />
{:else}
  <div class="reply" data-role="assistant">
    {#if message.thinking}
      <Thinking text={message.thinking} live={thinking} />
    {:else if thinking}
      <Waiting since={message.createdAt} />
    {/if}

    {#if message.content}<Markdown text={message.content} live={writing} />{/if}

    {#if message.stats?.cut}
      <p class="cut">Odpowiedź urwała się na limicie długości. Pomoże większy kontekst albo nowa rozmowa.</p>
    {/if}

    {#if message.status === 'error'}
      <Problem action="Ponów" onaction={onretry}>{withAdvice(message.error ?? '')}</Problem>
    {/if}

    {#if !writing}
      <div class={['actions', onretry && 'last']}>
        {#if message.content}
          <button class="icon" aria-label="Kopiuj odpowiedź" title="Kopiuj" onclick={copy}>
            <Icon name={copied ? 'check' : 'copy'} size={16} />
          </button>
        {/if}
        {#if onretry && message.status !== 'error'}
          <button class="icon" aria-label="Ponów" title="Napisz od nowa" onclick={onretry}><Icon name="retry" size={16} /></button>
        {/if}
        {#if message.status === 'stopped'}<span>Zatrzymano</span>{/if}
        {#if message.stats}
          {const { promptTokens, replyTokens, context } = $derived(message.stats)}
          <span title="Szybkość pisania i zajęta część kontekstu. Po zapełnieniu model zapomina początek rozmowy.">
            {[message.model, speed(message.stats), `${formatCount(promptTokens + replyTokens)} z ${formatCount(context)} tokenów`]
              .filter(Boolean)
              .join(' · ')}
          </span>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .reply {
    margin-bottom: 26px;
  }
  .reply > :global([role='alert']) {
    margin-top: 12px;
  }
  .cut {
    margin: 10px 0 0;
    color: var(--text-2);
    font-size: 14px;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 30px;
    margin: 4px 0 0 -7px;
    color: var(--text-2);
    font-size: 12.5px;
    opacity: 0;
    transition: opacity 0.12s;
  }
  .actions.last,
  .reply:hover .actions,
  .actions:focus-within {
    opacity: 1;
  }
  .actions span {
    margin-left: 8px;
  }
</style>
