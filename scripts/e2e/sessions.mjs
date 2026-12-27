// Sesje w panelu Code: lista, powrót do starszych, modele, nagły koniec Qwen Code. node scripts/e2e/sessions.mjs
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { launch, sleep } from './app.mjs';
import { MODELS } from './fake-ollama.mjs';
import { codeScenario, eventually } from './kit.mjs';

const large = { ...MODELS[0], name: 'duza-lama:30b', capabilities: ['completion', 'tools'] };
const test = await codeScenario('sesje', { models: [...MODELS, large] });
const { step, shot, button, folder, composer, sessions, tool, replies, ask, mode, idle, ollama } = test;
/** Tuż po zamknięciu menu jego przycisk nie otwiera go znowu, bo to zwykle to samo kliknięcie. */
const MENU_PAUSE = 250;
const other = path.join(test.base, 'drugi');
mkdirSync(other);
const session = (title) => sessions().getByRole('button', { name: title, exact: true });
const lastRequest = () => ollama.requests.findLast(({ path }) => path.startsWith('/v1')).body;
await test.start();

await step('start w ostatnim folderze', () => test.pick([folder, other]));

await step('polecenie napisane przed zmianą folderu zostaje', async () => {
  await composer().fill('Przeczytaj plik');
  await button('Folder: Zażółć gęślą jaźń').click();
  await shot('foldery');
  await test.page.getByRole('menuitemradio', { name: /^drugi/ }).click();
  await button('Folder: drugi').waitFor();
  assert.equal(await composer().inputValue(), 'Przeczytaj plik');
  await sleep(MENU_PAUSE);
  await button('Folder: drugi').click();
  await test.page.getByRole('menuitemradio', { name: /^Zażółć/ }).click();
  await button('Folder: Zażółć gęślą jaźń').waitFor();
});

await step('sesja trafia na listę pod swoim folderem', async () => {
  await composer().press('Enter');
  await replies().getByText('W pliku są trzy linie.').waitFor({ timeout: 15_000 });
  await sessions().getByRole('heading', { name: 'Zażółć gęślą jaźń' }).waitFor();
  await session('Przeczytaj plik').waitFor();
  await tool('read_file').getByRole('button').click();
  await tool('read_file').getByText('linia druga').waitFor();
  await idle();
});

await step('praca trwa, gdy widać inną sesję albo czat', async () => {
  await test.page.keyboard.press('Control+n');
  await ask('Pisz powoli');
  await replies().getByText('słowo5 ').waitFor({ timeout: 15_000 });
  await session('Przeczytaj plik').click();
  await replies().getByText('W pliku są trzy linie.').waitFor();
  assert.equal(await replies().getByText('słowo5 ').count(), 0);
  await sessions().getByRole('img', { name: 'Trwa odpowiedź' }).waitFor();
  await test.page.keyboard.press('Control+1');
  await test.page.getByText('W czym mogę pomóc?').waitFor();
  assert.equal(await composer().evaluate((element) => element === document.activeElement), true, 'fokus w polu czatu');
  await sleep(400);
  assert.equal(ollama.writing(), 1);
  await test.page.keyboard.press('Control+2');
  await session('Pisz powoli').click();
  await replies().getByText('słowo15 ').waitFor();
});

await step('przewinięcie w górę zostaje po przejściu do czatu i z powrotem', async () => {
  const view = replies().first().locator('xpath=ancestor::div[contains(@class, "view")]');
  await eventually('długa odpowiedź', () => view.evaluate((element) => element.scrollHeight > element.clientHeight + 200), 30_000);
  // Kółkiem, w trakcie pisania: tekst przybywa co chwilę, a mimo to widok ma zostać tam, gdzie chce użytkownik.
  await view.hover();
  await test.page.mouse.wheel(0, -100);
  await sleep(500);
  const place = await view.evaluate((element) => element.scrollTop);
  await test.page.keyboard.press('Control+1');
  await sleep(200);
  await test.page.keyboard.press('Control+2');
  await sleep(200);
  assert.equal(ollama.writing(), 1);
  assert.equal(await view.evaluate((element) => element.scrollTop), place);
  const atBottom = () => view.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight < 50);
  assert.equal(await atBottom(), false);
  await button('Na dół').click();
  await eventually('dół rozmowy', atBottom);
  await test.page.keyboard.press('Escape');
  await idle();
  await view.evaluate((element) => (element.scrollTop = 0));
  await ask('Dzień dobry');
  await eventually('dół po wysłaniu', atBottom);
  await idle();
});

