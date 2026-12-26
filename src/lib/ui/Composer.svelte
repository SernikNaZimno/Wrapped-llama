<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Draft } from '../chat/store.svelte';
  import type { Attachment } from '../types';
  import { pictureUrl, readImage } from '../util/images';
  import Icon from './Icon.svelte';
  import { notices, report } from './notices.svelte';

  interface Props {
    draft: Draft;
    /** Trwa odpowiedź: zamiast wysyłania jest zatrzymanie. */
    busy: boolean;
    /** Można wysyłać, czyli jest dokąd. */
    ready: boolean;
    placeholder: string;
    /** Bez tego przycisku obrazów nie ma, a wklejony obraz daje wyjaśnienie. */
    images?: boolean;
    onsend: (text: string, images: Attachment[]) => Promise<void>;
    onstop: () => void;
    /** Dodatkowe kontrolki z lewej i z prawej strony dolnego rzędu. */
    left?: Snippet;
    right?: Snippet;
  }
  let { draft, busy, ready, placeholder, images = false, onsend, onstop, left, right }: Props = $props();

  let field: HTMLTextAreaElement;
  let picker: HTMLInputElement;
  let sending = $state(false);
  const empty = $derived(!draft.text.trim() && draft.images.length === 0);

  export const focus = () => field.focus();

  async function submit() {
    if (empty || busy || sending || !ready) return;
    const sent = draft;
    sending = true;
    try {
      await onsend(sent.text.trim(), sent.images);
      sent.clear();
    } catch (error) {
      report(error); // treść zostaje w polu
    } finally {
      sending = false;
    }
  }

  /** Dodaje obrazy z pliku, schowka albo upuszczone na okno. */
  export async function addFiles(files: Iterable<File>) {
    const pictures = [...files].filter((file) => file.type.startsWith('image/'));
    if (pictures.length === 0) return;
    if (!images) return notices.show('Ten model nie obsługuje obrazów. Wybierz model z oznaczeniem „obrazy”.');
    const target = draft;
    for (const picture of pictures) {
      await readImage(picture).then((image) => (target.images = [...target.images, image]), report);
    }
  }

  function onkeydown(event: KeyboardEvent) {
    // `isComposing`: Enter zatwierdza wtedy znak wpisywany przez IME, a nie wiadomość.
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    void submit();
  }

  function onpaste(event: ClipboardEvent) {
    const files = event.clipboardData?.files;
    if (!files?.length || event.clipboardData?.types.includes('text/plain')) return;
    event.preventDefault();
    void addFiles(files);
  }
</script>

<div class="composer">
  {#if draft.images.length > 0}
    <ul>
      {#each draft.images as image (image)}
        <li>
          <img src={pictureUrl(image)} alt="Dodany obraz" />
          <button aria-label="Usuń obraz" onclick={() => (draft.images = draft.images.filter((other) => other !== image))}>
            <Icon name="close" size={13} />
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  <!-- svelte-ignore a11y_autofocus -->
  <textarea
    bind:this={field}
    bind:value={draft.text}
    {placeholder}
    {onkeydown}
    {onpaste}
    rows="1"
    aria-label="Wiadomość"
    autofocus
    spellcheck="false"
  ></textarea>
  <div class="row">
    <div class="side">
      {#if images}
        <button class="icon" aria-label="Dodaj obraz" title="Dodaj obraz" onclick={() => picker.click()}><Icon name="image" /></button>
      {/if}
      <input
        bind:this={picker}
        type="file"
        accept="image/*"
        multiple
        hidden
        onchange={() => {
          void addFiles(picker.files ?? []).then(() => (picker.value = ''));
          field.focus();
        }}
      />
      {@render left?.()}
    </div>
    <div class="side">
      {@render right?.()}
      {#if busy}
        <button class="send" aria-label="Zatrzymaj" title="Zatrzymaj (Esc)" onclick={onstop}><span class="stop"></span></button>
      {:else}
        <button class="send" aria-label="Wyślij" title="Wyślij (Enter)" disabled={empty || sending || !ready} onclick={submit}>
          <Icon name="up" />
        </button>
      {/if}
    </div>
  </div>
</div>

<style>
  .composer {
    padding: 14px 12px 10px;
    border: 1px solid var(--border);
    border-radius: 20px;
    background: var(--surface);
    box-shadow: var(--shadow);
    transition: border-color 0.15s;
  }
  .composer:focus-within {
    border-color: var(--border-strong);
  }
  textarea {
    display: block;
    field-sizing: content;
    box-sizing: border-box;
    width: 100%;
    min-height: 26px;
    max-height: 38vh;
    margin: 0;
    padding: 0 6px;
    border: 0;
    outline: 0;
    background: none;
    color: inherit;
    font: inherit;
    resize: none;
  }
  textarea::placeholder {
    color: var(--text-2);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 10px;
  }
  .side {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }
  .side:last-child {
    margin-left: auto;
  }
  .send {
    display: grid;
    flex: none;
    place-items: center;
    width: 34px;
    height: 34px;
    margin-left: 6px;
    border-radius: 50%;
    background: var(--accent);
    color: #fff;
    transition: background 0.15s;
  }
  .send:hover:not(:disabled) {
    background: var(--accent-hover);
  }
  .send:disabled {
    background: var(--surface-2);
    color: var(--text-2);
  }
  .stop {
    width: 11px;
    height: 11px;
    border-radius: 3px;
    background: currentColor;
  }
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 0 0 12px;
    padding: 0 4px;
    list-style: none;
  }
  li {
    position: relative;
  }
  img {
    display: block;
    width: 68px;
    height: 68px;
    border: 1px solid var(--border);
    border-radius: 12px;
    object-fit: cover;
  }
  li button {
    position: absolute;
    top: -6px;
    right: -6px;
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border: 1px solid var(--border);
    border-radius: 50%;
    background: var(--surface);
  }
</style>
