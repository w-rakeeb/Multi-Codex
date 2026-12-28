"use strict";

// Give a workspace the same monogram in the overview, order editor and
// reset schedule. Login numbers distinguish otherwise identical names.
const portrait = (() => {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const initial = (word) => segmenter.segment(word)[Symbol.iterator]().next().value?.segment || "";
  function initials(name) {
    const words = name.trim().match(/[\p{L}\p{M}\p{N}]+/gu) || [];
    if (!words.length) return initial(name.trim()) || "?";
    const number = name.match(/\(\s*login\s+(\d+)\s*\)\s*$/i)?.[1];
    const second = number || (words.length > 1 ? initial(words.at(-1)) : "");
    return Array.from(segmenter.segment((initial(words[0]) + second).toLocaleUpperCase()), (x) => x.segment)
      .slice(0, 2)
      .join("");
  }
  return (id) =>
    `<span aria-hidden="true" class="portrait tone-${id % 6}"><b>${esc(initials(label(id)))}</b></span>`;
})();
