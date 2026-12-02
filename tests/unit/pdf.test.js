import { vi } from 'vitest';

const exportPdfFile = vi.fn();
vi.mock('../../src/features/pdf/file.js', () => ({ exportPdfFile }));
const { fontFaceCss, exportPdf, isIosStandalone } = await import('../../src/features/pdf/index.js');

afterEach(() => { vi.restoreAllMocks(); exportPdfFile.mockClear(); delete navigator.standalone; });

test('fontFaceCss : chaque src:url( est une URL https absolue, résolue sur la base du document', () => {
  vi.spyOn(document, 'baseURI', 'get').mockReturnValue('https://x/app/');
  const css = fontFaceCss();
  const urls = [...css.matchAll(/src:url\('([^']*)'\)/g)].map((m) => m[1]);
  expect(urls.length).toBe((css.match(/src:url\(/g) ?? []).length);
  expect(urls.length).toBeGreaterThanOrEqual(7);
  for (const u of urls) expect(u).toMatch(/^https:\/\/x\//);
  expect(css).not.toContain('googleapis');
});

test('exportPdf : pop-up refusée (null) ou fenêtre déjà fermée → le bilan devient un fichier PDF, polices comprises', () => {
  vi.spyOn(window, 'open').mockReturnValue(null);
  exportPdf('<html><head></head><body>A</body></html>', 'Bilan A');
  vi.spyOn(window, 'open').mockReturnValue({ closed: true, document: { write: vi.fn(), close: vi.fn() } });
  exportPdf('<html><head></head><body>B</body></html>', 'Bilan B');
  expect(exportPdfFile).toHaveBeenCalledTimes(2);
  const [source, name] = exportPdfFile.mock.calls[1];
  expect(name).toBe('Bilan B');
  expect(source).toContain('<body>B</body>');
  expect(source.indexOf('@font-face')).toBeGreaterThan(-1);
  expect(source.indexOf('@font-face')).toBeLessThan(source.indexOf('</head>'));
});

test('exportPdf : appli installée sur l\'écran d\'accueil d\'un iPhone → fichier PDF, sans même essayer d\'ouvrir une fenêtre', () => {
  Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
  const open = vi.spyOn(window, 'open');
  expect(isIosStandalone()).toBe(true);
  exportPdf('<html><head></head><body>Bilan</body></html>', 'Bilan novembre');
  expect(open).not.toHaveBeenCalled();
  expect(exportPdfFile).toHaveBeenCalledWith(expect.stringContaining('<body>Bilan</body>'), 'Bilan novembre');
});

test('exportPdf : Safari ou ordinateur (navigator.standalone absent ou faux) → fenêtre imprimable, pas de fichier', () => {
  const doc = { write: vi.fn(), close: vi.fn() };
  vi.spyOn(window, 'open').mockReturnValue({ closed: false, document: doc });
  expect(isIosStandalone()).toBe(false);
  Object.defineProperty(navigator, 'standalone', { value: false, configurable: true });
  expect(isIosStandalone()).toBe(false);
  exportPdf('<html><head></head></html>', 'x');
  expect(doc.write).toHaveBeenCalledTimes(1);
  expect(exportPdfFile).not.toHaveBeenCalled();
});

test('exportPdf : le HTML est écrit avec les polices ($ intact), le document fermé, les boutons câblés', () => {
  const listeners = {};
  const el = (id) => ({ addEventListener: (_t, fn) => { listeners[id] = fn; } });
  const doc = { write: vi.fn(), close: vi.fn(), getElementById: el, title: '' };
  const win = { closed: false, document: doc, print: vi.fn(), close: vi.fn() };
  vi.spyOn(window, 'open').mockReturnValue(win);
  exportPdf('<html><head><title>t</title></head><body>Prix $& $1</body></html>', 'Bilan');
  const written = doc.write.mock.calls[0][0];
  expect(written).toContain('@font-face');
  expect(written).toContain('Prix $& $1');
  expect(written.indexOf('@font-face')).toBeLessThan(written.indexOf('</head>'));
  expect(doc.close).toHaveBeenCalled();
  expect(doc.title).toBe('Bilan');
  listeners['pdf-print']();
  listeners['pdf-close']();
  expect(win.print).toHaveBeenCalled();
  expect(win.close).toHaveBeenCalled();
});

test('exportPdf : sans </head>, le style est placé en tête', () => {
  const doc = { write: vi.fn(), close: vi.fn() };
  vi.spyOn(window, 'open').mockReturnValue({ closed: false, document: doc });
  exportPdf('<p>corps</p>', '');
  expect(doc.write.mock.calls[0][0].startsWith('<style>@font-face')).toBe(true);
});
