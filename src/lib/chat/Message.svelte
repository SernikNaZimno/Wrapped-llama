<script lang="ts">
  import Markdown from '../markdown/Markdown.svelte';
  import type { Message } from '../types';
  import Icon from '../ui/Icon.svelte';
  import { report } from '../ui/notices.svelte';
  import { formatCount, speed } from '../util/format';
  import Waiting from './Waiting.svelte';

  /** `onretry` jest tylko przy ostatniej odpowiedzi, bo tylko ją można napisać od nowa. */
  let { message, onretry }: { message: Message; onretry?: () => void } = $props();

  const writing = $derived(message.status === 'streaming');
  const thinking = $derived(writing && !message.content);
  let showThinking = $state(false);
  let copied = $state(false);

  async function copy() {
    await navigator.clipboard.writeText(message.content).catch(report);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }
</script>

{#if message.role === 'user'}
  <div class="user" data-role="user">
    {#each message.images as id (id)}
      <img src="http://img.localhost/{id}" alt="Obraz z wiadomości" />
    {/each}
    {#if message.content}<div class="bubble">{message.content}</div>{/if}
  </div>
{:else}
  <div class="reply" data-role="assistant">
    {#if message.thinking}
      <details class="thinking" bind:open={showThinking}>
        <summary class={{ live: thinking }}><Icon name="bulb" size={16} />{thinking ? 'Myślę…' : 'Myślenie'}</summary>
        {#if showThinking}<div><Markdown text={message.thinking} live={thinking} /></div>{/if}
      </details>
    {:else if thinking}
      <Waiting since={message.createdAt} />
    {/if}

    {#if message.content}<Markdown text={message.content} live={writing} />{/if}

    {#if message.status === 'error'}
      <div class="problem" role="alert">
        <Icon name="alert" />
        <span>{message.error}</span>
        {#if onretry}<button class="secondary" onclick={onretry}>Ponów</button>{/if}
      </div>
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
  .user {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 8px;
    margin: 0 0 22px 60px;
  }
  .bubble {
    max-width: 100%;
    box-sizing: border-box;
    padding: 10px 16px;
    border-radius: 18px;
    background: var(--surface-2);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  img {
    max-width: min(320px, 100%);
    max-height: 240px;
    border: 1px solid var(--border);
    border-radius: 14px;
  }
  .reply {
    margin-bottom: 26px;
  }
  .thinking {
    margin-bottom: 12px;
    color: var(--text-2);
    font-size: 14px;
  }
  summary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-left: -8px;
    padding: 4px 10px 4px 8px;
    border-radius: 8px;
    cursor: pointer;
    user-select: none;
  }
  summary:hover {
    background: var(--hover);
  }
  .live {
    animation: pulse 1.6s ease-in-out infinite;
  }
  .thinking div {
    margin: 6px 0 14px;
    padding-left: 14px;
    border-left: 2px solid var(--border);
  }
  .problem {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 12px;
    padding: 9px 10px 9px 14px;
    border: 1px solid var(--danger-border);
    border-radius: 13px;
    background: var(--danger-bg);
    font-size: 14px;
  }
  .problem > :global(svg) {
    color: var(--danger);
  }
  .problem span {
    flex: 1;
    overflow-wrap: anywhere;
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
