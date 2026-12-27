<script lang="ts">
  import type { Question } from './store.svelte';

  interface Props {
    questions: Question[];
    /** Odpowiedzi pod numerami pytań. */
    onsubmit: (answers: Record<string, string>) => void;
    onskip: () => void;
  }
  let { questions, onsubmit, onskip }: Props = $props();

  // svelte-ignore state_referenced_locally
  const picked = $state(questions.map(() => [] as string[]));
  // svelte-ignore state_referenced_locally
  const own = $state(questions.map(() => ''));
  const answers = $derived(questions.map((_, index) => [...picked[index]!, own[index]!.trim()].filter(Boolean).join(', ')));

  function toggle(index: number, label: string, multiple: boolean) {
    const chosen = picked[index]!;
    if (!multiple) {
      picked[index] = [label];
      own[index] = '';
    } else {
      picked[index] = chosen.includes(label) ? chosen.filter((other) => other !== label) : [...chosen, label];
    }
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    onsubmit(Object.fromEntries(answers.map((answer, index) => [index, answer])));
  }
</script>

<form onsubmit={submit}>
  <div class="questions">
    {#each questions as { question, options, multiSelect }, index (index)}
      <fieldset>
        <legend>{question}</legend>
        {#each options as { label, description }, choice (choice)}
          <label>
            <input
              type={multiSelect ? 'checkbox' : 'radio'}
              name="pytanie-{index}"
              checked={picked[index]!.includes(label)}
              onchange={() => toggle(index, label, multiSelect)}
            />
            <span>{label}{#if description}<small>{description}</small>{/if}</span>
          </label>
        {/each}
        <input
          class="own"
          type="text"
          placeholder="Własna odpowiedź"
          aria-label="Własna odpowiedź: {question}"
          spellcheck="false"
          bind:value={own[index]}
          oninput={() => multiSelect || (picked[index] = [])}
        />
      </fieldset>
    {/each}
  </div>
  <div class="buttons">
    <button type="button" class="secondary" onclick={onskip}>Pomiń</button>
    <button type="submit" class="primary" disabled={!answers.every(Boolean)}>Odpowiedz</button>
  </div>
</form>

<style>
  .questions {
    max-height: 42vh;
    overflow-y: auto;
    padding: 0 16px;
  }
  fieldset {
    margin: 0 0 14px;
    padding: 0;
    border: 0;
  }
  legend {
    padding: 0 0 4px;
    font-weight: 500;
  }
  label {
    display: flex;
    align-items: baseline;
    gap: 9px;
    margin: 0 -8px;
    padding: 4px 8px;
    border-radius: 8px;
  }
  label:hover {
    background: var(--hover);
  }
  label input {
    margin: 0;
    translate: 0 1px;
  }
  small {
    margin-left: 8px;
    color: var(--text-2);
    font-size: 13px;
  }
  .own {
    box-sizing: border-box;
    width: 100%;
    margin-top: 5px;
    padding: 6px 10px;
    border: 1px solid var(--border);
    border-radius: 9px;
    background: var(--bg);
    color: inherit;
    font: inherit;
  }
  .own::placeholder {
    color: var(--text-2);
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 4px 14px 14px;
  }
</style>
