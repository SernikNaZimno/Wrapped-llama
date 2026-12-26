<script lang="ts" module>
  const ICONS = {
    agent: 'M12 4v3M9.5 11.8v1.4M14.5 11.8v1.4M6.5 7h11A1.5 1.5 0 0 1 19 8.5V17a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 17V8.5A1.5 1.5 0 0 1 6.5 7Z',
    alert: 'M12 9v4M12 16.5h.01M10.3 4.3 2.7 17.5a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z',
    bulb: 'M9.5 18h5M10.5 21h3M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3Z',
    check: 'm5 12.5 4.5 4.5L19 7.5',
    close: 'm6.5 6.5 11 11m0-11-11 11',
    copy: 'M9 9h10.5v10.5H9zM5.5 15H4.5V4.5H15v1',
    cube: 'm12 3.5 7.5 4.2v8.6L12 20.5l-7.5-4.2V7.7L12 3.5ZM12 12l7.5-4.3M12 12v8.5M12 12 4.5 7.7',
    dots: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
    down: 'm7 10 5 5 5-5',
    file: 'M13.5 3.5H7A1.5 1.5 0 0 0 5.5 5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8.5l-5-5Zm0 0v5h5',
    folder: 'M3.5 18V6.5A1.5 1.5 0 0 1 5 5h4l2.2 2.5H19A1.5 1.5 0 0 1 20.5 9v9a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18Z',
    globe: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17ZM3.5 12h17M12 3.5c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5s1.1-6.1 3.4-8.5',
    image: 'M5.5 4.5h13a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V6a1.5 1.5 0 0 1 1.5-1.5ZM4.5 17l4.7-4.7 3.3 3.3 2.2-2.2 4.8 4.6M15 9h.01',
    list: 'M9.5 6.5h10M9.5 12h10M9.5 17.5h10M4.8 6.5h.01M4.8 12h.01M4.8 17.5h.01',
    pencil: 'M4.5 19.5h3.8L19.2 8.6l-3.8-3.8L4.5 15.7v3.8Zm8.7-12.5 3.8 3.8',
    plus: 'M12 5.5v13M5.5 12h13',
    question: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17ZM9.7 9.7a2.3 2.3 0 1 1 3.3 2.1c-.7.3-1 .8-1 1.5v.2M12 16.3h.01',
    retry: 'M4.5 12a7.5 7.5 0 1 0 2.3-5.4M4.5 4.5v3.8h3.8',
    search: 'M10.8 17.1a6.3 6.3 0 1 0 0-12.6 6.3 6.3 0 0 0 0 12.6Zm4.6-1.7 4.1 4.1',
    shield: 'M12 3.5 5.5 6v5.5c0 4 2.6 7 6.5 9 3.9-2 6.5-5 6.5-9V6L12 3.5Z',
    terminal: 'm5 7.5 4.5 4.5L5 16.5M12 17h7',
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
