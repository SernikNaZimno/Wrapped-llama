// Atrapa Ollamy: te same adresy i format, ale odpowiedzi ustalone z góry i bez karty graficznej.
import http from 'node:http';
import { sleep } from './app.mjs';

export const MODELS = [
  {
    name: 'lama-testowa:7b',
    size: 4_700_000_000,
    details: { parameter_size: '7.0B', quantization_level: 'Q4_K_M', context_length: 131072 },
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

/** Co odpowiada model, zależnie od treści ostatniej wiadomości: [opóźnienie w ms, porcja]. */
function* script(text) {
  const words = (value, delay) => value.split(/(?<= )/).map((content) => [delay, { content }]);
  if (text.includes('powoli')) {
    for (let i = 1; i <= 2000; i++) yield [40, { content: `słowo${i} ` }];
  } else if (text.includes('awaria')) {
    yield* words('To się zaraz urwie', 10);
    yield [10, { error: 'model runner has unexpectedly stopped' }];
  } else if (text.includes('kod')) {
    yield* words(MARKDOWN, 2);
  } else if (text.includes('pomyśl')) {
    yield* words('Najpierw sprawdzam, o co chodzi. Potem liczę.', 10).map(([delay, { content }]) => [delay, { thinking: content }]);
    yield* words('Wynik to 42.', 10);
  } else {
    yield* words(`Odpowiedź na: ${text}`, 10);
  }
}

export async function fakeOllama({ models = MODELS } = {}) {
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
    if (request.url !== '/api/chat') return json({ error: 'nieznany adres' });

    let open = true;
    response.on('close', () => (open = false));
    response.setHeader('content-type', 'application/x-ndjson');
    writing++;
    let tokens = 0;
    for (const [delay, { error, ...message }] of script(body.messages.at(-1).content)) {
      await sleep(delay);
      if (!open || error) {
        writing--;
        return error ? response.end(`${JSON.stringify({ error })}\n`) : undefined;
      }
      tokens++;
      response.write(`${JSON.stringify({ message: { role: 'assistant', content: '', ...message }, done: false })}\n`);
    }
    writing--;
    response.end(
      `${JSON.stringify({ message: { content: '' }, done: true, prompt_eval_count: 120, eval_count: tokens, eval_duration: tokens * 25e6 })}\n`,
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    host: `127.0.0.1:${server.address().port}`,
    requests,
    chats: () => requests.filter((request) => request.path === '/api/chat').map((request) => request.body),
    writing: () => writing,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
