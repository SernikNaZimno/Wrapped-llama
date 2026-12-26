<script lang="ts">
  import type { Snippet } from 'svelte';
  import logo from '../../../src-tauri/icons/icon.svg';

  interface Props {
    /** Powitanie widoczne, dopóki rozmowa się nie zaczęła. */
    welcome: string | null;
    onfiles: (files: FileList) => void;
    children: Snippet;
    bottom: Snippet;
  }
  let { welcome, onfiles, children, bottom }: Props = $props();
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class={['panel', welcome && 'new']} ondrop={(event) => event.dataTransfer && onfiles(event.dataTransfer.files)}>
  {#if welcome}
    <div class="welcome">
      <img src={logo} alt="" width="60" height="60" />
      <h1>{welcome}</h1>
    </div>
  {:else}
    {@render children()}
  {/if}
  <div class="bottom">{@render bottom()}</div>
</div>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .new {
    justify-content: center;
    padding-bottom: 9vh;
    box-sizing: border-box;
  }
  .welcome {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 16px;
    margin-bottom: 26px;
    padding: 0 18px;
    user-select: none;
  }
  h1 {
    margin: 0;
    font: 400 32px/1.2 var(--serif);
    letter-spacing: -0.01em;
  }
  .bottom {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    width: 100%;
    max-width: var(--column);
    box-sizing: border-box;
    margin: 0 auto;
    padding: 0 18px 18px;
  }
</style>
