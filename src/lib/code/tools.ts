import type { IconName } from '../ui/Icon.svelte';
import type { ToolItem } from './transcript';

interface Kind {
  icon: IconName;
  label: string;
  /** Pole z tym, czego działanie dotyczy. */
  about: string;
  /** Pole z treścią, której nie widać w samym tytule. */
  details?: string;
  /** Tytuł prośby o zgodę. */
  question: string;
}

const ANY = 'Zezwolić na to działanie?';
const KINDS: Record<string, Kind> = {
  agent: { icon: 'agent', label: 'Podagent', about: 'description', details: 'prompt', question: 'Uruchomić podagenta?' },
  ask_user_question: { icon: 'question', label: 'Pytania do Ciebie', about: '', question: 'Agent ma pytanie' },
  edit: { icon: 'pencil', label: 'Zmiana pliku', about: 'file_path', question: 'Zmienić plik?' },
  exit_plan_mode: { icon: 'list', label: 'Plan', about: '', question: 'Plan gotowy. Zacząć pracę?' },
  glob: { icon: 'search', label: 'Szukanie plików', about: 'pattern', question: 'Poszukać plików?' },
  grep_search: { icon: 'search', label: 'Szukanie w plikach', about: 'pattern', question: 'Przeszukać pliki?' },
  notebook_edit: { icon: 'pencil', label: 'Zmiana notatnika', about: 'notebook_path', question: 'Zmienić notatnik?' },
  read_file: { icon: 'file', label: 'Odczyt pliku', about: 'file_path', question: 'Odczytać plik?' },
  run_shell_command: { icon: 'terminal', label: 'Komenda', about: 'command', details: 'command', question: 'Uruchomić komendę?' },
  skill: { icon: 'bulb', label: 'Umiejętność', about: 'skill', question: 'Użyć umiejętności?' },
  todo_write: { icon: 'list', label: 'Lista zadań', about: '', question: ANY },
  tool_search: { icon: 'search', label: 'Szukanie narzędzi', about: 'query', question: ANY },
  web_fetch: { icon: 'globe', label: 'Strona', about: 'url', question: 'Otworzyć stronę?' },
  web_search: { icon: 'globe', label: 'Szukanie w internecie', about: 'query', question: 'Poszukać w internecie?' },
  write_file: { icon: 'file', label: 'Zapis pliku', about: 'file_path', question: 'Zapisać plik?' },
};

/** Nazwa działania i to, czego dotyczy, np. „Zmiana pliku” i „src\app.ts”. */
export function describeTool(tool: ToolItem, folder: string) {
  const { name, title, input } = tool;
  const kind = KINDS[name];
  if (!kind) {
    // Nieznane narzędzia, np. z MCP, Qwen Code podpisuje „nazwa: szczegóły”.
    const [, label, target = ''] = /^(.*?)(?:: (.*))?$/s.exec(title)!;
    const details = Object.entries(input).map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
    return { icon: 'cube' as IconName, label: label || name, target: firstLine(target), details: details.join('\n'), question: ANY };
  }
  const { icon, label, about, question } = kind;
  const text = (key = '') => (typeof input[key] === 'string' ? input[key] : '');
  const target =
    name === 'ask_user_question' ? answers(tool.output)
    : about.endsWith('_path') ? shortPath(tool.path ?? text(about), folder)
    : firstLine(text(about));
  return { icon, label, target, details: text(kind.details), question };
}

/** Komunikaty Qwen Code, które trafiają się najczęściej. Inne zostają po angielsku. */
const WARNINGS: [RegExp, string][] = [
  [/^(Runs|Commands) outside the workspace.*/, 'Ta komenda działa poza folderem sesji.'],
  [/^Writes outside the workspace.*/, 'Ten plik jest poza folderem sesji.'],
  [/^Contains command substitution.*/, 'Komenda uruchamia w sobie inną, np. przez $(…). Sprawdź, co naprawdę zrobi.'],
  [/^Rewriting a commit.*/, 'To zmieni istniejący commit.'],
  [/^Auto mode[^(]*\((.+)\).*/i, 'Tryb Auto zostawia decyzję Tobie: $1'],
  [/^Auto mode.*/i, 'Tryb Auto zostawia decyzję Tobie.'],
];

/** To, co przed wydaniem zgody trzeba wiedzieć oprócz treści działania: gdzie zadziała i co dopisał Qwen Code. */
export function remarks({ name, input, output }: ToolItem, folder: string) {
  const directory = typeof input.directory === 'string' ? input.directory : folder;
  const elsewhere = plainPath(directory).toLowerCase() !== plainPath(folder).toLowerCase();
  const background = input.is_background === true;
  const place =
    elsewhere ? `W folderze ${shortPath(directory, folder)}${background ? ', w tle' : ''}`
    : background ? 'Działa w tle'
    : '';
  // Treść planu widać już wyżej.
  return { place, note: name === 'exit_plan_mode' ? '' : translate(output) };
}

function translate(text: string) {
  const lines: string[] = [];
  for (const line of text.split('\n')) {
    const known = WARNINGS.find(([pattern]) => pattern.test(line));
    const result = known ? line.replace(...known) : line;
    // O jednym Qwen Code potrafi powiedzieć dwa razy, różnymi słowami.
    if (!known || !lines.includes(result)) lines.push(result);
  }
  return lines.join('\n').trim();
}

const plainPath = (path: string) => path.replaceAll('/', '\\').replace(/\\$/, '');

/** Ścieżka względem folderu sesji, a poza nim cała. */
export function shortPath(path: string, folder: string) {
  const full = path.replaceAll('/', '\\');
  const root = `${plainPath(folder)}\\`;
  return full.toLowerCase().startsWith(root.toLowerCase()) ? full.slice(root.length) : full;
}

function firstLine(text: string) {
  const [line = '', ...more] = text.trim().split('\n');
  return more.length > 0 ? `${line.trim()} …` : line;
}

/** Odpowiedzi w postaci „**Kolor**: Niebieski”, po jednej w linii. */
const answers = (text: string) =>
  [...text.matchAll(/^\*\*(.+?)\*\*: (.+)$/gm)].map(([, question, answer]) => `${question}: ${answer}`).join(' · ');
