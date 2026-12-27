// Praca agenta w panelu Code: zgody, pytania, plan, komendy, przerwanie i błędy. node scripts/e2e/agent.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { codeScenario, eventually } from './kit.mjs';

const test = await codeScenario('agent');
const { step, shot, button, folder, composer, card, tool, replies, ask, mode, idle, ollama } = test;
const allow = () => card().getByRole('button', { name: 'Zezwól', exact: true }).click();
const file = (name) => readFileSync(path.join(folder, name), 'utf8');
const prompts = () => ollama.requests.filter(({ path }) => path.startsWith('/v1'));
await test.start();

await step('bez folderu panel mówi, co zrobić', async () => {
  await test.page.keyboard.press('Control+2');
  await button('Wybierz folder').waitFor();
  assert.equal(test.agents().length, 0, 'Qwen Code nie rusza, dopóki nie ma w czym pracować');
  await shot('bez-folderu');
});

await step('folder z polskimi znakami uruchamia Qwen Code', async () => {
  await test.pick([folder]);
  await button('Folder: Zażółć gęślą jaźń').waitFor();
  await mode('Pytaj o zgodę');
  await shot('start');
});

await step('plik powstaje dopiero po zgodzie', async () => {
  await ask('Utwórz plik nowy.txt');
  await card().getByText('Zapisać plik?').waitFor({ timeout: 15_000 });
  await card().getByText('Ala ma kota').waitFor();
  assert.equal(existsSync(path.join(folder, 'nowy.txt')), false);
  assert.equal(await composer().evaluate((element) => element === document.activeElement), true, 'fokus zostaje w polu');
  await shot('zgoda');
  await allow();
  await replies().getByText('Plik jest gotowy.').waitFor();
  await idle();
  assert.equal(file('nowy.txt'), 'Ala ma kota\nKot ma Alę\n');
  assert.match(await tool('write_file').innerText(), /Zapis pliku\s+nowy\.txt\s+\+2/);
});

await step('odmowa nie zmienia pliku', async () => {
  await ask('Zmień plik stary.txt');
  await card().getByText('Zmienić plik?').waitFor({ timeout: 15_000 });
  await shot('zmiana');
  await card().getByRole('button', { name: 'Odrzuć' }).click();
  await tool('edit').getByText('Anulowano').waitFor();
  await idle();
  assert.equal(file('stary.txt'), 'linia pierwsza\nlinia druga\nlinia trzecia\n');
});

await step('komenda, która niczego nie zmienia, nie wymaga zgody', async () => {
  await ask('Uruchom komendę echo');
  await replies().getByText('Komenda wykonana.').waitFor({ timeout: 15_000 });
  await tool('run_shell_command').getByRole('button').click();
  await tool('run_shell_command').getByText('hej z komendy', { exact: true }).waitFor();
  await idle();
});

await step('o komendzie poza folderem karta mówi, gdzie i jak zadziała', async () => {
  await ask('Wykonaj komendę obok');
  await card().getByText('mkdir obok').waitFor({ timeout: 15_000 });
  await card().getByText(`W folderze ${path.dirname(folder)}, w tle`).waitFor();
  await card().getByText('Ta komenda działa poza folderem sesji.').waitFor();
  await shot('komenda-obok');
  await card().getByRole('button', { name: 'Odrzuć' }).click();
  await idle();
  assert.equal(existsSync(path.join(path.dirname(folder), 'obok')), false);
});

await step('o inną agent pyta, a jej długi wynik jest skrócony', async () => {
  await ask('Pokaż długi wynik');
  await card().getByText('Uruchomić komendę?').waitFor({ timeout: 15_000 });
  await card().getByText('node -e "for (let i = 1;').waitFor();
  await card().getByRole('button', { name: 'Zawsze zezwalaj na „node *”' }).waitFor();
  await shot('komenda');
  await allow();
  await replies().getByText('To był długi wynik.').waitFor({ timeout: 15_000 });
  await tool('run_shell_command').getByRole('button').first().click();
  const output = tool('run_shell_command').locator('pre').last();
  assert.equal((await output.innerText()).trim().split('\n').at(-1), 'wiersz 400');
  await tool('run_shell_command').getByRole('button', { name: 'Pokaż więcej' }).click();
  assert.equal((await output.innerText()).trim().split('\n').at(-1), 'wiersz 1000');
  await idle();
});

