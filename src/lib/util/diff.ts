import { structuredPatch } from 'diff';

export interface DiffLine {
  /** `gap` to przerwa między odległymi zmianami. */
  kind: 'same' | 'add' | 'del' | 'gap';
  text: string;
  /** Numer w nowym pliku, a przy usuniętej linii w starym. */
  number: number | null;
}

/** Tyle niezmienionych linii widać wokół zmiany. */
const CONTEXT = 3;
/** Powyżej tylu zmienionych linii dokładne porównanie trwałoby zbyt długo. */
const MAX_EDITS = 1500;

/** Zmienione linie z otoczeniem. Pusta lista znaczy, że treść jest ta sama. */
export function diffLines(before: string, after: string): DiffLine[] {
  const old = withoutLineEndings(before);
  const now = withoutLineEndings(after);
  if (old === now) return [];
  const patch = structuredPatch('', '', old, now, '', '', { context: CONTEXT, maxEditLength: MAX_EDITS });
  if (!patch) return [...allLines(old, 'del'), ...allLines(now, 'add')];

  const lines: DiffLine[] = [];
  for (const hunk of patch.hunks) {
    if (lines.length > 0) lines.push({ kind: 'gap', text: '', number: null });
    let oldNumber = hunk.oldStart;
    let newNumber = hunk.newStart;
    for (const line of hunk.lines) {
      const text = line.slice(1);
      if (line[0] === '-') {
        lines.push({ kind: 'del', text, number: oldNumber++ });
      } else {
        lines.push({ kind: line[0] === '+' ? 'add' : 'same', text, number: newNumber++ });
        if (line[0] === ' ') oldNumber++;
      }
    }
  }
  return lines;
}

/** Różnica samych końców linii nie jest zmianą, którą warto pokazywać. */
function withoutLineEndings(text: string) {
  const unix = text.replaceAll('\r\n', '\n');
  return unix === '' || unix.endsWith('\n') ? unix : `${unix}\n`;
}

const allLines = (text: string, kind: 'add' | 'del'): DiffLine[] =>
  text.split('\n').slice(0, -1).map((line, index) => ({ kind, text: line, number: index + 1 }));
