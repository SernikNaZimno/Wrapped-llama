// Sprawdza czat w prawdziwym oknie na atrapie Ollamy: node scripts/e2e/chat.mjs
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { launch, OUT, sleep } from './app.mjs';
import { fakeOllama } from './fake-ollama.mjs';

const dataDir = path.join(OUT, 'czat');
rmSync(dataDir, { recursive: true, force: true });
const ollama = await fakeOllama();
const start = () => launch({ dataDir, env: { OLLAMA_HOST: ollama.host } });

let app = await start();
let { page } = app;
page.setDefaultTimeout(6000);

const composer = () => page.getByRole('textbox', { name: 'Wiadomość' });
const chats = () => page.getByRole('navigation', { name: 'Rozmowy' });
const chat = (title) => chats().getByRole('button', { name: title, exact: true });
const replies = () => page.locator('[data-role=assistant]');
const button = (name) => page.getByRole('button', { name, exact: true });
const shot = (name) => page.screenshot({ path: path.join(OUT, `czat-${name}.png`) });
const ask = async (text) => {
  await composer().fill(text);
  await composer().press('Enter');
};
const eventually = async (what, check) => {
  for (const end = Date.now() + 6000; Date.now() < end; await sleep(40)) if (await check()) return;
  throw new Error(`Nie doczekano się: ${what}`);
};

/** Jednokolorowy obrazek PNG o podanym boku. */
function png(side) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(side * 3, Buffer.from([168, 50, 74]))]);
  const pixels = zlib.deflateSync(Buffer.concat(Array(side).fill(row)));
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
}

const step = async (name, action) => {
  const from = Date.now();
  try {
    await action();
    console.log(`ok   ${name} (${Date.now() - from} ms)`);
  } catch (error) {
    await shot('blad').catch(() => {});
    console.log(`BŁĄD ${name}\n${error.stack}\nkonsola: ${app.errors.join('\n')}\naplikacja: ${app.output()}`);
    app.kill();
    ollama.close();
    process.exit(1);
  }
};

await step('start pokazuje model i pusty czat', async () => {
  await page.getByRole('button', { name: /^Model: lama-testowa:7b/ }).waitFor();
  await page.getByText('Ollama 0.0.0-test').waitFor();
  assert.equal(await composer().evaluate((element) => element === document.activeElement), true, 'fokus w polu wiadomości');
  await shot('start');
});

await step('wysłanie wiadomości tworzy czat z odpowiedzią', async () => {
  await composer().fill('pierwsza linia');
  await composer().press('Shift+Enter');
  await composer().pressSequentially('druga');
  assert.equal(await composer().inputValue(), 'pierwsza linia\ndruga');
  await ask('Cześć, lamo!');
  await replies().getByText('Odpowiedź na: Cześć, lamo!').waitFor();
  await chat('Cześć, lamo!').waitFor();
  await chats().getByText('Dzisiaj').waitFor();
  assert.equal(await composer().inputValue(), '');
  const [sent] = ollama.chats();
  assert.deepEqual([sent.model, sent.think, sent.options.num_ctx], ['lama-testowa:7b', true, 16384]);
});

await step('odpowiedź z kodem, tabelą i linkiem', async () => {
  await page.keyboard.press('Control+n');
  await ask('Pokaż kod');
  await replies().locator('td', { hasText: '2009' }).waitFor();
  await button('Zatrzymaj').waitFor({ state: 'detached' });
  assert.equal(await replies().locator('.hljs-keyword').first().textContent(), 'fn');
  await replies().locator('[data-copy]').click();
  await replies().getByText('Skopiowano').waitFor();
  await shot('kod');
});

await step('myślenie jest zwinięte', async () => {
  await page.keyboard.press('Control+n');
  await ask('pomyśl chwilę');
  await replies().getByText('Wynik to 42.').waitFor();
  const thought = replies().getByText('Najpierw sprawdzam');
  assert.equal(await thought.isVisible(), false);
  await replies().getByText('Myślenie').click();
  await thought.waitFor();
});

await step('przełączanie czatów nie przerywa odpowiedzi', async () => {
  await page.keyboard.press('Control+n');
  await ask('Pisz powoli');
  await replies().getByText('słowo5 ').waitFor();
  await chat('Cześć, lamo!').click();
  await replies().getByText('Odpowiedź na: Cześć, lamo!').waitFor();
  assert.equal(await replies().getByText('słowo5 ').count(), 0);
  assert.equal(ollama.writing(), 1);
  await sleep(400);
  await chat('Pisz powoli').click();
  await replies().getByText('słowo15 ').waitFor();
  await replies().getByText('słowo1 ').waitFor();
});

await step('zatrzymanie klawiszem Esc zostawia tekst', async () => {
  await page.keyboard.press('Escape');
  await replies().getByText('Zatrzymano').waitFor();
  await eventually('rozłączenie z Ollamą', () => ollama.writing() === 0);
  assert.match(await replies().innerText(), /słowo15 /);
});

