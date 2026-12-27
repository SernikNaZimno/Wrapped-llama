// Atrapa Ollamy: te same adresy i format, ale odpowiedzi ustalone z góry i bez karty graficznej.
import http from 'node:http';
import path from 'node:path';
import { sleep } from './app.mjs';

export const MODELS = [
  {
    name: 'lama-testowa:7b',
    size: 4_700_000_000,
    details: { parameter_size: '7.0B', quantization_level: 'Q4_K_M', context_length: 262144 },
    capabilities: ['completion', 'vision', 'tools', 'thinking'],
  },
  {
    name: 'ktos/mala-lama:latest',
    size: 800_000_000,
    details: { parameter_size: '1.0B', quantization_level: 'Q8_0', context_length: 8192 },
    capabilities: ['completion'],
  },
];

export const MARKDOWN = `Oto przykład w **Rust**:

\`\`\`rust
fn main() {
    let imie = "Świat";
    println!("Cześć, {imie}!"); // powitanie
}
\`\`\`

| Język | Rok |
|---|---|
| Rust | 2015 |
| Go | 2009 |

1. Zapisz plik.
2. Uruchom \`cargo run\`.

> Więcej w [dokumentacji](https://doc.rust-lang.org).
`;

/** Co odpowiada model, zależnie od treści pytania i od tego, który raz je dostaje: [opóźnienie w ms, porcja]. */
function* script(text, attempt) {
  const words = (value, delay) => value.split(/(?<= )/).map((content) => [delay, { content }]);
  if (text.includes('powoli')) {
    for (let i = 1; i <= 2000; i++) yield [40, { content: `słowo${i} ` }];
  } else if (text.includes('awaria')) {
    yield* words('To się zaraz urwie', 10);
    yield [10, { error: 'model runner has unexpectedly stopped' }];
  } else if (text.includes('bajka') && attempt === 1) {
    yield* words('Dawno, dawno temu', 10);
    yield [10, { done_reason: 'length' }];
  } else if (text.includes('bajka')) {
    yield [10, { error: 'model is too large for system memory' }];
  } else if (text.includes('20 tysięcy')) {
    const long = MARKDOWN.repeat(Math.ceil(20_000 / MARKDOWN.length));
    for (let i = 0; i < long.length; i += 16) yield [5, { content: long.slice(i, i + 16) }];
  } else if (text.includes('kod')) {
    yield* words(MARKDOWN, 2);
  } else if (text.includes('pomyśl')) {
    yield* words('Najpierw sprawdzam, o co chodzi. Potem liczę.', 10).map(([delay, { content }]) => [delay, { thinking: content }]);
    yield* words('Wynik to 42.', 10);
  } else {
    yield* words(`Odpowiedź na: ${text}`, 10);
  }
}

/**
 * Kroki agenta w Code, zależnie od słów w poleceniu: kolejne wywołania narzędzi, a na końcu
 * odpowiedź. Napis to odpowiedź, tablica to [narzędzie, argumenty].
 */
const agentScripts = (folder) => {
  const file = (name) => path.join(folder, name);
  return {
    'utwórz plik': [['write_file', { file_path: file('nowy.txt'), content: 'Ala ma kota\nKot ma Alę\n' }], 'Plik jest **gotowy**.'],
    'zmień plik': [
      ['read_file', { file_path: file('stary.txt') }],
      ['edit', { file_path: file('stary.txt'), old_string: 'linia druga', new_string: 'linia 2 (zmieniona)' }],
      'Skończyłem ze zmianą.',
    ],
    'uruchom komendę': [
      ['run_shell_command', { command: 'echo hej z komendy', description: 'Wypisz tekst', is_background: false }],
      'Komenda wykonana.',
    ],
    'długi wynik': [
      [
        'run_shell_command',
        { command: 'node -e "for (let i = 1; i <= 1000; i++) console.log(\'wiersz \' + i)"', description: 'Wypisz 1000 wierszy', is_background: false },
      ],
      'To był długi wynik.',
    ],
    'komendę obok': [
      [
        'run_shell_command',
        { command: 'mkdir obok', description: 'Utwórz folder', is_background: true, directory: path.dirname(folder) },
      ],
      'Folderu nie ma.',
    ],
    'wolna komenda': [
      [
        'run_shell_command',
        {
          command: 'node -e "let i = 0; setInterval(() => { console.log(\'krok \' + ++i); if (i === 3) process.exit(1); }, 700)"',
          description: 'Trzy kroki i błąd',
          is_background: false,
        },
      ],
      'Komenda skończyła się błędem.',
    ],
    'lista zadań': [
      ['todo_write', { todos: [{ id: '1', content: 'Krok pierwszy', status: 'in_progress' }, { id: '2', content: 'Krok drugi', status: 'pending' }] }],
      ['todo_write', { todos: [{ id: '1', content: 'Krok pierwszy', status: 'completed' }, { id: '2', content: 'Krok drugi', status: 'in_progress' }] }],
      'Mam listę zadań.',
    ],
    'zapytaj mnie': [
      [
        'ask_user_question',
        {
          questions: [
            {
              question: 'Jaki kolor wybierasz?',
              header: 'Kolor',
              options: [{ label: 'Niebieski', description: 'Spokojny' }, { label: 'Czerwony', description: 'Mocny' }],
              multiSelect: false,
            },
            {
              question: 'Co dodać?',
              header: 'Dodatki',
              options: [{ label: 'Testy', description: 'Sprawdzą kod' }, { label: 'Opis', description: 'README' }],
              multiSelect: true,
            },
          ],
        },
      ],
      'Dziękuję za odpowiedź.',
    ],
    'przygotuj plan': [
      ['exit_plan_mode', { plan: '# Plan\n\n1. Utworzyć `nowy.txt`.\n2. Sprawdzić wynik.' }],
      'Plan przyjęty.',
    ],
    'wyślij podagenta': [
      ['agent', { description: 'Czytanie pliku', prompt: 'Podagencie, przeczytaj plik stary.', subagent_type: 'general-purpose' }],
      'Podagent skończył.',
    ],
    'podagent od razu': [
      [
        'agent',
        { description: 'Czytanie pliku', prompt: 'Przeczytaj plik stary.', subagent_type: 'general-purpose', run_in_background: false },
      ],
      'Podagent odpowiedział.',
    ],
    'przeczytaj plik': [['read_file', { file_path: file('stary.txt') }], 'W pliku są trzy linie.'],
    'pomyśl': [{ reasoning: 'Najpierw sprawdzam, o co chodzi.', content: 'Wynik to `42`.' }],
    awaria: [{ content: 'To się zaraz urwie', broken: true }],
    // Bez tego po przerwanym pytaniu odezwałby się skrypt poprzedniego.
    'dzień dobry': ['Dzień dobry.'],
    powoli: [{ content: Array.from({ length: 2000 }, (_, i) => `słowo${i + 1} `), delay: 15 }],
  };
};

