import { expect, test } from 'vitest';
import { folderName, groupByFolder } from './folders';

test('nazwa folderu to ostatnia część ścieżki', () => {
  expect(['C:\\Projekty\\Sklep', 'C:\\Projekty\\Sklep\\', 'D:\\', '/home/ja/kod'].map(folderName)).toEqual(['Sklep', 'Sklep', 'D:\\', 'kod']);
});

test('sesje dzielą się według folderów, od ostatnio używanego', () => {
  const sessions = [
    { id: 1, folder: 'C:\\B' },
    { id: 2, folder: 'C:\\A' },
    { id: 3, folder: 'C:\\B' },
  ];
  expect(groupByFolder(sessions)).toEqual([
    { key: 'C:\\B', label: 'B', items: [sessions[0], sessions[2]] },
    { key: 'C:\\A', label: 'A', items: [sessions[1]] },
  ]);
});

test('foldery o tej samej nazwie da się odróżnić', () => {
  const groups = groupByFolder([{ folder: 'C:\\Sklep\\app' }, { folder: 'C:\\Blog\\app' }, { folder: 'C:\\inne' }]);
  expect(groups.map((group) => group.label)).toEqual(['app (Sklep)', 'app (Blog)', 'inne']);
});
