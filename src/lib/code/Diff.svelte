<script lang="ts">
  import type { DiffLine } from '../util/diff';

  let { lines }: { lines: DiffLine[] } = $props();

  const SIGNS = { same: ' ', add: '+', del: '−', gap: '' };
  /** Dłuższe linie, np. w zminifikowanych plikach, i tak są nieczytelne, a spowalniają okno. */
  const MAX_LINE = 1000;
  let limit = $state(400);
</script>

{#if lines.length === 0}
  <p>Treść się nie zmienia.</p>
{:else}
  <div class="diff">
    <div class="lines">
      {#each lines.slice(0, limit) as { kind, text, number }, index (index)}
        <div class={kind}>
          <span class="number">{number}</span><span class="sign">{SIGNS[kind]}</span>{text.length > MAX_LINE ? `${text.slice(0, MAX_LINE)}…` : text}
        </div>
      {/each}
    </div>
  </div>
  {#if lines.length > limit}
    <button class="link" onclick={() => (limit += 2000)}>Pokaż więcej (jeszcze {lines.length - limit})</button>
  {/if}
{/if}

<style>
  .diff {
    overflow: auto;
    max-height: 360px;
    padding: 6px 0;
    font: 12.5px/1.55 var(--mono);
  }
  /* Tło linii sięga tak daleko jak najdłuższa z nich. */
  .lines {
    width: max-content;
    min-width: 100%;
  }
  .lines > div {
    min-height: 1.55em;
    padding-right: 14px;
    white-space: pre;
  }
  .add {
    background: var(--added);
  }
  .del {
    background: var(--removed);
  }
  .gap {
    height: 9px;
    min-height: 0;
    margin: 4px 0;
    background: var(--surface-2);
  }
  .number,
  .sign {
    display: inline-block;
    color: var(--text-2);
    user-select: none;
  }
  .number {
    width: 4.5ch;
    text-align: right;
  }
  .sign {
    width: 3.2ch;
    text-align: center;
  }
  p {
    margin: 0;
    padding: 10px 14px;
    color: var(--text-2);
  }
  .link {
    margin: 4px 14px 10px;
    font-size: 13px;
  }
</style>
