<script lang="ts">
  import Markdown from '../markdown/Markdown.svelte';
  import Icon from '../ui/Icon.svelte';
  import { diffLines } from '../util/diff';
  import { formatDuration } from '../util/format';
  import Diff from './Diff.svelte';
  import Output from './Output.svelte';
  import { describeTool } from './tools';
  import type { ToolItem } from './transcript';
  import Transcript from './Transcript.svelte';

  interface Props {
    tool: ToolItem;
    folder: string;
    /** Narzędzia, które czekają na zgodę; podgląd jest wtedy przy pytaniu. */
    asking: string[];
  }
  let { tool, folder, asking }: Props = $props();

  const { icon, label, target, details } = $derived(describeTool(tool, folder));
  const waiting = $derived(asking.includes(tool.id));
  const diffs = $derived(tool.diffs.map(({ oldText, newText }) => diffLines(oldText, newText)));
  const count = (kind: 'add' | 'del') => diffs.flat().filter((line) => line.kind === kind).length;
  const added = $derived(count('add'));
  const removed = $derived(count('del'));
  const plan = $derived(tool.name === 'exit_plan_mode' ? String(tool.input.plan ?? '') : '');
  // Podgląd zmian mówi więcej niż „zapisano”, a odpowiedź podagenta jest już ostatnim z jego kroków.
  const output = $derived(tool.status === 'failed' || (diffs.length === 0 && tool.children.length === 0) ? tool.output : '');
  const empty = $derived(!details && !plan && !output && diffs.length === 0 && tool.children.length === 0);
  // Zmiany w plikach widać od razu, resztę po kliknięciu.
  let choice = $state<boolean | null>(null);
  const open = $derived(!empty && (choice ?? (diffs.length > 0 && !waiting && tool.status !== 'cancelled')));
</script>

{#snippet content(text: string, command = false)}
  {#if tool.name === 'agent'}
    <div class="text"><Markdown {text} /></div>
  {:else}
    <Output {text} {command} />
  {/if}
{/snippet}

<div class="tool" data-tool={tool.name}>
  <button aria-expanded={open} disabled={empty} onclick={() => (choice = !open)}>
    <Icon name={icon} size={16} />
    <span class="label">{label}</span>
    <span class="target" title={tool.path ?? target}>{target}</span>
    {#if added > 0}<span class="count added">+{added}</span>{/if}
    {#if removed > 0}<span class="count removed">−{removed}</span>{/if}
    <span class={['state', tool.status]}>
      {#if waiting}Czeka na Ciebie
      {:else if tool.status === 'running' || tool.status === 'pending'}<span class="dot" role="img" aria-label="Trwa"></span>
      {:else if tool.status === 'failed'}{tool.exitCode ? `Kod ${tool.exitCode}` : 'Błąd'}
      {:else if tool.status === 'cancelled'}Anulowano
      {:else if (tool.durationMs ?? 0) >= 1000}{formatDuration(tool.durationMs!)}
      {/if}
    </span>
  </button>
  {#if open}
    <div class="details">
      {#if plan}
        <div class="text"><Markdown text={plan} /></div>
      {:else}
        {#if details}{@render content(details, tool.name === 'run_shell_command')}{/if}
        {#each diffs as lines, index (index)}<Diff {lines} />{/each}
        {#if tool.children.length > 0}
          <div class="text"><Transcript items={tool.children} {folder} {asking} /></div>
        {/if}
        {#if output}{@render content(output)}{/if}
      {/if}
    </div>
  {/if}
</div>

<style>
  .tool {
    margin-bottom: 8px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface);
    font-size: 14px;
  }
  button {
    display: flex;
    align-items: center;
    gap: 9px;
    box-sizing: border-box;
    width: 100%;
    padding: 7px 13px;
    border-radius: 12px;
    text-align: left;
  }
  button:hover:not(:disabled) {
    background: var(--hover);
  }
  button > :global(svg) {
    color: var(--text-2);
  }
  .label {
    flex: none;
    font-weight: 500;
  }
  .target {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--text-2);
    font: 12.5px var(--mono);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .count {
    flex: none;
    font: 12.5px var(--mono);
  }
  .added {
    color: var(--ok);
  }
  .removed {
    color: var(--danger);
  }
  .state {
    flex: none;
    color: var(--text-2);
    font-size: 12.5px;
  }
  .state.failed {
    color: var(--danger);
  }
  .state:empty {
    display: none;
  }
  .dot {
    display: block;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
    animation: pulse 1.2s ease-in-out infinite;
  }
  .details {
    overflow: hidden;
    border-top: 1px solid var(--border);
    border-radius: 0 0 12px 12px;
    background: var(--code-bg);
  }
  .details > :global(* + *) {
    border-top: 1px solid var(--border);
  }
  .text {
    padding: 12px 14px 4px;
  }
</style>
