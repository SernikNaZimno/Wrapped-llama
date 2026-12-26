<script lang="ts">
  import { openUrl } from '@tauri-apps/plugin-opener';
  import { report } from '../ui/notices.svelte';
  import './markdown.css';
  import { blocks, renderBlock } from './render';

  let { text, live = false }: { text: string; live?: boolean } = $props();

  let split = false;
  let previous: string[] = [];
  const parts = $derived.by(() => {
    // Odpowiedź rysowana na żywo zostaje w kawałkach także po napisaniu, żeby nie znikało zaznaczenie.
    split ||= live;
    return split ? (previous = blocks(text, previous)) : [text];
  });

  function onclick(event: MouseEvent) {
    const target = event.target as Element;
    const link = target.closest('a');
    if (link) {
      // Okno aplikacji nigdzie nie przechodzi; strony otwiera przeglądarka.
      event.preventDefault();
      if (/^(https?|mailto):/i.test(link.getAttribute('href') ?? '')) openUrl(link.href).catch(report);
      return;
    }
    const button = target.closest<HTMLElement>('[data-copy]');
    if (button) void copy(button);
  }

  async function copy(button: HTMLElement) {
    await navigator.clipboard.writeText(button.closest('.code')?.querySelector('pre')?.textContent ?? '').catch(report);
    button.textContent = 'Skopiowano';
    setTimeout(() => (button.textContent = 'Kopiuj'), 1500);
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="md" {onclick}>
  {#each parts as raw, index (index)}
    <!-- Osobno, bo inaczej każda zmiana liczby kawałków rysowałaby od nowa wszystkie. -->
    {const final = $derived(!live || index < parts.length - 1)}
    {@html renderBlock(raw, final)}
  {/each}
</div>
