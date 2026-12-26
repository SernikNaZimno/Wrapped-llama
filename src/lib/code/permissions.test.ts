import { expect, test } from 'vitest';
import { choices, modeName } from './permissions';

// Opcje dokładnie takie, jakie podaje Qwen Code 0.30.
const option = (optionId: string, kind: string, name: string) => ({ optionId, kind, name });
const ONCE = option('proceed_once', 'allow_once', 'Allow');
const CANCEL = option('cancel', 'reject_once', 'Reject');
const labels = (tool: string, options: Parameters<typeof choices>[1]) =>
  choices(tool, options).map(({ id, label, primary }) => `${primary ? '*' : ''}${id}: ${label}`);

test('zmiana pliku', () => {
  expect(labels('edit', [option('proceed_always', 'allow_always', 'Allow All Edits'), ONCE, CANCEL])).toEqual([
    'cancel: Odrzuć', 'proceed_always: Nie pytaj o zmiany', '*proceed_once: Zezwól',
  ]);
});

test('komenda: stała zgoda mówi, czego dotyczy, i obowiązuje tylko w tym folderze', () => {
  const project = option('proceed_always_project', 'allow_always', 'Always Allow in project: node *');
  const user = option('proceed_always_user', 'allow_always', 'Always Allow for user: node *');
  expect(labels('run_shell_command', [project, user, ONCE, CANCEL])).toEqual([
    'cancel: Odrzuć', 'proceed_always_project: Zawsze zezwalaj na „node *”', '*proceed_once: Zezwól',
  ]);
  const agent = [option('proceed_always_project', 'allow_always', 'Always Allow in project'), option('proceed_always_user', 'allow_always', 'Always Allow for user')];
  expect(labels('agent', [...agent, ONCE, CANCEL])).toEqual([
    'cancel: Odrzuć', 'proceed_always_project: Zawsze zezwalaj', '*proceed_once: Zezwól',
  ]);
});

test('plan: powrót do wcześniejszego trybu, bez powtórzeń', () => {
  const plan = (mode: string) => [
    option('restore_previous', 'allow_once', `Yes, restore previous mode (${mode})`),
    option('proceed_always', 'allow_always', 'Yes, and auto-accept edits'),
    option('proceed_once', 'allow_once', 'Yes, and manually approve edits'),
    option('cancel', 'reject_once', 'No, keep planning (esc)'),
  ];
  expect(labels('exit_plan_mode', plan('auto'))).toEqual([
    'cancel: Planuj dalej', 'proceed_once: Zacznij w trybie „Pytaj o zgodę”', 'proceed_always: Zacznij w trybie „Zmiany bez pytania”',
    '*restore_previous: Zacznij w trybie „Auto”',
  ]);
  expect(labels('exit_plan_mode', plan('default'))).toEqual([
    'cancel: Planuj dalej', 'proceed_always: Zacznij w trybie „Zmiany bez pytania”', '*restore_previous: Zacznij w trybie „Pytaj o zgodę”',
  ]);
});

test('nieznana opcja zostaje pod własną nazwą', () => {
  const other = option('proceed_sandbox', 'allow_once', 'Run in sandbox');
  expect(labels('run_shell_command', [other, ONCE, CANCEL])).toEqual(['cancel: Odrzuć', 'proceed_sandbox: Run in sandbox', '*proceed_once: Zezwól']);
});

test('nazwy trybów', () => {
  expect(['plan', 'default', 'yolo', 'nowy'].map(modeName)).toEqual(['Plan', 'Pytaj o zgodę', 'Bez pytania', 'nowy']);
});
