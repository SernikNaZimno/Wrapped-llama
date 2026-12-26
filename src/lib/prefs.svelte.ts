/** Wybory użytkownika, które przeżywają ponowne uruchomienie. */
const KEY = 'ustawienia';

const DEFAULTS = {
  mode: 'chat' as 'chat' | 'code',
  chatModel: '',
  chatContext: 16384,
  think: true,
  codeModel: '',
  codeContext: 32768,
  folder: '',
};
type Prefs = typeof DEFAULTS;

function read(): Prefs {
  const prefs = { ...DEFAULTS };
  try {
    const saved: Partial<Prefs> = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    for (const key of Object.keys(DEFAULTS) as (keyof Prefs)[]) {
      if (typeof saved[key] === typeof DEFAULTS[key]) Object.assign(prefs, { [key]: saved[key] });
    }
  } catch {
    // Uszkodzony zapis: zostają ustawienia domyślne.
  }
  return prefs;
}

export const prefs = $state(read());

$effect.root(() => {
  $effect(() => localStorage.setItem(KEY, JSON.stringify(prefs)));
});
