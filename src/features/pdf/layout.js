/**
 * Répartition de blocs de document sur des pages. Les hauteurs sont en pixels CSS ; la page est un rectangle
 * dont on réserve le haut et le bas. Un bloc plus haut que la place restante passe à la page suivante s'il tient
 * sur une page neuve ; sinon il est coupé, de préférence à un point de coupe permis (bas d'une ligne de tableau).
 */
const MIN_SLICE = 40; // une tranche plus petite que ça n'est jamais laissée en bas de page
const MIN_START = 120; // un bloc trop haut pour une page ne démarre pas dans moins de place que ça

/**
 * @param {{h: number, gap: number, cuts?: number[]}[]} blocks hauteur, espace avant le bloc, points de coupe permis (distance depuis le haut du bloc)
 * @param {{pageH: number, top: number, bottom: number, firstTop?: number}} metrics firstTop : haut de la première page (bandeau pleine largeur), `top` par défaut
 * @returns {{block: number, srcY: number, h: number, y: number}[][]} par page : bloc, début de la tranche dans le bloc, sa hauteur, sa position sur la page
 */
export function planPages(blocks, { pageH, top, bottom, firstTop = top }) {
  const limit = pageH - bottom;
  const pages = [];
  let page = [];
  let y = firstTop;
  const nextPage = () => {
    if (page.length) pages.push(page);
    page = [];
    y = top;
  };
  blocks.forEach((b, block) => {
    let srcY = 0;
    while (srcY < b.h) {
      const gap = page.length ? b.gap : 0;
      const remaining = b.h - srcY;
      const avail = limit - (y + gap);
      if (remaining <= avail) {
        page.push({ block, srcY, h: remaining, y: y + gap });
        y += gap + remaining;
        break;
      }
      if (page.length && srcY === 0 && b.h <= limit - top) { // tient sur une page neuve
        nextPage();
        continue;
      }
      if (page.length && (avail < MIN_SLICE || (srcY === 0 && avail < MIN_START))) {
        nextPage();
        continue;
      }
      const fitting = (b.cuts ?? []).filter((c) => c >= srcY + MIN_SLICE && c <= srcY + avail);
      const end = fitting.length ? Math.max(...fitting) : srcY + avail;
      page.push({ block, srcY, h: end - srcY, y: y + gap });
      srcY = end;
      nextPage();
    }
  });
  if (page.length) pages.push(page);
  return pages;
}
