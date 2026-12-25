/* global document, window */
// Name, hair shadow / base / highlight, shirt base / shadow.
const cast = [
  ['小麦', '#a3793e', '#e6be62', '#fff09d', '#86bc3b', '#52872e'],
  ['小悠', '#715033', '#a77750', '#d39e67', '#e38b75', '#a94f4f'],
  ['小葵', '#514159', '#886984', '#c8a5bf', '#eab453', '#b46d32'],
  ['阿森', '#414038', '#656558', '#96957b', '#548eaf', '#396282'],
  ['阿枫', '#893f30', '#c36240', '#f69d66', '#478d88', '#236462'],
  ['小满', '#533632', '#875044', '#c77e60', '#6dc7ae', '#348b83'],
  ['阿启', '#353d56', '#56638a', '#96a8d6', '#7e6ed4', '#5243a3'],
];
// dir: 0 front, 1 right, -1 left, 2 back. 9 is the neutral pose.
function draw(id, dir, act = 9) {
  const tile = document.createElement('canvas');
  tile.width = 32;
  tile.height = 32;
  const g = tile.getContext('2d'),
    [, H, M, L, J, D] = cast[id];
  g.translate(16, 0);
  if (dir < 0) g.scale(-1, 1);
  const p = {
    '#': '#322a29',
    h: H,
    m: M,
    l: L,
    f: '#ffecc6',
    s: '#edbe8b',
    e: '#523b2c',
    w: '#fffcf0',
    g: J,
    d: D,
    b: '#856957',
    u: '#5c4844',
    v: '#dcd9c9',
  };
  function rows(y, a, x) {
    a.forEach((row, j) =>
      [...row].forEach((k, i) => {
        if (p[k]) {
          g.fillStyle = p[k];
          g.fillRect(x + i, y + j, 1, 1);
        }
      }),
    );
  }
  const side = dir === 1 || dir === -1;
  if (id === 1 && dir !== 2)
    rows(
      13,
      [
        '..###..',
        '.#mmm#.',
        '#mmhh#.',
        '#hhgg#.',
        '.#gg#..',
        '.#mmh#.',
        '#mmmh#.',
        '#mmmh#.',
        '.#hh#..',
        '..##...',
      ],
      -12,
    );
  rows(
    17,
    side
      ? [
          '...#######...',
          '..#dwwgggg#..',
          '..#wwgggggd#.',
          '..#wwgggggd#.',
          '..#wwgggggd#.',
          '..#vvggggdd#.',
          '..#ssdddddd#.',
          '...##ubbbbu#.',
          '...#bbbbuu#..',
          '...#uubbb#...',
          '...#uuuub#...',
          '....#####....',
        ]
      : [
          '...#######...',
          '..#gggwwggg#.',
          '.#wwggggggww#',
          '.#wwggggggww#',
          '.#wwgggggdww#',
          '.#vvggggddvv#',
          '.#ssddddddss#',
          '..##ubbbbu##.',
          '...#bbbbbb#..',
          '...#bu##ub#..',
          '...#uu##uu#..',
          '...###..###..',
        ],
    -6,
  );
  if (act === -1 && side)
    rows(25, ['..#bbbbuubb#.', '.#uuu##ubbb#.', '.#uu#..#uuu#.', '..##....###..'], -6);
  if (act === 6 || act === 7) rows(20, ['#www##', '#wwwfs#', '#vvvss#', '.#####'], 5);
  const head = [
    '.......######......',
    '.....##mmmmmm##....',
    '....#mmmmmmmmmm#...',
    '...#mmmllllllmmm#..',
    '..#mmllmmmmmmllmm#.',
    '.#mmmmmmmmmmmmmmm#.',
    '.#mmmmmmmmmmmmmmmm#',
    '#hmmmmmmmmmmmmmmmm#',
    '#hmmmmmmmmmmmmmmmh#',
    '#hmmmhmmmhmmmhmmmh#',
    '#hmmhfmhhfmhhfhmhh#',
    '#hmhfsfffsffffshmh#',
    '.#hhffefffffeffhh#.',
    '.#hsffefffffeffsh#.',
    '..#sffefffffeffs#..',
    '..#hfffffffffffh#..',
    '...##sfffffffss#...',
    '.....##########....',
  ];
  if (side)
    head.splice(
      7,
      11,
      '#hmmmmmmmmmmmmmmmm#',
      '#hmmmmmmmmmhmmmmmh#',
      '#hmmmmmmhmmfhhmmh#.',
      '#hmmmmhhfhffffhhf#.',
      '#hmmmmhffffffffff#.',
      '.#hmmhfsfffeeffff#.',
      '.#hmmhsfffeefffff#.'.replace('eeff', 'feef'),
      '..#hmhhsfffeeffff#.',
      '...#hmhhffffffff#..',
      '....##hhhssffffs#..',
      '......##########...',
    );
  if (id === 3)
    head.splice(
      2,
      4,
      '....#mmmmmllmmm#...',
      '..##mmmlllmmmmmm#..',
      '.#mmmmmmmmmmmmmmm#.',
      '..#mmmmmmmmmmmmmm#.',
    );

  if (id === 2) {
    head.splice(
      7,
      5,
      ...(side
        ? [
            '#hmmmmmmmmmmmmhmmm#',
            '#hmmmmmmmmmmmhfhmm#',
            '#hmmmmmmmmmhhfffh#.',
            '#hmmmmmmhhhf fffff#.'.replace(' ', ''),
            '#hmmmmhhfffffffff#.',
          ]
        : [
            '#hmmmmmmmmmhhmmmmm#',
            '#hmmmmmmmmhffhmmmh#',
            '#hmmmmmmhhffffhmmh#',
            '#hmmmmhhfffffffhmh#',
            '#hmmhhfffffffffhmh#',
          ]),
    );
  }
  if (id === 4) {
    head.splice(
      0,
      7,
      '.....##..###.......',
      '....#mm##mmm###....',
      '...##mmmmmmmmmm#...',
      '..#mmmlmmmmllmmm##.',
      '.#mmmlmllllmmmmm#..',
      '..#mmmmmmmmmmmmmm#.',
      '.#mmmmmmmmmmmmmmmm#',
    );
    if (!side) head[10] = '#hmmhmhhffhmhhfhmh#';
  }

  if (id === 5) {
    head.splice(
      7,
      5,
      ...(side
        ? [
            '#hmmmmmmmmmmmmmmmm#',
            '#hmmmmmmmmhhmmmmmh#',
            '#hmmmmmmmhffhmmhh#.',
            '#hmmmmhhfffffhhff#.',
            '#hmmmmhffffffffff#.',
          ]
        : [
            '#hmmmmmmmmmmmmmmmh#',
            '#hmmmmhmmmmmhmmmmh#',
            '#hmmmhfhmmmhfhmmmh#',
            '#hmmhfffhmhfffhmmh#',
            '#hmhfffffhfffffhmh#',
          ]),
    );
    const braid = [
      '..###..',
      '.#hhh#.',
      '.#ggg#.',
      '..#g#..',
      '.#mmh#.',
      '.#hmh#.',
      '.#mhh#.',
      '..#hh#.',
      '...##..',
    ];
    rows(13, braid, side ? -12 : -11);
    if (!side)
      rows(
        13,
        braid.map((v) => [...v].reverse().join('')),
        6,
      );
  }
  if (dir === 2) {
    head.splice(
      7,
      11,
      '#hmmmmmmmmmmmmmmmh#',
      '#hmmmmmmmmmmmmmmmh#',
      '#hmmmmmmmmmmmmmmmh#',
      '#hmmmmmmmmmmmmmmmh#',
      '#hmmmmmmmmmmmmmmmh#',
      '.#hmmmmmmmmmmmmmh#.',
      '.#hhmmmmmmmmmmmhh#.',
      '..#hhmmmmmmmmmhh#..',
      '..#hhhhhhhhhhhhh#..',
      '...##hhhhhhhhh##...',
      '.....#########.....',
    );
    if (id === 2)
      head.splice(
        12,
        6,
        '#hmmmmmmmmmmmmmmmh#',
        '#hmmmmmmmmmmmmmmmh#',
        '#hhmmmmmmmmmmmmmhh#',
        '.#hhmmmmmmmmmmmhh#.',
        '..#hhhhhhhhhhhhh#..',
        '...#############...',
      );
    rows(18, ['gggggg', 'gggggg', 'gggggg', 'gggggg', 'gggggg', 'dddddd'], -2);
  }
  if (id === 6) {
    head.splice(
      0,
      7,
      '.......######......',
      '.....##mmllmm##....',
      '....#mmllllllmm#...',
      '...#mmmmmmmmmmmm#..',
      '..#mmhmmmmmmmmhmm#.',
      '.#mmmmmmmmmmmmmmmm#',
      '.#mmmmmmmmmmmmmmmm#',
    );
    if (side) {
      head[9] = '#hmmmmmmhmmfhhmmh#.';
      head[10] = '#hmmmmhhfhffffhhf#.';
    }
  }
  rows(1, head, -9);
  if (id === 6 && dir !== 2) {
    rows(10, ['gg', 'gg'], side ? 0 : 7);
    if (!side) {
      g.fillStyle = '#70efd2';
      g.fillRect(8, 11, 1, 1);
    }
  }

  if (id === 2 && dir !== 2) {
    rows(12, ['#hmmh#', '#hmmh#', '#hmmh#', '#hmhh#', '.#hmh#', '..#hh#', '...##.'], -9);
    if (!side) rows(12, ['#mmh#', '#mmh#', '#mmh#', '#hmh#', '#mh#.', '#hh#.', '.##..'], 5);
    if (!side) rows(12, ['s', 'f', 'f', 'f', 's'], -4);
    if (!side) rows(8, ['.g.', 'ggg', '.g.'], 5);
  }
  if (id === 1 && dir === 2)
    rows(
      12,
      [
        '..###..',
        '.#mmm#.',
        '#hmmmh#',
        '.#ggg#.',
        '..#g#..',
        '.#mmm#.',
        '.#mmh#.',
        '#hmmh#.',
        '#hmhh#.',
        '.#hh#..',
        '..##...',
      ],
      -3,
    );
  if (side) rows(19, ['.###.', '#www#', '#www#', '#www#', '#vvv#', '#ssf#', '.###.'], -5);
  if ([1, 2, 5].includes(id) && !side)
    rows(23, ['.ddddddd.', 'ddddddddd', 'ddddddddd', '#########'], -4);
  if (act === 2 || act === 3 || act === 0 || act === 4)
    rows(
      21,
      act === 3
        ? ['#############', '#hhhhhhhhhhh#', '#hhhhwwhhhhh#', '#hhhhhhhhhhh#', '#############']
        : ['.#####.#####.', '#wwwww#wwwww#', '#wwwww#wwwww#', '#sswww#wwwss#', '.ddddd#ddddd.'],
      -6,
    );
  if ([1, 2, 5].includes(id) && side) rows(24, ['ddddddddd', 'ddddddddd', '#########'], -4);
  return tile;
}

// The studio drew Xiaokui before Asen. The workbench uses the opposite row order.
window.drawTownPeople = function drawTownPeople() {
  const canvas = document.createElement('canvas');
  const order = [0, 1, 3, 2, 4, 5, 6];
  canvas.width = 96;
  canvas.height = 32 * order.length;
  const ctx = canvas.getContext('2d');
  order.forEach((id, row) => {
    for (const dir of [0, 1, 2]) ctx.drawImage(draw(id, dir), 32 * dir, 32 * row);
  });
  return canvas;
};
