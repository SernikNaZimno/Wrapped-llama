// Sprawdza czat w prawdziwym oknie na atrapie Ollamy: node scripts/e2e/chat.mjs
import assert from 'node:assert/strict';
import { closeSync, constants, openSync, rmSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { OUT, sleep } from './app.mjs';
import { fakeOllama } from './fake-ollama.mjs';
import { eventually, scenario } from './kit.mjs';

const dataDir = path.join(OUT, 'czat');
rmSync(dataDir, { recursive: true, force: true });
const ollama = await fakeOllama();
const test = scenario('czat', () => ollama.close());
const { step, shot, button } = test;
const options = { dataDir, env: { OLLAMA_HOST: ollama.host } };
await test.start(options);

const composer = () => test.page.getByRole('textbox', { name: 'Wiadomość' });
const chats = () => test.page.getByRole('navigation', { name: 'Rozmowy' });
const chat = (title) => chats().getByRole('button', { name: title, exact: true });
const replies = () => test.page.locator('[data-role=assistant]');
const ask = async (text) => {
  await composer().fill(text);
  await composer().press('Enter');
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

await step('start pokazuje model i pusty czat', async () => {
  await test.page.getByRole('button', { name: /^Model: lama-testowa:7b/ }).waitFor();
  await test.page.getByText('Ollama 0.0.0-test').waitFor();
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
  await test.page.keyboard.press('Control+n');
  await ask('Pokaż kod');
  await replies().locator('td', { hasText: '2009' }).waitFor();
  await button('Zatrzymaj').waitFor({ state: 'detached' });
  assert.equal(await replies().locator('.hljs-keyword').first().textContent(), 'fn');
  await replies().locator('[data-copy]').click();
  await replies().getByText('Skopiowano').waitFor();
  await shot('kod');
});

await step('myślenie jest zwinięte', async () => {
  await test.page.keyboard.press('Control+n');
  await ask('pomyśl chwilę');
  await replies().getByText('Wynik to 42.').waitFor();
  const thought = replies().getByText('Najpierw sprawdzam');
  assert.equal(await thought.isVisible(), false);
  await replies().getByText('Myślenie').click();
  await thought.waitFor();
});

await step('przełączanie czatów nie przerywa odpowiedzi', async () => {
  await test.page.keyboard.press('Control+n');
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
  await test.page.keyboard.press('Escape');
  await replies().getByText('Zatrzymano').waitFor();
  await eventually('rozłączenie z Ollamą', () => ollama.writing() === 0);
  assert.match(await replies().innerText(), /słowo15 /);
});

await step('błąd w połowie: tekst zostaje, można ponowić', async () => {
  await test.page.keyboard.press('Control+n');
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

await step('odpowiedź ucięta na limicie mówi, co pomoże', async () => {
  await test.page.keyboard.press('Control+n');
  await ask('bajka');
  await replies().getByText('Odpowiedź urwała się na limicie długości.').waitFor();
  await shot('ucieta');
});

await step('nieudane pisanie od nowa zostawia gotową odpowiedź', async () => {
  await button('Ponów').click();
  await replies().getByText('model is too large for system memory').waitFor();
  await replies().getByText('pomaga mniejszy kontekst').waitFor();
  await replies().getByText('Dawno, dawno temu').waitFor();
  assert.equal(await replies().count(), 2);
  await shot('nieudane-ponowienie');
});

await step('kontekst da się zwiększyć do 256k', async () => {
  await test.page.keyboard.press('Control+n');
  await test.page.getByRole('button', { name: /^Model:/ }).click();
  const sizes = test.page.getByRole('group', { name: 'Kontekst' });
  assert.deepEqual(await sizes.getByRole('menuitemradio').allInnerTexts(), ['8k', '16k', '32k', '64k', '128k', '256k']);
  await shot('konteksty');
  // Długa lista modeli dokłada menu pasek przewijania. Obok niego rozmiary też mają się zmieścić, razem z marginesem.
  const margin = await sizes.evaluate((row) => {
    const { style } = row.parentElement;
    style.maxHeight = '120px';
    const { right } = row.lastElementChild.getBoundingClientRect();
    const margin = row.getBoundingClientRect().right - right;
    style.maxHeight = '';
    return margin;
  });
  assert.ok(margin > 1, `rozmiary nie mieszczą się w menu, margines: ${margin} px`);
  await sizes.getByRole('menuitemradio', { name: '256k' }).click();
  await test.page.keyboard.press('Escape');
  await ask('Pytanie z długą historią');
  await replies().getByText(/z 262\s144 tokenów/).waitFor();
  assert.equal(ollama.chats().at(-1).options.num_ctx, 262144);
  // Tuż po zamknięciu menu pomija kliknięcie w swój przycisk, a następny krok zaczyna się właśnie od niego.
  await sleep(200);
});

await step('zmiana modelu dotyczy tylko tego czatu', async () => {
  await test.page.getByRole('button', { name: /^Model:/ }).click();
  await shot('modele');
  await test.page.getByRole('menuitemradio', { name: /mala-lama/ }).click();
  await ask('drugie pytanie');
  await replies().getByText('Odpowiedź na: drugie pytanie').waitFor();
  const last = ollama.chats().at(-1);
  // Ten model nie umie „myśleć”, a Ollama odrzuciłaby taką prośbę.
  assert.deepEqual([last.model, 'think' in last, last.options.num_ctx], ['ktos/mala-lama:latest', false, 8192]);
  await chat('Cześć, lamo!').click();
  await test.page.getByRole('button', { name: /^Model: lama-testowa:7b/ }).waitFor();
});

await step('obraz trafia do modelu i zostaje w historii', async () => {
  const small = png(10);
  await test.page.locator('input[type=file]').setInputFiles([
    { name: 'maly.png', mimeType: 'image/png', buffer: small },
    { name: 'duzy.png', mimeType: 'image/png', buffer: png(3000) },
    { name: 'popsuty.png', mimeType: 'image/png', buffer: Buffer.from('to nie jest obraz') },
  ]);
  await eventually('dwa dobre obrazy', async () => (await test.page.getByAltText('Dodany obraz').count()) === 2);
  await test.page.getByText('Nie udało się odczytać tego obrazu.').waitFor();
  await shot('obrazy');
  await ask('Co tu widać?');
  await replies().getByText('Odpowiedź na: Co tu widać?').waitFor();
  // Mały idzie bez zmian, za duży jest zmniejszony, żeby model nie liczył go w nieskończoność.
  const { images } = ollama.chats().at(-1).messages.at(-1);
  assert.deepEqual([images.length, images[0]], [2, small.toString('base64')]);
  const widths = () => test.page.locator('[data-role=user] img').evaluateAll((all) => all.map((image) => image.naturalWidth));
  await eventually('obrazy z bazy', async () => String(await widths()) === '10,1568');
});

await step('szukanie w treści', async () => {
  await test.page.keyboard.press('Control+k');
  await test.page.keyboard.type('unexpectedly');
  await chats().getByText('Nic nie znaleziono').waitFor();
  await test.page.getByRole('searchbox').fill('odpowiedz na');
  await chat('Cześć, lamo!').waitFor();
  assert.equal(await chat('Pokaż kod').count(), 0);
  await test.page.getByRole('searchbox').press('Escape');
  await chat('Pokaż kod').waitFor();
});

await step('zmiana nazwy i usunięcie', async () => {
  await chat('Pokaż kod').hover();
  await button('Opcje: Pokaż kod').click();
  await test.page.getByRole('menuitem', { name: 'Zmień nazwę' }).click();
  const field = test.page.getByRole('textbox', { name: 'Nazwa', exact: true });
  await field.fill('Rust na start');
  await field.press('Enter');
  await chat('Rust na start').waitFor();

  await chat('awaria').click({ button: 'right' });
  await test.page.getByRole('menuitem', { name: 'Usuń' }).click();
  await shot('usuwanie');
  await test.page.getByRole('dialog').getByRole('button', { name: 'Usuń' }).click();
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
  assert.deepEqual(test.app.errors, []);
  await test.start(options);
  await chat('Rust na start').click();
  await replies().locator('td', { hasText: '2009' }).waitFor();
  assert.equal(await chat('awaria').count(), 0);
});

await step('po nagłym zamknięciu zostaje część odpowiedzi', async () => {
  await test.page.keyboard.press('Control+n');
  await ask('Bardzo powoli');
  await replies().getByText('słowo60 ').waitFor();
  await test.start(options, { kill: true });
  await chat('Bardzo powoli').click();
  await replies().getByText('słowo10 ').waitFor();
  await replies().getByText('Zatrzymano').waitFor();
  assert.equal(await button('Zatrzymaj').count(), 0);
});

await step('start czeka, aż zabita aplikacja zwolni swój folder', async () => {
  await test.app.kill();
  // Ten plik trzyma przeglądarka okna. Na obciążonym komputerze kończy się ona później, niż wstaje nowa aplikacja.
  const file = path.join(dataDir, 'webview', 'EBWebView', 'lockfile');
  const UV_FS_O_EXLOCK = 0x10000000; // Bez współdzielenia, tak jak otwiera go przeglądarka.
  let lock;
  await eventually('wolny folder po zabitej aplikacji', () => {
    try {
      return (lock = openSync(file, constants.O_RDWR | constants.O_CREAT | UV_FS_O_EXLOCK));
    } catch {
      return false;
    }
  });
  setTimeout(() => closeSync(lock), 1500);
  await test.start(options);
  await chat('Bardzo powoli').waitFor();
});

await test.end();
