import { expect, test } from 'vitest';
import { blocks, renderBlock } from './render';

const dom = (markdown: string, final = true) => {
  const root = document.createElement('div');
  root.innerHTML = renderBlock(markdown, final);
  return root;
};

test('nie przepuszcza skryptów, zdarzeń ani adresów javascript:', () => {
  const root = dom(
    [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      '[klik](javascript:alert(1))',
      '<div onclick="alert(1)" style="position:fixed">x</div>',
      '<iframe src="http://example.com"></iframe>',
      '<svg><script>alert(1)</script></svg>',
    ].join('\n\n'),
  );
  expect(root.querySelectorAll('script, iframe, img, svg, style, form')).toHaveLength(0);
  for (const element of root.querySelectorAll('*')) {
    for (const { name, value } of element.attributes) {
      expect(name).not.toMatch(/^on|^style$/);
      expect(value).not.toMatch(/javascript:/i);
    }
  }
});

test('znacznik użyty w tekście widać, zamiast znikać', () => {
  expect(dom('Dodaj <Button primary> do pliku').textContent?.trim()).toBe('Dodaj <Button primary> do pliku');
  expect(dom('a<br>b').querySelectorAll('br')).toHaveLength(1);
});

test('niedomknięty blok kodu w trakcie pisania jest już kodem', () => {
  const root = dom('```js\nconst a = 1;\nconst b', false);
  expect(root.querySelector('pre code')?.textContent).toBe('const a = 1;\nconst b');
  expect(root.querySelector('.code-head')?.textContent).toContain('js');
});

test('koloruje znany język, a nieznany zostawia bez zmian i bez HTML', () => {
  expect(dom('```python\ndef f(): pass\n```').querySelector('.hljs-keyword')?.textContent).toBe('def');
  const unknown = dom('```wymyślony\n<b>x</b> & y\n```').querySelector('pre code')!;
  expect([unknown.textContent, unknown.children.length]).toEqual(['<b>x</b> & y', 0]);
});

test('obraz z internetu staje się linkiem, bo okno nic nie pobiera z sieci', () => {
  const link = dom('![schemat](https://example.com/a.png)').querySelector('a')!;
  expect([link.textContent, link.getAttribute('href')]).toEqual(['schemat', 'https://example.com/a.png']);
});

test('tabele, listy zadań i przekreślenia działają', () => {
  const root = dom('| a | b |\n|---|---|\n| 1 | 2 |');
  expect(root.querySelectorAll('table td')).toHaveLength(2);
  expect(dom('- [x] gotowe').querySelector<HTMLInputElement>('input')?.disabled).toBe(true);
  expect(dom('~~nie~~').querySelector('del')).not.toBeNull();
});

const SAMPLE = [
  '# Nagłówek\n\nAkapit z **pogrubieniem**\ni drugą linią.\n\n',
  '- jeden\n\n- dwa\n  - zagnieżdżony\n\n  akapit w liście\n\n1. ciasna\n2. lista\n\nakapit\n\n1. luźna\n\n2. lista\n\n',
  '```rust\nfn main() {\n\n    println!("cześć");\n}\n```\n\n',
  '| a | b |\n|---|---|\n| 1 | 2 |\n\n> cytat\n> dalej\n\nTytuł\n---\n\nkoniec <br> *x*\n',
].join('');

test('link z adresem podanym na końcu działa', () => {
  const text = 'Opis jest [tutaj][1].\n\nDrugi akapit.\n\n[1]: https://example.com/opis\n';
  const links = blocks(text).flatMap((block) => [...dom(block).querySelectorAll('a')]);
  expect(links.map((link) => link.getAttribute('href'))).toEqual(['https://example.com/opis']);
});

test('podział na bloki niczego nie gubi', () => {
  expect(blocks(SAMPLE).join('')).toBe(SAMPLE);
  expect(blocks('')).toEqual([]);
  expect(blocks('a\r\n\r\nb').join('')).toBe('a\n\nb');
});

test('dopisywanie znak po znaku daje to samo co podział całości', () => {
  let previous: string[] = [];
  for (let length = 0; length <= SAMPLE.length; length++) {
    const text = SAMPLE.slice(0, length);
    previous = blocks(text, previous);
    expect(previous, `po ${length} znakach`).toEqual(blocks(text));
  }
});

test('dopisanie tekstu nie zmienia wcześniejszych bloków, a inny tekst nie dziedziczy starych', () => {
  const before = blocks(SAMPLE);
  const after = blocks(`${SAMPLE}\nnowy akapit`, before);
  expect(after.slice(0, before.length - 1)).toEqual(before.slice(0, -1));
  expect(blocks('zupełnie\n\ninny\n\ntekst\n\ntutaj', before)).toEqual(['zupełnie\n\n', 'inny\n\n', 'tekst\n\n', 'tutaj']);
});