await step('obraz trafia do modelu', async () => {
  await test.page.keyboard.press('Control+n');
  const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  await test.page.locator('main:not([hidden]) input[type=file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(pixel, 'base64') });
  await test.page.getByAltText('Dodany obraz').waitFor();
  await ask('Dzień dobry, co tu widać?');
  await replies().getByText('Dzień dobry.').waitFor({ timeout: 15_000 });
  assert.match(JSON.stringify(lastRequest().messages), /image_url/);
  await test.page.getByAltText('Obraz z wiadomości').waitFor();
  await idle();
});

await step('model i kontekst zmieniają się w trwającej sesji', async () => {
  await button('Model: lama-testowa:7b').click();
  await shot('modele');
  assert.equal(await test.page.getByRole('menuitemradio', { name: /mala-lama/ }).count(), 0, 'model bez narzędzi');
  await test.page.getByRole('menuitemradio', { name: '256k' }).click();
  await test.page.keyboard.press('Escape');
  await sleep(MENU_PAUSE);
  await button('Model: lama-testowa:7b').click();
  await test.page.getByRole('menuitemradio', { name: /duza-lama/ }).click();
  await button('Model: duza-lama:30b').waitFor();
  await ask('Przeczytaj plik jeszcze raz');
  await replies().getByText('W pliku są trzy linie.').waitFor({ timeout: 15_000 });
  assert.equal(lastRequest().model, 'wrapped-llama/duza-lama-30b:256k');
  await test.page.locator('main:not([hidden])').getByText(/^\d+k z 256k$/).waitFor();
  await idle();
});

await step('zmiana nazwy, szukanie i usunięcie', async () => {
  await session('Pisz powoli').hover();
  await button('Opcje: Pisz powoli').click();
  await test.page.getByRole('menuitem', { name: 'Zmień nazwę' }).click();
  const field = test.page.getByRole('textbox', { name: 'Nazwa', exact: true });
  await field.fill('Długa odpowiedź');
  await field.press('Enter');
  await session('Długa odpowiedź').waitFor();
  await test.page.keyboard.press('Control+k');
  await test.page.keyboard.type('długa');
  await session('Przeczytaj plik').waitFor({ state: 'detached' });
  await test.page.keyboard.press('Escape');
  await session('Przeczytaj plik').waitFor();
  await session('Dzień dobry, co tu widać?').click({ button: 'right' });
  await test.page.getByRole('menuitem', { name: 'Usuń' }).click();
  await shot('usuwanie');
  await test.page.getByRole('dialog').getByRole('button', { name: 'Usuń' }).click();
  await session('Dzień dobry, co tu widać?').waitFor({ state: 'detached' });
  await test.page.getByText('Nad czym pracujemy?').waitFor();
});

await step('po ponownym uruchomieniu sesje widać od razu i da się wrócić', async () => {
  assert.deepEqual(test.app.errors, []);
  await test.start();
  // Lista jest zapamiętana, więc nie czeka na start Qwen Code.
  await session('Długa odpowiedź').waitFor({ timeout: 1000 });
  await session('Przeczytaj plik').click();
  await test.page.getByText('Wczytuję rozmowę…').waitFor();
  await replies().getByText('W pliku są trzy linie.').waitFor({ timeout: 20_000 });
  await tool('read_file').getByText('stary.txt').waitFor();
  assert.equal(await session('Dzień dobry, co tu widać?').count(), 0);
  await button('Model: lama-testowa:7b').waitFor();
  await ask('Dzień dobry');
  await replies().getByText('Dzień dobry.', { exact: true }).waitFor({ timeout: 15_000 });
  assert.equal(JSON.stringify(lastRequest().messages).includes('Przeczytaj plik'), true, 'agent pamięta rozmowę');
  await shot('powrot');
  await idle();
  // Kolejność zmienia się dopiero, gdy Qwen Code zapisze sesję i odda nową listę.
  await eventually('na górze ostatnio używana, bez pustych sesji', async () => {
    const titles = await sessions().getByRole('listitem').allInnerTexts();
    return isDeepStrictEqual(titles.map((title) => title.trim()), ['Przeczytaj plik', 'Długa odpowiedź']);
  });
});

await step('zabity Qwen Code: powód, a potem ta sama rozmowa', async () => {
  await mode('Bez pytania');
  await ask('Pisz powoli');
  await replies().getByText('słowo5 ').waitFor({ timeout: 15_000 });
  const [agent, ...more] = test.agents();
  assert.deepEqual(more, []);
  process.kill(Number(agent), 'SIGKILL');
  await button('Uruchom ponownie').waitFor();
  await test.page.getByText(/^Qwen Code zakończyło pracę \(kod \d+\)\./).waitFor();
  assert.equal(await button('Zatrzymaj').count(), 0);
  assert.equal(await button('Ponów').count(), 0, 'jeden przycisk naraz');
  await shot('zabity');
  await button('Uruchom ponownie').click();
  await test.page.getByText('Qwen Code działa').waitFor({ timeout: 20_000 });
  assert.equal(await button('Uruchom ponownie').count(), 0);
  await ask('Dzień dobry');
  await eventually('odpowiedź', async () => (await replies().getByText('Dzień dobry.', { exact: true }).count()) === 2, 15_000);
  await replies().getByText('słowo5 ').waitFor();
  await idle();
});

await step('zamknięcie aplikacji kończy Qwen Code', async () => {
  const [agent] = test.agents();
  await test.start();
  assert.throws(() => process.kill(Number(agent), 0));
});

await step('gdy żaden model nie ma narzędzi, panel to mówi', async () => {
  const app = await launch({ dataDir: path.join(test.base, 'bez-narzedzi'), env: { OLLAMA_HOST: ollama.host, QWEN_HOME: path.join(test.base, 'qwen') } });
  try {
    await app.page.locator('footer.ready').waitFor();
    ollama.models.splice(0, ollama.models.length, MODELS[1]);
    await app.page.reload();
    await app.page.getByRole('tab', { name: 'Code' }).click();
    await app.page.getByText('Żaden zainstalowany model nie obsługuje narzędzi').waitFor({ timeout: 6000 });
  } finally {
    await app.close();
  }
});

await test.end();
