import { makePdf } from '../../src/features/pdf/writer.js';
import { planPages } from '../../src/features/pdf/layout.js';

const jpeg = (n) => new Uint8Array([0xff, 0xd8, ...new Array(n).fill(7), 0xff, 0xd9]);

describe('makePdf : un PDF valide à partir d’images JPEG, une par page A4', () => {
  const bytes = makePdf([{ data: jpeg(10), width: 1588, height: 2246 }, { data: jpeg(25), width: 1588, height: 2246 }], 'Bilan Décembre 2026');
  const text = new TextDecoder('latin1').decode(bytes); // 1 octet = 1 caractère : les positions restent exactes

  test('en-tête, fin de fichier et nombre de pages', () => {
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text.match(/\/Type \/Page\b(?!s)/g)).toHaveLength(2);
    expect(text).toContain('/Count 2');
    expect(text).toContain('/MediaBox [0 0 595.28 841.89]');
  });

  test('table des références : chaque position pointe sur le bon objet', () => {
    const at = Number(/startxref\n(\d+)\n%%EOF/.exec(text)[1]);
    expect(text.slice(at, at + 4)).toBe('xref');
    const size = Number(/\/Size (\d+)/.exec(text)[1]);
    const entries = [...text.slice(at).matchAll(/^(\d{10}) (\d{5}) (n|f) $/gm)];
    expect(entries).toHaveLength(size);
    for (let i = 1; i < size; i += 1) expect(text.slice(Number(entries[i][1])).startsWith(`${i} 0 obj`)).toBe(true);
  });

  test('les JPEG sont copiés tels quels, la longueur du flux est exacte, le titre est en UTF-16', () => {
    expect(text.match(/\/Filter \/DCTDecode/g)).toHaveLength(2);
    for (const [, len] of text.matchAll(/\/Length (\d+)>>\nstream\n/g)) expect(Number(len)).toBeGreaterThan(0);
    const img = /\/Length (\d+)>>\nstream\n/g;
    const sizes = [...text.matchAll(img)].map((m) => Number(m[1]));
    expect(sizes).toContain(14); // 10 octets + marqueurs FFD8 / FFD9
    expect(sizes).toContain(29);
    expect(text).toContain('/Title <FEFF'); // « é » encodé, jamais d’octet hors ASCII brut
  });

  test('aucune page : refusé', () => {
    expect(() => makePdf([], 'x')).toThrow();
  });
});

describe('planPages : répartition de blocs sur des pages', () => {
  const metrics = { pageH: 1000, top: 24, bottom: 24 };

  test('les blocs se suivent avec leur espace ; celui qui ne tient plus passe à la page suivante, sans espace en haut', () => {
    const pages = planPages([{ h: 300, gap: 0 }, { h: 300, gap: 16 }, { h: 300, gap: 16 }, { h: 300, gap: 16 }], metrics);
    expect(pages).toHaveLength(2);
    expect(pages[0].map((p) => [p.block, p.y])).toEqual([[0, 24], [1, 340], [2, 656]]);
    expect(pages[1]).toEqual([{ block: 3, srcY: 0, h: 300, y: 24 }]);
  });

  test('un bloc plus haut qu’une page est coupé aux points de coupe permis, sans trou ni recouvrement', () => {
    const cuts = [300, 600, 900, 1200, 1500, 1800];
    const pages = planPages([{ h: 2000, gap: 0, cuts }], metrics);
    const slices = pages.flat();
    expect(slices[0]).toMatchObject({ srcY: 0, h: 900, y: 24 });
    let next = 0;
    for (const s of slices) { expect(s.srcY).toBe(next); expect(s.h).toBeLessThanOrEqual(952); next += s.h; }
    expect(next).toBe(2000);
    expect(slices.slice(0, -1).every((s) => cuts.includes(s.srcY + s.h))).toBe(true);
  });

  test('sans point de coupe : coupé à la hauteur disponible', () => {
    const slices = planPages([{ h: 1500, gap: 0 }], metrics).flat();
    expect(slices.map((s) => s.h)).toEqual([952, 548]);
  });

  test('un bloc qui ne tient pas dans la place restante mais tient sur une page neuve n’est pas coupé', () => {
    const pages = planPages([{ h: 600, gap: 0 }, { h: 700, gap: 16, cuts: [350] }], metrics);
    expect(pages).toHaveLength(2);
    expect(pages[1]).toEqual([{ block: 1, srcY: 0, h: 700, y: 24 }]);
  });

  test('firstTop : la première page peut commencer plus haut (bandeau pleine largeur), les suivantes gardent la marge', () => {
    const pages = planPages([{ h: 900, gap: 0 }, { h: 300, gap: 0 }], { ...metrics, firstTop: 0 });
    expect(pages[0]).toEqual([{ block: 0, srcY: 0, h: 900, y: 0 }]);
    expect(pages[1]).toEqual([{ block: 1, srcY: 0, h: 300, y: 24 }]);
  });

  test('aucun bloc : aucune page', () => {
    expect(planPages([], metrics)).toEqual([]);
  });
});

describe('paper : le document du PDF n\'exécute aucun script et prend l\'aspect papier', () => {
  test('règle de sécurité et styles placés en tête de <head>, avant le style du bilan', async () => {
    const { paper } = await import('../../src/features/pdf/capture.js');
    const out = paper('<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><style>.a{}</style></head><body>x</body></html>');
    expect(out.indexOf('<head>')).toBeGreaterThan(-1);
    expect(out).toContain(`script-src 'none'`);
    expect(out.indexOf('Content-Security-Policy')).toBeLessThan(out.indexOf('<meta charset'));
    expect(out.indexOf('background:#fff!important')).toBeLessThan(out.indexOf('.a{}'));
    expect(out).toContain('.toolbar,.pdf-toolbar{display:none!important;}');
  });

  test('un <head> avec attributs est reconnu ; sans <head>, le tout est placé devant le document', async () => {
    const { paper } = await import('../../src/features/pdf/capture.js');
    expect(paper('<html><HEAD data-x="1"></HEAD><body></body></html>')).toMatch(/<HEAD data-x="1"><meta http-equiv="Content-Security-Policy"/);
    expect(paper('<p>corps</p>').startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(paper('<head></head>$&')).toContain('$&'); // aucun remplacement spécial dans le texte du bilan
  });
});
