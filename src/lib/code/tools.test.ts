import { expect, test } from 'vitest';
import { describeTool } from './tools';
import { applyUpdate, type Item, type ToolItem, type Update } from './transcript';

const FOLDER = 'C:\\Projekty\\Sklep';

function tool(name: string, rawInput: object, extra: Partial<Update> = {}): ToolItem {
  const items: Item[] = [];
  applyUpdate(items, { sessionUpdate: 'tool_call', toolCallId: 'a', status: 'completed', title: name, rawInput, _meta: { toolName: name }, ...extra });
  return items[0] as ToolItem;
}
const about = (item: ToolItem) => {
  const { label, target } = describeTool(item, FOLDER);
  return [label, target];
};

test('pliki z folderu mają krótką ścieżkę, a spoza niego pełną', () => {
  expect(about(tool('write_file', { file_path: 'C:\\Projekty\\Sklep\\src\\a.ts' }))).toEqual(['Zapis pliku', 'src\\a.ts']);
  expect(about(tool('edit', { file_path: 'c:\\projekty\\sklep\\b.ts' }))).toEqual(['Zmiana pliku', 'b.ts']);
  expect(about(tool('read_file', { file_path: 'C:\\Projekty\\Sklep2\\c.ts' }))).toEqual(['Odczyt pliku', 'C:\\Projekty\\Sklep2\\c.ts']);
  expect(about(tool('read_file', { file_path: 'C:/Projekty/Sklep/d.ts' }))).toEqual(['Odczyt pliku', 'd.ts']);
});

test('komenda i szukanie pokazują to, co najważniejsze', () => {
  expect(about(tool('run_shell_command', { command: 'npm test\nnpm run build', description: 'Testy' }))).toEqual(['Komenda', 'npm test …']);
  expect(about(tool('grep_search', { pattern: 'TODO' }))).toEqual(['Szukanie w plikach', 'TODO']);
  expect(about(tool('agent', { description: 'Przegląd kodu', prompt: 'długi opis' }))).toEqual(['Podagent', 'Przegląd kodu']);
});

test('po pytaniach do użytkownika widać jego odpowiedzi', () => {
  const answers = 'User has provided the following answers:\n\n**Kolor**: Niebieski\n**Dodatki**: Testy, Opis';
  const asked = tool('ask_user_question', { questions: [] }, { content: [{ type: 'content', content: { type: 'text', text: answers } }] });
  expect(about(asked)).toEqual(['Pytania do Ciebie', 'Kolor: Niebieski · Dodatki: Testy, Opis']);
});

test('nieznane narzędzie zachowuje opis od Qwen Code', () => {
  expect(about(tool('mcp__sklep__zamowienia', { id: 7 }, { title: 'zamowienia (sklep MCP Server): {"id":7}' }))).toEqual([
    'zamowienia (sklep MCP Server)', '{"id":7}',
  ]);
  expect(about(tool('', {}, { title: 'ToolSearch' }))).toEqual(['ToolSearch', '']);
});

test('narzędzie w przygotowaniu nie ma jeszcze szczegółów', () => {
  expect(about(tool('write_file', {}, { status: 'pending' }))).toEqual(['Zapis pliku', '']);
  expect(about(tool('run_shell_command', {}, { status: 'pending' }))).toEqual(['Komenda', '']);
});

test('pełna treść jest tam, gdzie sam tytuł nie mówi wszystkiego', () => {
  const details = (item: ToolItem) => describeTool(item, FOLDER).details;
  expect(details(tool('run_shell_command', { command: 'npm test\nnpm run build', description: 'Testy' }))).toBe('npm test\nnpm run build');
  expect(details(tool('agent', { description: 'Przegląd kodu', prompt: 'długi opis' }))).toBe('długi opis');
  expect(details(tool('mcp__sklep__zamowienia', { id: 7, stan: 'nowe' }))).toBe('id: 7\nstan: nowe');
  expect(details(tool('read_file', { file_path: 'a.ts' }))).toBe('');
});
