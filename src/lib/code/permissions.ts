/** Możliwa odpowiedź na prośbę o zgodę, tak jak podaje ją Qwen Code. */
export interface Option {
  optionId: string;
  name: string;
  kind: string;
}

export interface Choice {
  id: string;
  label: string;
  hint?: string;
  primary: boolean;
}

/** Tryby Qwen Code: co agent robi sam, a o co pyta. */
export const MODES = [
  { id: 'plan', name: 'Plan', hint: 'Czyta i układa plan, niczego nie zmienia' },
  { id: 'default', name: 'Pytaj o zgodę', hint: 'Pyta przed zmianą plików i komendami' },
  { id: 'auto-edit', name: 'Zmiany bez pytania', hint: 'Pliki zmienia sam, pyta o komendy' },
  { id: 'auto', name: 'Auto', hint: 'Model ocenia, co jest bezpieczne, i pyta o resztę' },
  { id: 'yolo', name: 'Bez pytania', hint: 'Robi wszystko sam, także uruchamia komendy' },
];

export const modeName = (id: string) => MODES.find((mode) => mode.id === id)?.name ?? id;

/** Przyciski od odmowy do najbardziej typowej zgody. */
export function choices(tool: string, options: Option[]): Choice[] {
  // Zatwierdzony plan może wrócić do trybu sprzed planowania; jego nazwa jest w nawiasie.
  const previous = /\((.+)\)$/.exec(options.find(({ optionId }) => optionId === 'restore_previous')?.name ?? '')?.[1];
  const main = previous ? 'restore_previous' : 'proceed_once';
  const all = options.map((option) => ({ id: option.optionId, primary: option.optionId === main, ...describe(tool, option, previous) }));
  // Ta sama etykieta to ta sama zgoda, najwyżej w szerszym zakresie; wystarczy pierwsza.
  const different = all.filter((choice, index) => all.findIndex(({ label }) => label === choice.label) === index);
  return different.toReversed().toSorted((a, b) => Number(a.primary) - Number(b.primary));
}

function describe(tool: string, { optionId, name, kind }: Option, previous?: string): Pick<Choice, 'label' | 'hint'> {
  const plan = tool === 'exit_plan_mode';
  if (kind.startsWith('reject')) return { label: plan ? 'Planuj dalej' : 'Odrzuć' };
  if (plan) {
    const mode = { restore_previous: previous, proceed_always: 'auto-edit', proceed_once: 'default' }[optionId];
    return { label: mode ? `Zacznij w trybie „${modeName(mode)}”` : name };
  }
  if (optionId === 'proceed_once') return { label: 'Zezwól' };
  if (optionId === 'proceed_always') return { label: 'Nie pytaj o zmiany', hint: 'Agent zmienia pliki bez pytania do końca tej sesji' };
  if (optionId.startsWith('proceed_always_')) {
    // Regułę, np. „node *”, Qwen Code dopisuje na końcu nazwy.
    const rule = /: (.+)$/.exec(name)?.[1];
    const place = optionId === 'proceed_always_project' ? 'W tym folderze' : 'W każdym folderze';
    return { label: rule ? `Zawsze zezwalaj na „${rule}”` : 'Zawsze zezwalaj', hint: `${place}, także w następnych sesjach` };
  }
  return { label: name };
}
