"use strict";
// Miniature prints. Generated once for each seat, reused at any display density.
const portrait = (() => {
  const inks = [
    ["#afcaf8", "#344f89"],
    ["#f1bc9e", "#803f2b"],
    ["#b6cec0", "#2e534b"],
    ["#c3bbef", "#4e437f"],
    ["#f6d996", "#8c5423"],
    ["#e9b6be", "#823553"],
    ["#b0dbe2", "#245368"],
    ["#ccc6ba", "#4d463b"],
  ];
  const prints = new Map();
  const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join("");
  function print(id) {
    const [paper, ink] = inks[id % inks.length],
      kind = id % 6;
    let strokes = "";
    if (kind === 0) {
      strokes = lines(14, (i) => '<path d="M-12 ' + (i * 5 - 4) + ' q20 -26 42 -5 t46 -8"/>');
    } else if (kind === 1) {
      strokes = lines(
        10,
        (i) =>
          '<ellipse cx="' +
          (12 + 3 * i) +
          '" cy="32" rx="' +
          (9 + i * 1.7) +
          '" ry="' +
          (32 - 1.5 * i) +
          '"/>',
      );
    } else if (kind === 2) {
      strokes = lines(12, (i) => '<path d="M' + (i * 6 - 6) + ' -12v21c0 18 -22 18 -22 36v30"/>');
    } else if (kind === 3) {
      strokes = lines(
        10,
        (i) =>
          '<rect x="' +
          (2 + i * 2.25) +
          '" y="' +
          (2 + i * 2.25) +
          '" width="' +
          (60 - i * 4.5) +
          '" height="' +
          (60 - i * 4.5) +
          '" rx="' +
          (14 - i) +
          '" transform="rotate(' +
          i * 8 +
          ' 32 32)"/>',
      );
    } else if (kind === 4) {
      strokes = lines(
        14,
        (i) =>
          '<path d="M-8 ' +
          (i * 5 - 2) +
          " C18 " +
          (i * 8 - 10) +
          " 30 " +
          (i * 3 - 2) +
          " 74 " +
          (i * 5 - 12) +
          '"/>',
      );
    } else {
      strokes = lines(12, (i) => '<circle cx="24" cy="30" r="' + (i * 4 + 3) + '"/>');
    }
    return (
      '<svg aria-hidden="true" class="portrait" viewBox="0 0 64 64" style="background:' +
      paper +
      '"><g transform="rotate(' +
      ([-32, -32, 34, 10, -33, 25][kind] + ((Math.floor(id / 6) * 33) % 90)) +
      ' 32 32)" stroke="' +
      ink +
      '" stroke-width="' +
      (kind === 3 || kind === 1 ? "2.1" : "2.65") +
      '" fill="none">' +
      strokes +
      "</g></svg>"
    );
  }
  return function (id) {
    if (!prints.has(id)) prints.set(id, print(id));
    return prints.get(id);
  };
})();
