<script lang="ts">
  import { confirmation } from './confirmation.svelte';

  const question = $derived(confirmation.question);
  const show = (dialog: HTMLDialogElement) => dialog.showModal();
</script>

{#if question}
  <dialog {@attach show} aria-labelledby="pytanie" onclose={() => confirmation.answer(false)}>
    <h2 id="pytanie">{question.title}</h2>
    <p>{question.text}</p>
    <div>
      <button class="secondary" onclick={() => confirmation.answer(false)}>Anuluj</button>
      <button class="primary" onclick={() => confirmation.answer(true)}>{question.action}</button>
    </div>
  </dialog>
{/if}

<style>
  dialog {
    width: min(400px, calc(100vw - 48px));
    box-sizing: border-box;
    padding: 22px 24px 20px;
    border: 1px solid var(--border);
    border-radius: 18px;
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow-menu);
  }
  dialog::backdrop {
    background: rgb(20 16 12 / 0.38);
  }
  h2 {
    margin: 0 0 6px;
    font-size: 17px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  p {
    margin: 0 0 20px;
    color: var(--text-2);
    font-size: 14px;
  }
  div {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
