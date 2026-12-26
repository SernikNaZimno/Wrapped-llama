import type { Group } from './dates';

const parts = (path: string) => path.split(/[\\/]/).filter(Boolean);

/** Ostatnia część ścieżki, a dla całego dysku ona sama. */
export const folderName = (path: string) => (parts(path).length > 1 ? parts(path).at(-1)! : path);

/** Dzieli listę na foldery, od tego z najnowszym elementem. */
export function groupByFolder<T extends { folder: string }>(items: T[]): Group<T>[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(item.folder);
    if (group) group.push(item);
    else groups.set(item.folder, [item]);
  }
  const names = [...groups.keys()].map(folderName);
  return [...groups].map(([folder, items]) => {
    const name = folderName(folder);
    const unique = names.filter((other) => other === name).length === 1;
    return { key: folder, label: unique ? name : `${name} (${parts(folder).at(-2)})`, items };
  });
}
