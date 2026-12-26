export type Shortcut = 'new' | 'search' | 'chat' | 'code' | 'stop';

const WITH_CTRL: Record<string, Shortcut> = { n: 'new', k: 'search', 1: 'chat', 2: 'code' };

/** Windows zgłasza AltGr jako Ctrl+Alt, więc samo `ctrlKey` nie wystarczy: „ń” otwierałoby nowy czat. */
const onlyCtrl = (event: KeyboardEvent) => event.ctrlKey && !event.altKey && !event.metaKey;

export function shortcut(event: KeyboardEvent): Shortcut | null {
  if (event.key === 'Escape') return 'stop';
  if (!onlyCtrl(event) || event.shiftKey) return null;
  return WITH_CTRL[event.key.toLowerCase()] ?? null;
}

/** Klawisze przeglądarki bez sensu w oknie aplikacji: przeładowanie, druk, zapis i źródło strony. */
export function blockedBrowserKey(event: KeyboardEvent): boolean {
  return event.key === 'F5' || (onlyCtrl(event) && ['r', 'p', 's', 'u'].includes(event.key.toLowerCase()));
}
