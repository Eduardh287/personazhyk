// The small pixel icons that mark a project over its manager. Shared by the main process, the
// helpers window and the settings window.
(function () {
  // 7 x 7 cells each.
  const SYMBOLS = {
    star: { title: 'Зірка', rows: ['...#...', '...#...', '#######', '.#####.', '..###..', '.##.##.', '.#...#.'] },
    heart: { title: 'Серце', rows: ['.......', '.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'] },
    bolt: { title: 'Блискавка', rows: ['....##.', '...##..', '..##...', '.#####.', '...##..', '..##...', '.##....'] },
    moon: { title: 'Місяць', rows: ['..###..', '.##....', '###....', '###....', '###....', '.##..#.', '..###..'] },
    leaf: { title: 'Листок', rows: ['....###', '..#####', '.###.##', '.##.###', '.#.###.', '.#.##..', '#......'] },
    drop: { title: 'Крапля', rows: ['...#...', '...#...', '..###..', '.#####.', '#######', '#######', '.#####.'] },
    diamond: { title: 'Ромб', rows: ['...#...', '..###..', '.#####.', '#######', '.#####.', '..###..', '...#...'] },
    flower: { title: 'Квітка', rows: ['..###..', '..###..', '###.###', '##...##', '###.###', '..###..', '..###..'] },
  };
  const DEFAULT_SYMBOL = 'star';
  const isSymbol = (id) => typeof id === 'string' && Object.hasOwn(SYMBOLS, id);
  // The painted cells as [x, y].
  const symbolCells = (id) => SYMBOLS[isSymbol(id) ? id : DEFAULT_SYMBOL].rows
    .flatMap((row, y) => [...row].flatMap((cell, x) => (cell === '#' ? [[x, y]] : [])));

  const api = { SYMBOLS, DEFAULT_SYMBOL, isSymbol, symbolCells };
  if (typeof module !== 'undefined') module.exports = api;
  else window.Symbols = api;
})();
