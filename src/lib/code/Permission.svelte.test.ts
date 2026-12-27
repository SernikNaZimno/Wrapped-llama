import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import Permission from './Permission.svelte';
import type { Question } from './store.svelte';
import { applyUpdate, type Item, type ToolItem, type Update } from './transcript';

const FOLDER = 'C:\\Projekt';
let component: object | undefined;
let target: HTMLElement;

afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
});

/** Rysuje kartę dla prośby w takim kształcie, w jakim wysyła ją Qwen Code, i zwraca jej tekst. */
function card(toolCall: Partial<Update>, questions: Question[] = []) {
  const items: Item[] = [];
  applyUpdate(items, { toolCallId: 't', status: 'pending', ...toolCall, sessionUpdate: 'tool_call' });
  const options = [
    { optionId: 'proceed_once', name: 'Allow', kind: 'allow_once' },
    { optionId: 'cancel', name: 'Reject', kind: 'reject_once' },
  ];
  const permission = { id: 1, tool: items[0] as ToolItem, options, questions };
  target = document.createElement('div');
  component = mount(Permission, { target, props: { permission, folder: FOLDER, onanswer: () => {} } });
  flushSync();
  return target.textContent!.replace(/\s+/g, ' ').trim();
}

const alarmed = () => target.querySelector('.remarks svg') !== null;
const text = (value: string) => ({ type: 'content', content: { type: 'text', text: value } });
const shell = (rawInput: Record<string, unknown>, content: unknown[] = []) =>
  card({ title: 'x', content, rawInput: { command: 'git clean -fdx', ...rawInput }, _meta: { toolName: 'run_shell_command' } });

test('komenda poza folderem sesji mówi, gdzie zadziała', () => {
  const shown = shell({ directory: 'D:\\Inny folder' }, [
    text('Commands outside the workspace require manual approval in AUTO mode.'),
    text('Runs outside the workspace in D:\\Inny folder'),
  ]);
  expect(shown).toContain('git clean -fdx');
  expect(shown).toContain('W folderze D:\\Inny folder');
  // Dwa komunikaty Qwen Code mówią to samo, więc wystarczy raz.
  expect(shown.match(/poza folderem sesji/g)).toHaveLength(1);
});

test('komenda w podfolderze i w tle też to pokazuje, a zwykła nie ma dopisków', () => {
  expect(shell({ directory: `${FOLDER}\\serwer`, is_background: true })).toContain('W folderze serwer, w tle');
  expect(shell({ is_background: true })).toContain('Działa w tle');
  expect(shell({ directory: 'c:/projekt/', is_background: false })).toBe('Uruchomić komendę? git clean -fdx OdrzućZezwól');
});

test('ostrzeżenie, którego aplikacja nie zna, jest pokazane tak, jak przyszło', () => {
  expect(shell({}, [text('Blocked by a hook: check the branch')])).toContain('Blocked by a hook: check the branch');
  expect(alarmed()).toBe(true);
});

test('komenda, która zmienia plik, pokazuje i siebie, i zmianę', () => {
  const shown = shell({ command: "sed -i 's/kot/pies/' plik.txt" }, [
    { type: 'diff', path: `${FOLDER}\\plik.txt`, oldText: 'kot\n', newText: 'pies\n' },
  ]);
  expect(shown).toContain('plik.txt');
  expect(shown).toMatch(/kot.*pies/);
});

test('prośba bez narzędzia pokazuje swoją treść, i to bez znaku ostrzeżenia', () => {
  expect(card({ title: 'Apply?', content: [text('Zastosuje 3 poprawki')] })).toContain('Zastosuje 3 poprawki');
  expect(alarmed()).toBe(false);
});

test('plan nie powtarza się pod spodem', () => {
  const plan = 'Najpierw testy';
  const shown = card({ title: 'Plan', content: [text(plan)], rawInput: { plan }, _meta: { toolName: 'exit_plan_mode' } });
  expect(shown.match(/Najpierw testy/g)).toHaveLength(1);
});

test('pytanie z dwiema takimi samymi odpowiedziami da się pokazać', () => {
  const options = [{ label: 'Tak', description: 'od razu' }, { label: 'Tak', description: 'później' }];
  const shown = card(
    { title: 'x', _meta: { toolName: 'ask_user_question' } },
    [{ question: 'Zacząć?', header: 'Start', options, multiSelect: false }],
  );
  expect(shown).toContain('od razu');
  expect(shown).toContain('później');
});
