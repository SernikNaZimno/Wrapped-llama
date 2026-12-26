<script lang="ts">
  /** Wiadomość użytkownika. `images` to adresy obrazów. */
  let { text, images = [] }: { text: string; images?: string[] } = $props();
</script>

<div class="user" data-role="user">
  {#each images as url, index (index)}
    <img src={url} alt="Obraz z wiadomości" />
  {/each}
  {#if text}<div class="bubble">{text}</div>{/if}
</div>

<style>
  .user {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 8px;
    margin: 22px 0 22px 60px;
  }
  .user:first-child {
    margin-top: 0;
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
</style>
