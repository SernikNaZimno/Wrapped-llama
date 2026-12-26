import DOMPurify from 'dompurify';
import { lexer, Marked } from 'marked';
import { escapeHtml, highlight } from './highlight';

/** Znaczniki HTML, których modele używają dla wyglądu tekstu. Przechodzą bez atrybutów. */
const TEXT_TAGS = (
  'b blockquote br code del details div em h1 h2 h3 h4 h5 h6 hr i ins kbd li mark ol p pre s small span strong ' +
  'sub summary sup table tbody td th thead tr u ul'
).split(' ');
const TAG = /<!--[\s\S]*?-->|<(\/?)([a-z][\w:.-]*)(?:"[^"]*"|'[^']*'|[^'">])*>|<[!?][^>]*>/gi;
/** Dłuższy kod dostaje kolory dopiero w całości; kolorowanie go przy każdej porcji tekstu zacinałoby okno. */
const LIVE_HIGHLIGHT_LIMIT = 4000;

const create = (final: boolean) =>
  new Marked({
    gfm: true,
    renderer: {
      code({ text, lang = '' }) {
        const language = lang.trim().split(/\s+/)[0]!.toLowerCase();
        const code = final || text.length <= LIVE_HIGHLIGHT_LIMIT ? highlight(text, language) : escapeHtml(text);
        return (
          `<div class="code"><div class="code-head"><span>${escapeHtml(language || 'kod')}</span>` +
          `<button type="button" data-copy>Kopiuj</button></div><pre><code>${code}</code></pre></div>`
        );
      },
      // Inne znaczniki pokazujemy dosłownie. Usunięte po cichu zabrałyby sens zdaniu „dodaj <Button>”.
      html({ text, block }) {
        let shown = false;
        const html = text.replace(TAG, (tag, slash = '', name = '') => {
          if (TEXT_TAGS.includes(name.toLowerCase())) return `<${slash}${name}>`;
          shown = true;
          return escapeHtml(tag);
        });
        return block && shown ? `<p class="raw">${html}</p>` : html;
      },
      // Okno nic nie pobiera z internetu, więc obraz to link, który otworzy przeglądarka.
      image({ href, text }) {
        return `<a href="${escapeHtml(href)}">${escapeHtml(text || href)}</a>`;
      },
    },
  });

const finished = create(true);
const growing = create(false);

DOMPurify.setConfig({
  ALLOWED_TAGS: [...TEXT_TAGS, 'a', 'button', 'input'],
  ALLOWED_ATTR: ['align', 'checked', 'class', 'data-copy', 'disabled', 'href', 'start', 'title', 'type'],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
});

/** Adres linku podany osobno, np. „[1]: https://…”. Działa tylko wtedy, gdy tekst jest czytany w całości. */
const LINK_ADDRESS = /^ {0,3}\[[^\]]+\]:/m;

/** Blok Markdown jako bezpieczny HTML. `final` jest fałszem, dopóki model go jeszcze pisze. */
export const renderBlock = (raw: string, final = true): string =>
  DOMPurify.sanitize((final ? finished : growing).parse(raw, { async: false }));

/**
 * Dzieli tekst na bloki najwyższego poziomu, żeby w trakcie pisania rysować od nowa tylko ostatni.
 * Z wynikiem dla krótszego początku tego samego tekstu (`previous`) czyta samą końcówkę.
 */
export function blocks(markdown: string, previous: string[] = []): string[] {
  const text = markdown.replace(/\r\n?/g, '\n');
  if (LINK_ADDRESS.test(text)) return [text];
  // Dwa ostatnie bloki mogą się jeszcze zmienić albo połączyć, np. lista po pustej linii.
  let result = previous.slice(0, -2);
  let start = result.join('');
  if (!text.startsWith(start)) [result, start] = [[], ''];
  for (const { type, raw } of lexer(text.slice(start.length))) {
    if (type === 'space' && result.length > 0) result[result.length - 1] += raw;
    else result.push(raw);
  }
  return result;
}
