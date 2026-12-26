<script lang="ts">
  import { formatDuration } from '../util/format';

  /** Pierwsze słowo może przyjść po minucie, gdy model dopiero wczytuje się do pamięci. */
  let { since, label = 'Czekam na model…' }: { since: number; label?: string } = $props();

  let now = $state(Date.now());
  const seconds = $derived(Math.floor((now - since) / 1000));

  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });
</script>

<div role="status">
  <span class="dot"></span>
  {#if seconds >= 3}<span>{label} {formatDuration(seconds * 1000)}</span>{/if}
</div>

<style>
  div {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 26px;
    color: var(--text-2);
    font-size: 14px;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--accent);
    animation: pulse 1.2s ease-in-out infinite;
  }
</style>
