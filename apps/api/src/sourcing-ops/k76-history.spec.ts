import { fileChanges } from './proposal-history';

it('tracks same-name replacements across intermediate handoffs separately from removals and additions', () => {
  const photo = { id: 'a', name: 'photo.png' };
  expect(
    fileChanges(
      [photo, { id: 'b', name: 'old.pdf' }],
      [
        { ...photo, id: 'c' },
        { id: 'd', name: 'new.pdf' },
      ],
      new Map([
        ['x', 'a'],
        ['c', 'x'],
      ]),
    ),
  ).toEqual([
    { before: 'photo.png', after: 'photo.png' },
    { before: null, after: 'new.pdf' },
    { before: 'old.pdf', after: null },
  ]);
});
