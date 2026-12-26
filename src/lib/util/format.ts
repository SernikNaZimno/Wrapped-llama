import type { Stats } from '../types';

const decimal = new Intl.NumberFormat('pl', { maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat('pl');

/** `ktos/model:latest` → `model`. */
export const shortModel = (name: string) => name.replace(/^.*\//, '').replace(/:latest$/, '');

export const formatSize = (bytes: number) =>
  bytes >= 1e9 ? `${decimal.format(bytes / 1e9)} GB` : `${whole.format(Math.round(bytes / 1e6))} MB`;

export const formatTokens = (count: number) => (count < 1024 ? String(count) : `${Math.round(count / 1024)}k`);

export const formatCount = (count: number) => whole.format(count);

/** Szybkość pisania odpowiedzi albo `null`, gdy nie ma z czego jej policzyć. */
export const speed = ({ replyTokens, replyMs }: Stats) =>
  replyTokens > 0 && replyMs > 0 ? `${decimal.format((replyTokens * 1000) / replyMs)} tok/s` : null;
