<script lang="ts">
  import Markdown from '../markdown/Markdown.svelte';
  import Icon from '../ui/Icon.svelte';
  import { diffLines } from '../util/diff';
  import Diff from './Diff.svelte';
  import Output from './Output.svelte';
  import { choices } from './permissions';
  import Questions from './Questions.svelte';
  import type { Permission } from './store.svelte';
  import { describeTool, remarks } from './tools';

  interface Props {
    permission: Permission;
    folder: string;
    onanswer: (optionId: string, answers?: Record<string, string>) => void;
  }
  let { permission, folder, onanswer }: Props = $props();

  const tool = $derived(permission.tool);
  const { icon, question, target, details } = $derived(describeTool(tool, folder));
  const { place, note } = $derived(remarks(tool, folder));
  const command = $derived(tool.name === 'run_shell_command');
  const buttons = $derived(choices(tool.name, permission.options));
  const refusal = $derived(permission.options.find(({ kind }) => kind.startsWith('reject'))?.optionId ?? 'cancel');
</script>

<section aria-label="Prośba agenta">
  <header>
    <Icon name={icon} />
    <strong role="alert">{question}</strong>
    <!-- Komendę widać niżej w całości. -->
    <span title={tool.path ?? target}>{command ? tool.input.description : target}</span>
  </header>
  {#if permission.questions.length > 0}
    <Questions questions={permission.questions} onsubmit={(answers) => onanswer('proceed_once', answers)} onskip={() => onanswer(refusal)} />
  {:else}
    <div class="preview">
      {#if tool.name === 'exit_plan_mode' || tool.name === 'agent'}
        <div class="text"><Markdown text={String(tool.input.plan ?? details)} /></div>
      {:else}
        {#if details && (command || tool.diffs.length === 0)}<Output text={details} {command} />{/if}
        {#each tool.diffs as { oldText, newText }, index (index)}<Diff lines={diffLines(oldText, newText)} />{/each}
      {/if}
    </div>
    {#if place || note}
      <div class="remarks">
        {#if place}<p>{place}</p>{/if}
        {#if note}
          <!-- Przy komendach i plikach to ostrzeżenia, a gdzie indziej treść samej prośby. -->
          <p class="note">{#if command || tool.diffs.length > 0}<Icon name="alert" size={16} />{/if}<span>{note}</span></p>
        {/if}
      </div>
    {/if}
    <div class="buttons">
      {#each buttons as { id, label, hint, primary } (id)}
        <button class={primary ? 'primary' : 'secondary'} title={hint} onclick={() => onanswer(id)}>{label}</button>
      {/each}
    </div>
  {/if}
</section>

<style>
  section {
    overflow: hidden;
    border: 1px solid var(--border-strong);
    border-radius: 18px;
    background: var(--surface);
    box-shadow: var(--shadow);
    font-size: 14px;
  }
  header {
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 12px 16px 10px;
  }
  header > :global(svg) {
    color: var(--accent-text);
  }
  strong {
    flex: none;
    font-weight: 600;
  }
  header span {
    min-width: 0;
    overflow: hidden;
    color: var(--text-2);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .preview {
    max-height: 42vh;
    overflow-y: auto;
    border-block: 1px solid var(--border);
    background: var(--code-bg);
  }
  .preview:empty {
    display: none;
  }
  .text {
    padding: 12px 16px;
  }
  .remarks {
    max-height: 24vh;
    overflow-y: auto;
    padding: 10px 16px 0;
    color: var(--text-2);
    overflow-wrap: anywhere;
  }
  .remarks p {
    margin: 0;
  }
  .note {
    display: flex;
    gap: 8px;
    color: var(--text);
    white-space: pre-line;
  }
  .note > :global(svg) {
    flex: none;
    margin-top: 2px;
    color: var(--danger);
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 14px;
  }
  .buttons button {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
