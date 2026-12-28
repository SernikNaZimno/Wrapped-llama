// Uruchamia prawdziwą aplikację z osobnym folderem danych i steruje jej oknem przez CDP.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** Dane i zrzuty testów. Folder tymczasowy, bo na wolnym dysku pierwszy start WebView2 trwa kilka sekund. */
export const OUT = process.env.E2E_OUT ?? path.join(tmpdir(), 'wrapped-llama-e2e');
const EXE = process.env.APP_EXE ?? path.join(ROOT, 'src-tauri/target/debug/wrapped-llama.exe');

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function until(what, action, timeout) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      const value = await action();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await sleep(60);
  }
  throw new Error(`${what}: brak po ${timeout} ms${last ? ` (${last.message})` : ''}`);
}

export async function launch({ dataDir, env = {}, exe = EXE }) {
  mkdirSync(dataDir, { recursive: true });
  const port = await freePort();
  const startedAt = Date.now();
  const child = spawn(exe, [], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      WRAPPED_LLAMA_DATA_DIR: dataDir,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
        `--remote-debugging-port=${port}`,
        // Zasłonięte okno testowe ma rysować tak samo jak widoczne.
        '--disable-features=CalculateNativeWinOcclusion',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        // Inaczej przepadają klawisze i kliknięcia sprzed pierwszej klatki, a test bywa szybszy niż ona.
        '--allow-pre-commit-input',
      ].join(' '),
      ...env,
    },
  });
  let output = '';
  child.stdout.on('data', (data) => (output += data));
  child.stderr.on('data', (data) => (output += data));
  const exited = new Promise((resolve) => child.once('exit', resolve));
  /** Nagłe zakończenie, jak po awarii. */
  const kill = () => {
    try {
      execFileSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' });
    } catch {}
    return exited;
  };

  // Aplikacja, która nie może wystartować, pisze powód i czeka z komunikatem, aż ktoś go zamknie.
  const refused = () => output.includes('Nie udało się');
  const connect = () => refused() || chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const browser = await until('okno aplikacji', connect, 25_000).catch(() => null);
  if (!browser || refused()) {
    await kill();
    throw new Error(`Aplikacja nie otworzyła okna w ${Date.now() - startedAt} ms: ${output.trim() || 'bez wyjaśnienia'}`);
  }
  // Na świeżym profilu okno przez chwilę pokazuje about:blank.
  const page = await until(
    'strona',
    () => browser.contexts()[0]?.pages().find((candidate) => candidate.url().startsWith('http://tauri.localhost')),
    15_000,
  );
  await page.locator('#app > *').first().waitFor({ timeout: 15_000 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));

  return {
    page,
    child,
    errors,
    startedAt,
    output: () => output,
    /** Zamyka jak użytkownik krzyżykiem; po 5 s wymusza. */
    async close() {
      await browser.close().catch(() => {});
      if (child.exitCode !== null) return;
      try {
        execFileSync('taskkill', ['/PID', String(child.pid)], { stdio: 'ignore' });
      } catch {}
      const done = await Promise.race([exited.then(() => true), sleep(5000)]);
      if (!done) await kill();
    },
    kill,
  };
}
