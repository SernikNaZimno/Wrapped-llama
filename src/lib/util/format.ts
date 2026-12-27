import type { Stats } from '../types';

const decimal = new Intl.NumberFormat('pl', { maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat('pl');
/** Tyle znaków liczy się za jedną linię. */
const LINE = 250;

/** `ktos/model:latest` → `model`. */
export const shortModel = (name: string) => name.replace(/^.*\//, '').replace(/:latest$/, '');

export const formatSize = (bytes: number) =>
  bytes >= 1e9 ? `${decimal.format(bytes / 1e9)} GB` : `${whole.format(Math.round(bytes / 1e6))} MB`;

export const formatTokens = (count: number) => (count < 1024 ? String(count) : `${Math.round(count / 1024)}k`);

export const formatCount = (count: number) => whole.format(count);

/** Szybkość pisania odpowiedzi albo `null`, gdy nie ma z czego jej policzyć. */
export const speed = ({ replyTokens, replyMs }: Stats) =>
  replyTokens > 0 && replyMs > 0 ? `${decimal.format((replyTokens * 1000) / replyMs)} tok/s` : null;

/** Ollama mówi o braku pamięci po angielsku i na kilka sposobów, więc pod spodem jest rada po polsku. */
export const withAdvice = (error: string) =>
  /(system|out of|enough|insufficient) memory|resource limitations|(failed|unable) to allocate/i.test(error)
    ? `${error}\nGdy brakuje pamięci, pomaga mniejszy kontekst albo mniejszy model.`
    : error;

export function formatDuration(ms: number) {
  const seconds = ms / 1000;
  if (seconds < 9.95) return `${decimal.format(Math.max(0.1, seconds))} s`;
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  return [minutes && `${minutes} min`, total % 60 && `${total % 60} s`].filter(Boolean).join(' ');
}

/** Początek długiego tekstu: tyle linii, a gdy są bardzo długie, odpowiednio mniej. */
export function clip(text: string, lines: number) {
  let end = -1;
  for (let line = 0; line < lines; line++) {
    end = text.indexOf('\n', end + 1);
    if (end < 0) return text.slice(0, lines * LINE);
  }
  return text.slice(0, Math.min(end, lines * LINE));
}
