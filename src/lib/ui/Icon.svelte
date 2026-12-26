<script lang="ts" module>
  const ICONS = {
    alert: 'M12 9v4M12 16.5h.01M10.3 4.3 2.7 17.5a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z',
    bulb: 'M9.5 18h5M10.5 21h3M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3Z',
    check: 'm5 12.5 4.5 4.5L19 7.5',
    close: 'm6.5 6.5 11 11m0-11-11 11',
    copy: 'M9 9h10.5v10.5H9zM5.5 15H4.5V4.5H15v1',
    dots: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
    down: 'm7 10 5 5 5-5',
    folder: 'M3.5 18V6.5A1.5 1.5 0 0 1 5 5h4l2.2 2.5H19A1.5 1.5 0 0 1 20.5 9v9a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18Z',
    image: 'M5.5 4.5h13a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V6a1.5 1.5 0 0 1 1.5-1.5ZM4.5 17l4.7-4.7 3.3 3.3 2.2-2.2 4.8 4.6M15 9h.01',
    pencil: 'M4.5 19.5h3.8L19.2 8.6l-3.8-3.8L4.5 15.7v3.8Zm8.7-12.5 3.8 3.8',
    plus: 'M12 5.5v13M5.5 12h13',
    retry: 'M4.5 12a7.5 7.5 0 1 0 2.3-5.4M4.5 4.5v3.8h3.8',
    search: 'M10.8 17.1a6.3 6.3 0 1 0 0-12.6 6.3 6.3 0 0 0 0 12.6Zm4.6-1.7 4.1 4.1',
    trash: 'M4.5 7h15M9.5 7V4.5h5V7M6.3 7l.9 12.5h9.6L17.7 7M10.2 11v4.8M13.8 11v4.8',
    up: 'M12 18.5v-13M6.5 11 12 5.5l5.5 5.5',
  };
  export type IconName = keyof typeof ICONS;
</script>

<script lang="ts">
  let { name, size = 18 }: { name: IconName; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" class={{ dots: name === 'dots' }}>
  <path d={ICONS[name]} />
</svg>

<style>
  svg {
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.7;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .dots {
    stroke-width: 2.6;
  }
</style>
