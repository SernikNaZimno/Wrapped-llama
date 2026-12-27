// Wspólne narzędzia testów w prawdziwym oknie.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { launch, OUT, sleep } from './app.mjs';
import { fakeOllama } from './fake-ollama.mjs';

export async function eventually(what, check, timeout = 6000) {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(40)) if (await check()) return;
  throw new Error(`Nie doczekano się: ${what}`);
}

/**
 * Kolejne kroki jednego testu. Pierwszy nieudany robi zrzut okna i kończy wszystko.
 * E2E_THEME=dark i E2E_SIZE=560x640 sprawdzają to samo w innym motywie i rozmiarze.
 */
export function scenario(name, cleanup) {
  let app;
  const test = {
    get app() {
      return app;
    },
    get page() {
      return app.page;
    },
    /** Uruchamia aplikację, a gdy już działa, najpierw ją zamyka. */
    async start(options, { kill = false } = {}) {
      if (kill) await app.kill();
      else await app?.close();
      app = await launch(options);
      app.page.setDefaultTimeout(6000);
      const { E2E_THEME, E2E_SIZE } = process.env;
      if (E2E_THEME) await app.page.emulateMedia({ colorScheme: E2E_THEME });
      if (E2E_SIZE) {
        const [width, height] = E2E_SIZE.split('x').map(Number);
        await app.page.setViewportSize({ width, height });
      }
      await app.page.locator('footer:not(.connecting)').waitFor();
    },
    /** Zrzut okna. Przy okazji sprawdza, czy wszystko, czego się używa, mieści się w oknie. */
    async shot(file) {
      await app.page.screenshot({ path: path.join(OUT, `${name}-${file}.png`) });
      const outside = await app.page.evaluate(() =>
        [...document.querySelectorAll('button, textarea')]
          .filter((element) => element.checkVisibility() && element.getBoundingClientRect().right > innerWidth)
          .map((element) => element.ariaLabel ?? element.textContent.trim()),
      );
      assert.deepEqual(outside, [], 'poza oknem');
    },
    button: (label) => app.page.getByRole('button', { name: label, exact: true }),
    async step(title, action) {
      const from = Date.now();
      try {
        await action();
        console.log(`ok   ${title} (${Date.now() - from} ms)`);
      } catch (error) {
        await app.page.screenshot({ path: path.join(OUT, `${name}-blad.png`) }).catch(() => {});
        console.log(`BŁĄD ${title}\n${error.stack}\nkonsola: ${app.errors.join('\n')}\naplikacja: ${app.output()}`);
        app.kill();
        cleanup();
        process.exit(1);
      }
    },
    async end() {
      assert.deepEqual(app.errors, []);
      await app.close();
      cleanup();
      console.log(`${name}: wszystko działa.`);
    },
  };
  return test;
}

/** Test panelu Code: prawdziwe Qwen Code z własnymi ustawieniami, atrapa modelu i folder projektu. */
export async function codeScenario(name, { models } = {}) {
  const base = path.join(OUT, name);
  rmSync(base, { recursive: true, force: true });
  const folder = path.join(base, 'Zażółć gęślą jaźń');
  const home = path.join(base, 'qwen');
  mkdirSync(folder, { recursive: true });
  mkdirSync(home);
  writeFileSync(path.join(folder, 'stary.txt'), 'linia pierwsza\nlinia druga\nlinia trzecia\n');
  const ollama = await fakeOllama({ folder, models });
  const test = scenario(name, () => ollama.close());
  const { step, button } = test;
  const options = { dataDir: path.join(base, 'dane'), env: { OLLAMA_HOST: ollama.host, QWEN_HOME: home } };
  /** Agent skończył i można pisać dalej. */
  const idle = () => button('Zatrzymaj').waitFor({ state: 'detached', timeout: 20_000 });

  return Object.assign(Object.create(test, Object.getOwnPropertyDescriptors(test)), {
    base,
    folder,
    ollama,
    step,
    button,
    start: (how) => test.start(options, how),
    composer: () => test.page.getByRole('textbox', { name: 'Wiadomość' }),
    sessions: () => test.page.getByRole('navigation', { name: 'Sesje' }),
    card: () => test.page.getByRole('region', { name: 'Prośba agenta' }),
    tool: (tool) => test.page.locator(`[data-tool=${tool}]`).last(),
    replies: () => test.page.locator('[data-role=assistant]'),
    /** Zamiast systemowego okna wyboru: folder wpisany jak po wcześniejszym wybraniu. */
    async pick(folders) {
      await test.page.evaluate((all) => {
        localStorage.setItem('foldery', JSON.stringify(all));
        localStorage.setItem('ustawienia', JSON.stringify({ mode: 'code', folder: all[0] }));
        location.reload();
      }, folders);
      await test.page.getByText('Qwen Code działa').waitFor({ timeout: 20_000 });
    },
    async ask(text) {
      await idle(); // dopóki agent pracuje, Enter nie wysyła
      const composer = test.page.getByRole('textbox', { name: 'Wiadomość' });
      await composer.fill(text);
      await composer.press('Enter');
    },
    async mode(label) {
      await test.page.getByRole('button', { name: /^Tryb:/ }).click();
      await test.page.getByRole('menuitemradio', { name: new RegExp(`^${label}`) }).click();
      await button(`Tryb: ${label}`).waitFor();
    },
    idle,
    /** Procesy Qwen Code uruchomione przez testowaną aplikację. */
    agents() {
      const query = `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${test.app.child.pid}' | Where-Object Name -eq 'node.exe' | ForEach-Object ProcessId`;
      return execFileSync('powershell', ['-NoProfile', '-Command', query], { encoding: 'utf8' }).split(/\s+/).filter(Boolean);
    },
  });
}