/** Następny krok agenta: ile narzędzi zadziałało od ostatniego znanego polecenia, tyle kroków za nim. */
function agentStep(scripts, messages) {
  const text = ({ content }) => (typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join('\n'));
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role !== 'user') continue;
    const name = Object.keys(scripts).find((key) => text(messages[i]).toLowerCase().includes(key));
    if (!name) continue;
    const done = messages.slice(i).filter((message) => message.role === 'tool').length;
    return scripts[name][Math.min(done, scripts[name].length - 1)];
  }
  return 'Dzień dobry.';
}

export async function fakeOllama({ models = MODELS, folder = '' } = {}) {
  const scripts = agentScripts(folder);
  /** Zapytania, które przyszły: { path, body }. */
  const requests = [];
  /** Rozmowy, w których atrapa jeszcze pisze. */
  let writing = 0;

  const server = http.createServer(async (request, response) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    requests.push({ path: request.url, body });
    const json = (value) => response.setHeader('content-type', 'application/json').end(JSON.stringify(value));

    if (request.url === '/api/version') return json({ version: '0.0.0-test' });
    if (request.url === '/api/tags') return json({ models });
    if (request.url === '/api/create') return json({ status: 'success' });
    let open = true;
    response.on('close', () => (open = false));
    if (request.url === '/v1/chat/completions') return completions(body, response, () => open);
    if (request.url !== '/api/chat') return json({ error: 'nieznany adres' });

    response.setHeader('content-type', 'application/x-ndjson');
    writing++;
    let tokens = 0;
    let done_reason = 'stop';
    const question = body.messages.at(-1).content;
    const attempt = requests.filter(({ path, body }) => path === '/api/chat' && body.messages.at(-1).content === question).length;
    for (const [delay, { error, done_reason: reason, ...message }] of script(question, attempt)) {
      await sleep(delay);
      if (!open || error) {
        writing--;
        return error ? response.end(`${JSON.stringify({ error })}\n`) : undefined;
      }
      if (reason) {
        done_reason = reason;
        continue;
      }
      tokens++;
      response.write(`${JSON.stringify({ message: { role: 'assistant', content: '', ...message }, done: false })}\n`);
    }
    writing--;
    response.end(
      `${JSON.stringify({ message: { content: '' }, done: true, done_reason, prompt_eval_count: 120, eval_count: tokens, eval_duration: tokens * 25e6 })}\n`,
    );
  });

  /** Adres zgodny z OpenAI, którego używa Qwen Code. */
  async function completions(body, response, isOpen) {
    const step = agentStep(scripts, body.messages);
    const usage = { prompt_tokens: 11000, completion_tokens: 20, total_tokens: 11020 };
    const event = (delta, finish_reason = null, extra = {}) =>
      response.write(
        `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }], ...extra })}\n\n`,
      );
    response.setHeader('content-type', 'text/event-stream');
    if (Array.isArray(step)) {
      const [name, args] = step;
      const call = { index: 0, id: `call_${requests.length}`, type: 'function', function: { name, arguments: JSON.stringify(args) } };
      event({ role: 'assistant', content: null, tool_calls: [call] });
      event({}, 'tool_calls', { usage });
      return response.end('data: [DONE]\n\n');
    }
    const { content, reasoning, delay = 5, broken } = typeof step === 'string' ? { content: step } : step;
    writing++;
    if (reasoning) event({ role: 'assistant', reasoning });
    for (const part of Array.isArray(content) ? content : content.split(/(?<= )/)) {
      await sleep(delay);
      if (!isOpen()) break;
      event({ role: 'assistant', content: part });
    }
    writing--;
    if (broken) return response.destroy();
    event({}, 'stop', { usage });
    response.end('data: [DONE]\n\n');
  }
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    host: `127.0.0.1:${server.address().port}`,
    /** Lista zainstalowanych modeli; można ją zmieniać w trakcie. */
    models,
    requests,
    chats: () => requests.filter((request) => request.path === '/api/chat').map((request) => request.body),
    writing: () => writing,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