await step('pytania: wybór, kilka odpowiedzi i własna', async () => {
  await ask('Zapytaj mnie o kolor');
  await card().getByText('Jaki kolor wybierasz?').waitFor({ timeout: 15_000 });
  assert.equal(await card().getByRole('button', { name: 'Odpowiedz' }).isDisabled(), true);
  await card().getByRole('radio', { name: /Niebieski/ }).check();
  await card().getByRole('textbox', { name: 'Własna odpowiedź: Jaki kolor wybierasz?' }).fill('Zielony');
  assert.equal(await card().getByRole('radio', { name: /Niebieski/ }).isChecked(), false);
  await card().getByRole('checkbox', { name: /Testy/ }).check();
  await card().getByRole('checkbox', { name: /Opis/ }).check();
  await shot('pytania');
  await card().getByRole('button', { name: 'Odpowiedz' }).click();
  await replies().getByText('Dziękuję za odpowiedź.').waitFor({ timeout: 15_000 });
  assert.match(await tool('ask_user_question').innerText(), /Kolor: Zielony · Dodatki: Testy, Opis/);
});

await step('plan czeka na zatwierdzenie i zmienia tryb', async () => {
  await mode('Plan');
  await ask('Przygotuj plan zmian');
  await card().getByText('Plan gotowy. Zacząć pracę?').waitFor({ timeout: 15_000 });
  await card().getByRole('listitem').getByText('Sprawdzić wynik.').waitFor();
  await shot('plan');
  await card().getByRole('button', { name: 'Zacznij w trybie „Zmiany bez pytania”' }).click();
  await replies().getByText('Plan przyjęty.').waitFor({ timeout: 15_000 });
  await button('Tryb: Zmiany bez pytania').waitFor();
  await idle();
});

await step('w trybie bez pytania o zmiany plik zmienia się od razu', async () => {
  await ask('Zmień plik stary.txt');
  await replies().getByText('Skończyłem ze zmianą.').waitFor({ timeout: 15_000 });
  assert.equal(file('stary.txt'), 'linia pierwsza\nlinia 2 (zmieniona)\nlinia trzecia\n');
  await tool('edit').getByText('linia 2 (zmieniona)').waitFor();
  await idle();
  await shot('po-zmianie');
});

await step('Esc przerywa odpowiedź, a następne polecenie działa', async () => {
  await ask('Pisz powoli');
  await replies().getByText('słowo5 ').waitFor({ timeout: 15_000 });
  await shot('praca');
  await test.page.keyboard.press('Escape');
  await test.page.getByText('Zatrzymano').waitFor();
  await eventually('rozłączenie z modelem', () => ollama.writing() === 0);
  await ask('Dzień dobry');
  await replies().getByText('Dzień dobry.', { exact: true }).waitFor({ timeout: 15_000 });
  await idle();
});

await step('przerwana komenda', async () => {
  await mode('Bez pytania');
  await ask('Uruchom, wolna komenda');
  await tool('run_shell_command').getByRole('img', { name: 'Trwa' }).waitFor({ timeout: 15_000 });
  await new Promise((resolve) => setTimeout(resolve, 700));
  await button('Zatrzymaj').click();
  await tool('run_shell_command').getByText('Anulowano').waitFor();
  await idle();
  await shot('przerwana-komenda');
});

await step('komenda z błędem pokazuje kod', async () => {
  await ask('Uruchom, wolna komenda');
  await replies().getByText('Komenda skończyła się błędem.').waitFor({ timeout: 15_000 });
  await tool('run_shell_command').getByText('Kod 1').waitFor();
  await idle();
});

await step('podagent ma swoje kroki', async () => {
  await ask('Podagent od razu');
  await replies().getByText('Podagent odpowiedział.').waitFor({ timeout: 20_000 });
  await tool('agent').getByRole('button').first().click();
  await tool('agent').locator('[data-tool=read_file]').waitFor();
  await idle();
  await shot('podagent');
});

await step('awaria modelu: powód i ponowienie', async () => {
  await ask('awaria');
  await test.page.getByRole('alert').getByRole('button', { name: 'Ponów' }).waitFor({ timeout: 25_000 });
  await shot('awaria');
  assert.equal(await replies().getByText('To się zaraz urwie').count(), 0);
  const before = prompts().length;
  await button('Ponów').click();
  await eventually('nowe zapytanie', () => prompts().length > before, 15_000);
  await test.page.keyboard.press('Escape');
  await idle();
});

await test.end();