await step('błąd w połowie: tekst zostaje, można ponowić', async () => {
  await page.keyboard.press('Control+n');
  await ask('awaria');
  await replies().getByText('To się zaraz').waitFor();
  await replies().getByText('model runner has unexpectedly stopped').waitFor();
  await shot('blad-modelu');
  const before = ollama.chats().length;
  await button('Ponów').click();
  await eventually('drugie zapytanie', () => ollama.chats().length === before + 1);
  await replies().getByText('model runner has unexpectedly stopped').waitFor();
  assert.equal(await replies().count(), 1);
});

await step('zmiana modelu dotyczy tylko tego czatu', async () => {
  await page.getByRole('button', { name: /^Model:/ }).click();
  await shot('modele');
  await page.getByRole('menuitemradio', { name: /mala-lama/ }).click();
  await ask('drugie pytanie');
  await replies().getByText('Odpowiedź na: drugie pytanie').waitFor();
  const last = ollama.chats().at(-1);
  // Ten model nie umie „myśleć”, a Ollama odrzuciłaby taką prośbę.
  assert.deepEqual([last.model, 'think' in last, last.options.num_ctx], ['ktos/mala-lama:latest', false, 8192]);
  await chat('Cześć, lamo!').click();
  await page.getByRole('button', { name: /^Model: lama-testowa:7b/ }).waitFor();
});

await step('obraz trafia do modelu i zostaje w historii', async () => {
  const small = png(10);
  await page.locator('input[type=file]').setInputFiles([
    { name: 'maly.png', mimeType: 'image/png', buffer: small },
    { name: 'duzy.png', mimeType: 'image/png', buffer: png(3000) },
    { name: 'popsuty.png', mimeType: 'image/png', buffer: Buffer.from('to nie jest obraz') },
  ]);
  await eventually('dwa dobre obrazy', async () => (await page.getByAltText('Dodany obraz').count()) === 2);
  await page.getByText('Nie udało się odczytać tego obrazu.').waitFor();
  await shot('obrazy');
  await ask('Co tu widać?');
  await replies().getByText('Odpowiedź na: Co tu widać?').waitFor();
  // Mały idzie bez zmian, za duży jest zmniejszony, żeby model nie liczył go w nieskończoność.
  const { images } = ollama.chats().at(-1).messages.at(-1);
  assert.deepEqual([images.length, images[0]], [2, small.toString('base64')]);
  const widths = () => page.locator('[data-role=user] img').evaluateAll((all) => all.map((image) => image.naturalWidth));
  await eventually('obrazy z bazy', async () => String(await widths()) === '10,1568');
});

await step('szukanie w treści', async () => {
  await page.keyboard.press('Control+k');
  await page.keyboard.type('unexpectedly');
  await chats().getByText('Nic nie znaleziono').waitFor();
  await page.getByRole('searchbox').fill('odpowiedz na');
  await chat('Cześć, lamo!').waitFor();
  assert.equal(await chat('Pokaż kod').count(), 0);
  await page.getByRole('searchbox').press('Escape');
  await chat('Pokaż kod').waitFor();
});

await step('zmiana nazwy i usunięcie', async () => {
  await chat('Pokaż kod').hover();
  await button('Opcje: Pokaż kod').click();
  await page.getByRole('menuitem', { name: 'Zmień nazwę' }).click();
  const field = page.getByRole('textbox', { name: 'Nazwa czatu' });
  await field.fill('Rust na start');
  await field.press('Enter');
  await chat('Rust na start').waitFor();

  await chat('awaria').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Usuń' }).click();
  await shot('usuwanie');
  await page.getByRole('dialog').getByRole('button', { name: 'Usuń' }).click();
  await chat('awaria').waitFor({ state: 'detached' });
});

await step('link nie zabiera okna aplikacji', async () => {
  await chat('Rust na start').click();
  const link = replies().getByRole('link', { name: 'dokumentacji' });
  assert.equal(await link.getAttribute('href'), 'https://doc.rust-lang.org');
  // Kliknięcie otworzyłoby przeglądarkę użytkownika, więc sprawdzamy samo przejęcie zdarzenia.
  const prevented = await link.evaluate((element) => {
    element.setAttribute('href', 'plik.md');
    return !element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  assert.equal(prevented, true);
});

await step('po ponownym uruchomieniu czaty są na miejscu', async () => {
  assert.deepEqual(app.errors, []);
  await app.close();
  app = await start();
  ({ page } = app);
  page.setDefaultTimeout(6000);
  await chat('Rust na start').click();
  await replies().locator('td', { hasText: '2009' }).waitFor();
  assert.equal(await chat('awaria').count(), 0);
});

await step('po nagłym zamknięciu zostaje część odpowiedzi', async () => {
  await page.keyboard.press('Control+n');
  await ask('Bardzo powoli');
  await replies().getByText('słowo60 ').waitFor();
  app.kill();
  await sleep(300);
  app = await start();
  ({ page } = app);
  page.setDefaultTimeout(6000);
  await chat('Bardzo powoli').click();
  await replies().getByText('słowo10 ').waitFor();
  await replies().getByText('Zatrzymano').waitFor();
  assert.equal(await button('Zatrzymaj').count(), 0);
});

assert.deepEqual(app.errors, []);
await app.close();
ollama.close();
console.log('Czat: wszystko działa.');
