/* global document, window */
// Coordinates use the original 1120 × 630 workbench grid.
// Keep the seed local so repeated exports always have the same trees and flowers.
window.drawTownMap = function drawTownMap() {
  // Use a single surface so tree crowns and shadows can cross both edges of the
  // 1120px town without being clipped by a separate, opaque center image.
  const margin = 784;
  const canvas = document.createElement('canvas');
  canvas.width = 1120 + 2 * margin;
  canvas.height = 630;
  const c = canvas.getContext('2d');
  c.translate(margin, 0);
  const F = Math.floor;
  let seed = 9;
  function rand(n) {
    seed = (seed * 16807) % 2147483647;
    return F((seed / 2147483647) * n);
  }
  function r(x, y, w, h, k) {
    c.fillStyle = k;
    c.fillRect(Math.round(x), Math.round(y), w, h);
  }
  const ink = '#514952',
    dark = '#735047',
    wood = '#946949',
    tan = '#c49662',
    gold = '#f6c678',
    milk = '#fff1c3',
    teal = '#357272';
  function box(x, y, w, h, k, b = ink) {
    r(x, y, w, h, b);
    r(x + 1, y + 1, w - 2, h - 2, k);
  }
  function plank(x, y, w, h) {
    box(x, y, w, h, wood);
    r(x + 1, y + 1, w - 2, 1, gold);
    r(x + 1, y + 2, w - 2, Math.max(1, h - 4), tan);
  }
  function oval(x, y, a, b, k) {
    for (let j = -b; j <= b; j++) {
      let z = Math.round(a * Math.sqrt(1 - (j * j) / b / b));
      r(x - z, y + j, 2 * z + 1, 1, k);
    }
  }
  const paper = '#fffcef',
    stone = '#888194',
    shadow = '#43355132';
  function flowers(x, y, n) {
    for (let i = 0; i < n; i++) {
      let a = x + rand(14) - 7,
        b = y + rand(8) - 4;
      r(a, b, 1, 5, '#458858');
      r(a - 2, b + 2, 5, 1, '#599d50');
      let color = ['#fc7562', '#fffad9', '#da709b', '#fff187'][rand(4)];
      r(a - 2, b, 5, 2, color);
      r(a - 1, b - 1, 3, 4, color);
      r(a, b, 1, 1, '#f79a39');
    }
  }
  function fence(x, y, n) {
    plank(x, y - 7, n * 15, 5);
    for (let j = 0; j <= n; j++) plank(x + j * 15 - 2, y - 12, 6, 14);
  }
  function fruit(x, y) {
    oval(x, y, 20, 5, '#8dc963');
    plank(x - 4, y - 22, 9, 24);
    for (let j of [-1, 1]) for (let i = 0; i < 9; i++) r(x + i * j, y - 9 - i, 3, 4, wood);
    for (let [u, v] of [
      [-9, -21],
      [10, -22],
      [0, -31],
      [0, -19],
    ]) {
      for (let i = 0; i < 4; i++)
        oval(
          x + u - i,
          y + v - i * 2,
          13 - i * 2,
          11 - i * 2,
          ['#416249', '#568342', '#7eb348', '#a1cf54'][i],
        );
      for (let i = 0; i < 8; i++) r(x + u + rand(17) - 9, y + v + rand(11) - 8, 3, 2, '#a5ce50');
    }
    for (let [u, v] of [
      [-14, -19],
      [4, -32],
      [-4, -22],
      [13, -24],
      [7, -15],
    ]) {
      oval(x + u, y + v, 2, 3, '#b74536');
      r(x + u - 2, y + v - 2, 4, 3, '#fa6546');
      r(x + u - 1, y + v - 2, 1, 1, milk);
    }
  }
  function shell(x, y, w, h, bottom = false, tile = false) {
    r(x + 4, y + 6, w, h, shadow);
    box(x, y, w, h, '#faf6e9');
    box(x + 4, y + 3, w - 8, h - 6, '#d6cbbd');
    c.save();
    c.beginPath();
    c.rect(x + 5, y + 21, w - 10, h - 26);
    c.clip();
    for (let j = 0; j < 18; j++) {
      let Y = y + 21 + j * 7;
      r(x, Y, w, 7, tile ? '#d4e3dc' : '#e2b575');
      r(x, Y + 1, w, 5, tile ? '#eff1dc' : '#f5d399');
      for (let i = 0; i < w; i += tile ? 9 : 32) {
        let X = x + i + (tile ? 0 : (j % 2) * 13);
        r(X, Y, 1, 7, tile ? '#cedbd4' : '#d5a671');
        if (!tile) r(X + rand(12), Y + 4, rand(16), 1, '#eabf81');
      }
    }
    r(x + 5, y + 21, w, 4, shadow);
    r(x + 5, y + 21, 3, h, shadow);
    c.restore();
    r(x + 5, y + 17, w - 10, 4, stone);
    r(x + 6, y + 17, w - 12, 1, '#fff8e8');
    for (let a of [x + 1, x + w - 4]) r(a, y + 1, 2, h - 2, '#fffdf1');
    let mid = x + w / 2,
      Y = bottom ? y : y + h - 5;
    r(mid - 12, Y, 24, bottom ? 25 : 6, '#efd194');
    for (let i of [-14, 12]) box(mid + i, Y, 3, bottom ? 23 : 5, paper);
    for (let i = 0; i < 3; i++) plank(mid - 12, bottom ? y - 9 + 3 * i : y + h - 1 + 3 * i, 24, 4);
  }
  function shelf(x, y, w = 36) {
    box(x, y, w, 33, dark);
    plank(x, y, w, 5);
    for (let j = 0; j < 3; j++) {
      let b = y + 12 + j * 9;
      for (let i = 3; i < w - 4; i += 3) {
        let k = rand(3) + 5;
        r(
          x + i,
          b - k,
          2,
          k,
          ['#d77153', '#edbe61', '#8da598', '#7696ba', '#cf877c', '#a091bd'][rand(6)],
        );
        r(x + i, b - 2, 2, 1, milk);
      }
      r(x + 1, b, w - 2, 2, tan);
    }
  }
  function pot(x, y) {
    box(x - 5, y - 6, 11, 8, '#cb694d');
    r(x - 4, y - 5, 8, 1, milk);
    for (let j = 0; j < 8; j++) {
      let a = x + rand(10) - 5,
        b = y - rand(8) - 8;
      oval(a, b, 3, 4, '#39634e');
      oval(a, b - 1, 2, 3, j % 2 ? '#90c259' : '#6aab61');
    }
  }
  function desk(x, y, w = 36) {
    r(x + 2, y + 4, w, 18, shadow);
    for (let i of [x + 1, x + w - 5]) box(i, y + 13, 4, 9, wood);
    plank(x, y, w, 17);
    r(x + 2, y + 2, w - 4, 11, '#e3a96a');
    r(x + 1, y + 13, w - 2, 1, wood);
  }
  function chair(x, y, k = '#ae5f47') {
    box(x, y, 13, 15, dark);
    box(x, y + 4, 13, 8, k);
    r(x + 1, y + 1, 11, 3, tan);
    r(x + 2, y + 5, 9, 1, gold);
  }
  function pc(x, y) {
    box(x, y, 21, 14, stone);
    box(x + 2, y + 1, 17, 11, '#264460');
    r(x + 8, y + 14, 5, 2, ink);
    box(x + 1, y + 16, 19, 4, '#dae4e4');
    for (let i = 0; i < 4; i++) r(x + 4 + i * 3, y + 9 - i * 2, 2, i * 2 + 2, '#70efd2');
  }
  function book(x, y) {
    box(x, y, 15, 9, teal);
    for (let i of [1, 8]) {
      r(x + i, y - 1, 6, 8, paper);
      r(x + i + 1, y + 2, 4, 1, '#b6a394');
      r(x + i + 1, y + 4, 3, 1, '#b6a394');
    }
  }
  function windowPane(x, y) {
    box(x, y, 24, 18, paper);
    box(x + 2, y + 2, 20, 14, '#a2dfed', stone);
    r(x + 11, y + 2, 2, 14, milk);
    r(x + 2, y + 8, 20, 1, paper);
    plank(x - 1, y + 16, 26, 4);
  }
  function rug(x, y, w, h, k) {
    box(x, y, w, h, k, dark);
    box(x + 3, y + 3, w - 6, h - 6, k, milk);
    for (let i = 6; i < w - 4; i += 5) for (let j of [1, h - 2]) r(x + i, y + j, 2, 1, milk);
  }
  function mug(x, y) {
    box(x + 4, y, 5, 5, paper);
    box(x, y, 7, 7, milk);
    r(x + 1, y + 1, 5, 2, dark);
  }
  function clock(x, y) {
    oval(x, y, 8, 8, ink);
    oval(x, y, 7, 7, tan);
    oval(x, y, 6, 6, paper);
    r(x, y - 4, 1, 5, dark);
    r(x, y, 4, 1, dark);
  }
  function parcel(x, y) {
    plank(x, y, 15, 13);
    r(x + 6, y + 1, 3, 11, milk);
    r(x + 2, y + 6, 11, 1, milk);
  }
  function tea(x, y) {
    for (let a of [-21, 9]) chair(x + a, y - 4, '#dc7960');
    oval(x, y + 5, 13, 8, dark);
    oval(x, y + 1, 14, 10, ink);
    oval(x, y, 13, 9, '#f3b571');
    oval(x, y - 1, 11, 7, '#ffdc94');
    mug(x + 1, y - 4);
    oval(x - 5, y, 3, 3, paper);
    oval(x - 5, y, 2, 2, tan);
  }
  const lawn = '#b8ed85',
    sand = '#fff2aa';
  r(-margin, 0, canvas.width, canvas.height, lawn);
  function path(x, y, w, h, k = sand) {
    let R = Math.min(16, F(w / 2), F(h / 2));
    for (let j = 0; j < h; j++) {
      let a = Math.max(0, R - Math.min(j, h - j - 1)),
        z = 2 * Math.round((R - Math.sqrt(R * R - a * a)) / 2);
      r(x + z, y + j, w - 2 * z, 1, k);
    }
  }
  for (let p of [
    [-margin - 16, 199, margin + 265, 47],
    [202, 199, 194, 48],
    [337, 191, 544, 58],
    [850, 194, margin + 286, 43],
    [329, -30, 29, 275],
    [730, -10, 43, 235],
    [313, 210, 59, 254],
    [810, 201, 49, 276],
    [167, 424, 707, 46],
    [35, 408, 197, 46],
    [33, 224, 45, 210],
    [813, 436, 395, 37],
    [230, 441, 46, 213],
    [826, 449, 38, 206],
  ])
    path(...p);
  for (let [x, y, u, v] of [
    [313, 247, -1, 1],
    [372, 249, 1, 1],
    [313, 424, -1, -1],
    [372, 424, 1, -1],
    [810, 249, -1, 1],
    [859, 237, 1, 1],
    [810, 424, -1, -1],
    [859, 436, 1, -1],
    [78, 246, 1, 1],
    [78, 408, 1, -1],
    [230, 470, -1, 1],
    [276, 470, 1, 1],
  ])
    for (let j = 0; j < 15; j++) {
      let w = 16 - Math.floor(Math.sqrt(256 - (15 - j) ** 2));
      r(u < 0 ? x - w : x, y + (v < 0 ? -j - 1 : j), w, 1, sand);
    }
  for (let i = 0; i < 710; i++) {
    let x = rand(1120),
      y = rand(630);
    r(x, y, 2, 2, '#76985877');
    r(x + 3, y - 2, 2, 2, '#68955677');
    if (i % 3 === 1) r(x - 2, y - 2, 2, 2, '#74ac5f88');
  }
  function pine(x, y, z = 1) {
    c.save();
    c.translate(x, y);
    c.scale(z, z);
    oval(0, 0, 9, 2, '#98d16c');
    r(-2, -8, 5, 8, '#975f41');
    r(0, -6, 2, 5, '#de9851');
    let a =
      rand(3) === 1
        ? ['#3f6054', '#528369', '#73a769', '#96c369']
        : ['#385b54', '#467461', '#639162', '#8cb860'];
    oval(0, -12, 11, 8, a[0]);
    oval(0, -14, 10, 8, a[1]);
    oval(0, -19, 8, 9, a[2]);
    oval(-1, -22, 6, 5, a[3]);
    r(-4, -24, 4, 2, '#b0d774');
    c.restore();
  }
  function forest(x, y, n, m) {
    for (let j = 0; j < m; j++)
      for (let i = 0; i < n; i++)
        pine(x + i * 18 + (j % 2) * 8 + rand(4), y + j * 13 + rand(3), 0.8 + rand(4) / 10);
  }
  for (let p of [
    [-8, 1, 16, 3],
    [369, 0, 8, 3],
    [588, 2, 7, 2],
    [785, -4, 19, 4],
    [0, 40, 2, 8],
    [1062, 45, 4, 10],
    [5, 489, 3, 12],
    [1078, 512, 2, 7],
    [905, 612, 8, 2],
    [279, 617, 28, 3],
    [51, 617, 9, 3],
    [1021, 264, 6, 3],
    [379, 22, 1, 6],
  ])
    forest(...p);
  for (let i = 0; i < 78; i++) {
    let x = rand(1110),
      y = rand(620);
    if ((y > 188 && y < 246) || (y > 415 && y < 470)) continue;
    flowers(x, y, rand(3) + 1);
  }
  function trail(x, y, h) {
    for (let j = 0; j < h; j += 7)
      for (let i = -1; i < 2; i++) {
        let a = x + i * 8 + rand(3);
        oval(a, y + j, 4, 3, '#a4ab91');
        oval(a, y + j - 1, 4, 2, '#dedac6');
      }
  }
  function wall(x, y, h) {
    box(x, y, 5, h, paper, stone);
  }
  function bed(x, y, k) {
    box(x, y, 24, 39, wood);
    box(x + 2, y + 3, 20, 33, milk);
    box(x + 5, y + 4, 14, 8, paper, stone);
    r(x + 3, y + 15, 18, 18, k);
    r(x + 3, y + 15, 18, 3, '#ffffff80');
    plank(x, y + 34, 24, 5);
  }
  function home(x, y, k, bottom = false) {
    shell(x, y, 130, 106, bottom, true);
    windowPane(x + 12, y + 3);
    windowPane(x + 92, y + 3);
    wall(x + 47, y + 1, 66);
    bed(x + 11, y + 29, k);
    pot(x + 31, y + 91);
    desk(x + 78, y + 31, 38);
    chair(x + 90, y + 51, teal);
    book(x + 88, y + 33);
    rug(x + 66, y + 72, 47, 23, k);
    plank(x + 6, y + 74, 13, 22);
    pot(x + 115, y + 91);
  }
  for (let x of [129, 259, 551, 940]) trail(x, 166, 41);
  home(64, 68, '#dc8871');
  home(194, 68, '#86afb3');
  for (let i = 0; i < 4; i++) pine(48, 78 + i * 32, 0.78);
  // Cafe
  shell(399, 47, 304, 126);
  for (let x of [402, 632]) {
    wall(x === 402 ? 469 : 628, 48, 86);
    windowPane(x + 19, 51);
    bed(x + 10, 79, '#8cb39e');
    shelf(x + 37, 55, 26);
    pot(x + 52, 146);
  }
  plank(488, 53, 122, 30);
  box(492, 56, 114, 23, '#606877');
  for (let x = 498; x < 600; x += 24) {
    mug(x, 63);
    chair(x, 87, teal);
  }
  for (let x of [513, 585]) tea(x, 133);
  clock(621, 59);
  pot(480, 160);
  // Classroom
  shell(850, 60, 180, 111);
  box(900, 64, 80, 23, '#486c62');
  for (let j = 0; j < 3; j++) r(907, 70 + j * 5, 36 - j * 6, 1, milk);
  shelf(858, 66, 32);
  pot(1013, 94);
  for (let y of [100, 135])
    for (let x of [868, 903, 953, 988]) {
      desk(x, y, 25);
      chair(x + 6, y + 17);
      if (rand(3)) book(x + 5, y + 3);
    }
  for (let j = 0; j < 4; j++) pine(815, 74 + j * 30, 0.86);
  for (let x of [487, 695]) trail(x, 247, 43);
  // Library
  shell(400, 285, 174, 119, true);
  for (let x of [407, 445, 496, 534]) shelf(x, 290, 32);
  for (let x of [409, 531]) shelf(x, 346, 33);
  desk(458, 359, 58);
  book(463, 362);
  book(493, 362);
  chair(467, 381);
  chair(492, 381);
  // Data room
  shell(610, 285, 170, 119, true, true);
  for (let x of [620, 728]) {
    windowPane(x + 8, 289);
    desk(x, 317, 42);
    pc(x + 9, 310);
    chair(x + 14, 338, teal);
    desk(x, 362, 42);
    pc(x + 9, 355);
    chair(x + 14, 383, teal);
  }
  for (let x of [674, 695]) {
    box(x, 374, 17, 23, stone);
    for (let j = 0; j < 4; j++) box(x + 2, 377 + j * 5, 13, 4, '#58657a');
  }
  for (let i = 0; i < 4; i++) pine(592, 308 + i * 30, 0.8);
  for (let i = 0; i < 3; i++) {
    let x = 315 + i * 168;
    trail(x + 65, 472, 30);
    home(x, 497, ['#deb16b', '#87b5a0', '#d5949e'][i], true);
    if (i < 2) for (let j = 0; j < 3; j++) pine(x + 148, 524 + j * 32, 0.9);
  }
  trail(143, 453, 44);
  shell(72, 493, 142, 106, true);
  shelf(80, 498, 37);
  windowPane(175, 498);
  desk(102, 548, 78);
  pc(110, 541);
  book(147, 551);
  chair(128, 571);
  for (let i = 0; i < 3; i++) parcel(187, 535 + i * 15);

  // 阿启 · one client console connected to several external tool ports.
  trail(972, 466, 28);
  shell(892, 493, 160, 106, true, false);
  const navy = '#253552', mint = '#55e7cd', amber = '#ffb753', steel = '#7687a3';
  // Insulated floor panels. Keep the original doorway and walking lane clear.
  for (let y = 518; y < 594; y += 19) {
    for (let x = 897; x < 1047; x += 15) {
      r(x, y, 15, 19, '#9baabc');
      r(x + 1, y + 1, 14, 18, '#ccd7d8');
      r(x + 1, y + 1, 14, 1, paper);
      r(x + 2, y + 3, 1, 1, steel);
    }
  }
  windowPane(1014, 497);
  clock(995, 506);
  // Wall display with a three-way network diagram.
  box(899, 496, 56, 21, steel);
  box(901, 498, 52, 17, navy);
  r(911, 505, 32, 2, mint);
  r(925, 502, 2, 9, mint);
  for (const [x, y, color] of [[906, 503, mint], [923, 500, amber], [923, 508, paper], [941, 503, '#c7aeff']])
    r(x, y, 6, 5, color);

  // Routes also carry the animated request and response in TownLandscape.
  for (const [x, color] of [[901, mint], [1016, amber]]) {
    const bend = x === 901 ? 936 : 1008;
    const end = x === 901 ? 947 : 997;
    const port = x + 13;
    for (const [w, paint] of [[6, navy], [2, color]]) {
      r(Math.min(port, bend) - w / 2, 540 - w / 2, Math.abs(bend - port) + w, w, paint);
      r(bend - w / 2, 540, w, 28, paint);
      r(Math.min(bend, end) - w / 2, 568 - w / 2, Math.abs(bend - end) + w, w, paint);
    }
    r(x + 3, 527, 27, 39, shadow);
    box(x, 522, 27, 39, steel);
    r(x + 1, 523, 25, 3, paper);
    for (let j = 0; j < 3; j++) {
      const y = 527 + 11 * j;
      box(x + 2, y, 23, 10, navy);
      r(x + 4, y + 2, 5, 5, [color, '#bd94ff', mint][j]);
      r(x + 12, y + 3, 10, 2, steel);
      r(x + 12, y + 6, 6, 1, '#a0bfce');
    }
  }
  pot(906, 586);
  pot(1035, 586);
  // Wraparound terminal with two CRTs flanking the resident sprite.
  r(946, 562, 56, 24, shadow);
  box(943, 558, 58, 24, steel);
  r(944, 559, 56, 15, '#f0e8ce');
  r(946, 576, 52, 3, navy);
  for (const [x, color] of [[943, mint], [978, amber]]) {
    box(x + 7, 557, 9, 6, steel);
    box(x, 543, 23, 17, '#e8e5cc');
    r(x + 2, 545, 19, 12, navy);
    r(x + 4, 547, 8, 2, color);
    r(x + 4, 551, 14, 1, color);
    r(x + 4, 554, 5, 1, paper);
    r(x + 4, 576, 10, 2, color);
  }
  box(962, 564, 20, 8, steel);
  for (let i = 964; i < 981; i += 3) r(i, 566, 2, 3, paper);
  mug(987, 565);

  // Stepped parabolic dish and feed on the west roof.
  box(918, 478, 7, 15, steel);
  box(911, 489, 21, 5, navy);
  for (let i = 0; i < 14; i++) {
    const h = Math.round(Math.sqrt(1 - ((i - 6.5) / 7) ** 2) * 15);
    r(904 + i * 2, 481 - i * 2, 2, h + 3, navy);
    r(904 + i * 2, 482 - i * 2, 2, h, steel);
    r(904 + i * 2, 482 - i * 2, 2, Math.ceil(h * .6), '#c1dfe6');
    r(904 + i * 2, 482 - i * 2, 2, 3, paper);
    r(907 + i, 459 + i, 3, 2, navy);
  }
  box(904, 455, 7, 7, '#ff775a');
  r(905, 456, 3, 2, milk);
  flowers(926, 488, 3);
  flowers(1008, 488, 3);
  box(1055, 522, 16, 18, '#d6cbbd', stone);
  box(1058, 514, 10, 16, stone);
  r(1062, 492, 2, 22, '#606877');
  oval(1063, 492, 7, 3, '#dae4e4');
  r(1062, 487, 2, 4, '#70efd2');

  // park and orchard
  path(94, 264, 198, 137, '#fff4b1');
  path(148, 237, 56, 58);
  path(274, 341, 63, 30);
  for (let y of [266, 400]) {
    fence(101, y, 3);
    fence(205, y, 5);
  }
  for (let j = 0; j < 3; j++) for (let i = 0; i < 2; i++) pine(245 + i * 25, 290 + j * 23, 0.8);
  fruit(165, 335);
  function bench(x, y) {
    plank(x, y, 29, 6);
    plank(x, y + 7, 29, 5);
    r(x + 3, y + 12, 3, 4, dark);
    r(x + 22, y + 12, 3, 4, dark);
  }
  for (let x of [119, 195]) bench(x, 350);
  for (let i = 0; i < 20; i++) flowers(108 + rand(30), 287 + rand(48), 1);
  for (let i = 0; i < 10; i++) flowers(212 + rand(68), 376 + rand(15), 1);
  forest(3, 280, 2, 8);
  forest(892, 275, 4, 4);
  for (let i = 0; i < 3; i++) pine(883, 351 + i * 32, 0.82);
  for (let a = 0; a < 3; a++) {
    path(911 + a * 61, 340, 50, 77, '#e7a679');
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 5; j++) {
        let x = 921 + a * 61 + i * 14,
          y = 350 + j * 14;
        r(x - 3, y, 7, 3, '#ac724f');
        oval(x, y - 1, 3, 3, '#62944e');
        oval(x, y - 3, 2, 2, ['#f2c348', '#bf4c58', '#956ab0'][a]);
      }
  }
  fence(904, 429, 13);
  for (let x of [285, 391, 779, 1042, 36]) flowers(x, 188, 5);
  for (let x of [397, 541, 628, 755]) flowers(x, 416, 4);
  // Keep the outskirts deterministic independently of the central buildings.
  seed = 1703;
  path(1170, 210, 38, 263);
  for (let i = 0; i < 840; i++) {
    const x = i % 2 ? -rand(margin) : 1120 + rand(margin);
    const y = rand(630);
    r(x, y, 2, 2, '#76985877');
    r(x + 3, y - 2, 2, 2, '#68955677');
    if (i % 3 === 0) r(x - 3, y - 2, 2, 2, '#74ac5f88');
  }

  // West bank. Draw two scanlines at a time to keep the curves on the pixel grid.
  function river(y) {
    return -165 + 2 * Math.round(19 * Math.sin((y - 45) / 82) - 10 * Math.sin((y - 8) / 31));
  }
  for (let y = 0; y < 630; y += 2) {
    const x = river(y);
    const radius = 26 + Math.round(3 * Math.sin(y / 37));
    for (const [extra, color] of [
      [5, '#9dd671'],
      [3, '#bd9b68'],
      [2, '#659692'],
      [0, '#8cd5e5'],
      [-3, '#62b2dc'],
    ])
      r(x - radius - extra, y, 2 * (radius + extra), 2, color);
    if (rand(5) === 0) r(x - 18 + rand(27), y, 5 + rand(5), 1, '#a0dcf4');
    if (rand(6) === 0) r(x - 15 + rand(25), y, 4 + rand(6), 2, '#57a8d4');
  }
  for (const y of [45, 86, 148, 294, 348, 407, 500, 600]) {
    const x = river(y) + (rand(2) ? 24 : -24);
    for (let i = -4; i <= 4; i += 2) {
      const h = 6 + rand(9);
      r(x + i, y - h, 2, h, i % 4 ? '#568b54' : '#8ab34f');
      if (i % 4) r(x + i, y - h - 3, 2, 4, wood);
    }
  }
  const bridge = river(222);
  r(bridge - 41, 202, 84, 51, shadow);
  for (let i = 0; i < 12; i++) plank(bridge - 42 + i * 7, 199, 8, 47);
  for (const y of [198, 242]) {
    plank(bridge - 43, y, 87, 6);
    for (const offset of [-42, 0, 42]) plank(bridge + offset - 3, y - 5, 8, 14);
  }

  // East orchard, with an open path through the fence.
  fence(1232, 304, 11);
  fence(1232, 462, 11);
  for (let y = 304; y < 460; y += 13) plank(1395, y, 6, 14);
  fence(1170, 160, 7);
  for (const [x, y] of [
    [1193, 109],
    [1328, 131],
    [1260, 392],
    [1460, 342],
    [1540, 376],
  ])
    fruit(x, y);
  bench(1323, 379);
  for (const [x, y] of [
    [-292, 132],
    [-78, 173],
    [-57, 315],
    [-264, 452],
    [-84, 490],
    [-315, 582],
    [1167, 64],
    [1308, 164],
    [1154, 377],
    [1240, 435],
    [1370, 335],
    [1285, 516],
    [1496, 304],
  ])
    flowers(x, y, 4);

  for (const cluster of [
    [-9, 38, 1, 8],
    [1128, 40, 1, 10],
    [-9, 280, 1, 8],
    [-12, 490, 1, 13],
    [1114, 509, 1, 12],
    [-88, 4, 5, 4],
    [-344, 15, 5, 6],
    [-390, 148, 8, 4],
    [-69, 290, 3, 5],
    [-342, 286, 6, 7],
    [-80, 544, 5, 9],
    [-354, 526, 6, 10],
    [1120, 5, 9, 3],
    [1350, 4, 7, 6],
    [1399, 120, 4, 5],
    [1121, 263, 2, 3],
    [1120, 528, 5, 9],
    [1210, 585, 5, 5],
    [1328, 540, 7, 9],
    [1430, 465, 6, 4],
  ])
    forest(...cluster);
  for (const edge of [-margin, 1480]) {
    for (let i = 0; i < 20; i++) flowers(edge + rand(388), 274 + rand(293), 2);
    forest(edge, 4, 24, 6);
    forest(edge + 130, 74, 8, 6);
    forest(edge + 114, 308, 6, 8);
    forest(edge + 266, 464, 7, 6);
    forest(edge, 561, 24, 8);
    for (let i = 0; i < 9; i++) pine(edge + 34 + i * 42, 504 + rand(60));
  }
  c.resetTransform();
  return canvas;
};
