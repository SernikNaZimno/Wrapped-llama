// Mierzy szybkość i pamięć: node scripts/e2e/perf.mjs
// Przed pomiarem: npx tauri build --no-bundle, a w APP_EXE ścieżka do wersji docelowej.
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { launch, OUT, sleep } from './app.mjs';
import { fakeOllama, MARKDOWN } from './fake-ollama.mjs';
import { eventually } from './kit.mjs';

const CHATS = 2000;
const MESSAGES = 500;
const dataDir = path.join(OUT, 'pomiary');
rmSync(dataDir, { recursive: true, force: true });
const ollama = await fakeOllama();
const options = { dataDir, env: { OLLAMA_HOST: ollama.host } };
const report = (what, value) => console.log(`${what.padEnd(58)} ${value}`);

async function start() {
  const app = await launch(options);
  app.page.setDefaultTimeout(10_000);
  await app.page.locator('footer.ready').waitFor();
  // Chwila, w której użytkownik zobaczył interfejs.
  const paint = await app.page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime);
  const origin = await app.page.evaluate(() => performance.timeOrigin);
  return Object.assign(app, { shown: Math.round(origin + (await paint.jsonValue()) - app.startedAt) });
}

/** Pamięć prywatna aplikacji razem z procesami WebView2, jak w Menedżerze zadań. */
function memory(pid) {
  const script = `
    $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
    $tree = @(${pid}); do { $n = $tree.Count; $tree = @($tree + ($all | Where-Object { $tree -contains $_.ParentProcessId }).ProcessId | Sort-Object -Unique) } while ($tree.Count -gt $n)
    $used = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $tree -contains $_.IDProcess }
    "$(($used | Where-Object IDProcess -eq ${pid}).WorkingSetPrivate) $(($used | Measure-Object WorkingSetPrivate -Sum).Sum)"`;
  const [own, all] = execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim().split(' ').map(Number);
  return `${Math.round(all / 2 ** 20)} MB (w tym sama aplikacja ${Math.round(own / 2 ** 20)} MB)`;
}

/** Odstępy między klatkami w trakcie `action`. */
async function frames(page, action) {
  await page.evaluate(() => {
    const gaps = (window.gaps = []);
    let last = performance.now();
    const tick = (now) => {
      gaps.push(now - last);
      last = now;
      window.watching = requestAnimationFrame(tick);
    };
    window.watching = requestAnimationFrame(tick);
  });
  await action();
  const gaps = await page.evaluate(() => (cancelAnimationFrame(window.watching), window.gaps));
  gaps.sort((a, b) => a - b);
  const at = (part) => gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * part))].toFixed(0);
  return `typowo ${at(0.5)} ms, 99% poniżej ${at(0.99)} ms, najdłużej ${at(1)} ms (${gaps.length} klatek)`;
}

function fill() {
  const db = new DatabaseSync(path.join(dataDir, 'chats.db'));
  db.exec('BEGIN');
  const chat = db.prepare('INSERT INTO chats (title, model, created_at, updated_at) VALUES (?, ?, ?, ?)');
  const message = db.prepare("INSERT INTO messages (chat_id, role, content, model, status, created_at) VALUES (?, ?, ?, 'lama-testowa:7b', 'done', ?)");
  const index = db.prepare('INSERT INTO search (rowid, body) VALUES (?, ?)');
  const add = (title, count, time) => {
    const id = Number(chat.run(title, 'lama-testowa:7b', time, time).lastInsertRowid);
    index.run(-id, title);
    for (let i = 0; i < count; i++) {
      const text = i % 2 ? `${MARKDOWN}\n\nTo wiadomość ${i} w rozmowie „${title}”.` : `Pytanie ${i} o temat ${id}`;
      index.run(Number(message.run(id, i % 2 ? 'assistant' : 'user', text, time).lastInsertRowid), text);
    }
  };
  const now = Date.now();
  for (let i = 0; i < CHATS - 1; i++) add(`Rozmowa numer ${i}`, 2, now - (CHATS - i) * 3_600_000);
  add('Długa rozmowa', MESSAGES, now);
  db.exec('COMMIT');
  db.close();
}

let app = await start();
report('Pierwszy start w nowym profilu, do pokazania okna', `${app.shown} ms`);
await sleep(5000);
report('Pamięć w spoczynku, pusty czat', memory(app.child.pid));
await app.close();
fill();

const starts = [];
for (let i = 0; i < 3; i++) {
  app = await start();
  starts.push(app.shown);
  if (i < 2) await app.close();
}
report(`Start z historią ${CHATS} czatów, do pokazania okna`, `${starts.join(', ')} ms`);

const { page } = app;
const list = page.getByRole('navigation', { name: 'Rozmowy' });
await list.getByRole('button', { name: 'Długa rozmowa', exact: true }).waitFor();
const opening = await page.evaluate(async (count) => {
  const from = performance.now();
  [...document.querySelectorAll('nav button')].find((button) => button.textContent.trim() === 'Długa rozmowa').click();
  while (document.querySelectorAll('[data-role]').length < count) await new Promise(requestAnimationFrame);
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
  return performance.now() - from;
}, MESSAGES);
report(`Otwarcie czatu z ${MESSAGES} wiadomościami`, `${opening.toFixed(0)} ms`);
report('Przewijanie tego czatu', await frames(page, () => page.evaluate(async () => {
  const view = document.querySelector('main:not([hidden]) .view');
  for (let i = 0; i < 180; i++) {
    view.scrollTop -= 160;
    await new Promise(requestAnimationFrame);
  }
})));

const search = page.getByRole('searchbox');
const typed = Date.now();
await search.fill('numer 1234');
await eventually('wynik', async () => (await list.getByRole('listitem').count()) === 1);
report(`Szukanie w ${CHATS} czatach, od wpisania do wyniku`, `${Date.now() - typed} ms`);
await search.fill('');
await eventually('cała lista', async () => (await list.getByRole('listitem').count()) > 100);
report('Przewijanie listy czatów', await frames(page, () => page.evaluate(async () => {
  let view = document.querySelector('nav');
  while (view && view.scrollHeight <= view.clientHeight + 1) view = view.parentElement;
  for (let i = 0; i < 180; i++) {
    view.scrollTop += 200;
    await new Promise(requestAnimationFrame);
  }
})));

await page.keyboard.press('Control+n');
report('Odpowiedź 20 tys. znaków pisana na żywo', await frames(page, async () => {
  await page.getByRole('textbox', { name: 'Wiadomość' }).fill('Napisz 20 tysięcy znaków');
  await page.keyboard.press('Enter');
  await eventually('początek', () => ollama.writing() === 1);
  await eventually('koniec', () => ollama.writing() === 0, 60_000);
}));
await sleep(3000);
report('Pamięć po tym wszystkim', memory(app.child.pid));
await app.close();
ollama.close();
