import { vi } from 'vitest';

const toast = vi.fn();
vi.mock('../../src/app/toast.js', () => ({ toast }));
const renderPdf = vi.fn();
vi.mock('../../src/features/pdf/capture.js', () => ({ renderPdf }));
const { exportPdfFile, pdfFileName } = await import('../../src/features/pdf/file.js');

const overlay = () => document.querySelector('.pdf-overlay');
const button = (action) => document.querySelector(`[data-pdf="${action}"]`);
const tick = () => new Promise((r) => setTimeout(r, 0));
const PDF = new Uint8Array([37, 80, 68, 70]); // %PDF
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const ONE = { pdf: PDF, pages: [JPEG] };
const TWO = { pdf: PDF, pages: [JPEG, JPEG] };
let blobs;

beforeEach(() => {
  blobs = 0;
  URL.createObjectURL = vi.fn(() => `blob:page-${(blobs += 1)}`);
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  button('close')?.click();
  button('cancel')?.click();
  document.body.innerHTML = '';
  renderPdf.mockReset();
  toast.mockClear();
  delete navigator.share;
  delete navigator.canShare;
  delete URL.createObjectURL;
  delete URL.revokeObjectURL;
});

describe('pdfFileName', () => {
  test('garde les accents et les espaces, retire ce qu\'un système de fichiers refuse', () => {
    expect(pdfFileName('Bilan Novembre 2026')).toBe('Bilan Novembre 2026.pdf');
    expect(pdfFileName('Perfs  Léo/Martin: 50m?')).toBe('Perfs Léo-Martin- 50m-.pdf');
    expect(pdfFileName('')).toBe('Bilan.pdf');
    expect(pdfFileName(undefined)).toBe('Bilan.pdf');
  });
});

describe('exportPdfFile', () => {
  test('une fenêtre « Création du PDF » s\'ouvre tout de suite ; le PDF terminé laisse place à l\'aperçu des pages', async () => {
    let done;
    renderPdf.mockReturnValue(new Promise((resolve) => { done = resolve; }));
    navigator.share = vi.fn();
    navigator.canShare = vi.fn(() => true);
    void exportPdfFile('<html></html>', 'Bilan Novembre 2026');
    expect(overlay().querySelector('.dialog-title').textContent).toBe('Création du PDF…');
    expect(button('cancel')).not.toBeNull();
    expect(renderPdf).toHaveBeenCalledWith('<html></html>', 'Bilan Novembre 2026', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    done(TWO);
    await tick();
    const preview = overlay().querySelector('[role="dialog"]');
    expect(preview.getAttribute('aria-label')).toBe('Aperçu du PDF');
    expect(overlay().querySelector('.pdf-preview-title').textContent).toBe('Bilan Novembre 2026');
    expect(overlay().querySelector('.dialog-title')).toBeNull();
  });

  test('l\'aperçu montre chaque page en grand, dans l\'ordre, avec son numéro quand il y en a plusieurs', async () => {
    renderPdf.mockResolvedValue(TWO);
    navigator.share = vi.fn();
    navigator.canShare = vi.fn(() => true);
    await exportPdfFile('<html></html>', 'B');
    const imgs = [...overlay().querySelectorAll('.pdf-page img')];
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual(['blob:page-1', 'blob:page-2']);
    expect(imgs.map((i) => i.alt)).toEqual(['Page 1 sur 2', 'Page 2 sur 2']);
    expect([...overlay().querySelectorAll('.pdf-page-num')].map((e) => e.textContent)).toEqual(['Page 1 sur 2', 'Page 2 sur 2']);
    expect(URL.createObjectURL.mock.calls.map(([blob]) => blob.type)).toEqual(['image/jpeg', 'image/jpeg']);
  });

  test('une seule page : pas de numéro à afficher', async () => {
    renderPdf.mockResolvedValue(ONE);
    navigator.share = vi.fn();
    navigator.canShare = vi.fn(() => true);
    await exportPdfFile('<html></html>', 'B');
    expect(overlay().querySelectorAll('.pdf-page img')).toHaveLength(1);
    expect(overlay().querySelector('.pdf-page-num')).toBeNull();
  });

  test('« Agrandir » zoome les pages pour lire les petits caractères, « Réduire » revient à la largeur de l\'écran', async () => {
    renderPdf.mockResolvedValue(ONE);
    await exportPdfFile('<html></html>', 'B');
    const pages = overlay().querySelector('.pdf-pages');
    expect(pages.classList.contains('zoom')).toBe(false);
    expect(button('zoom').textContent).toBe('Agrandir');
    expect(button('zoom').getAttribute('aria-pressed')).toBe('false');
    button('zoom').click();
    expect(pages.classList.contains('zoom')).toBe(true);
    expect(button('zoom').textContent).toBe('Réduire');
    expect(button('zoom').getAttribute('aria-pressed')).toBe('true');
    button('zoom').click();
    expect(pages.classList.contains('zoom')).toBe(false);
    expect(button('zoom').textContent).toBe('Agrandir');
  });

  test('bouton « Partager / Imprimer » : navigator.share est appelé sur-le-champ avec le fichier PDF, l\'aperçu reste ouvert', async () => {
    renderPdf.mockResolvedValue(TWO);
    navigator.share = vi.fn(() => Promise.resolve());
    navigator.canShare = vi.fn(() => true);
    await exportPdfFile('<html></html>', 'Bilan Novembre 2026');
    expect(button('share').textContent).toBe('Partager / Imprimer');
    expect(button('download')).toBeNull();
    button('share').click();
    expect(navigator.share).toHaveBeenCalledTimes(1); // synchrone : le geste de l'utilisateur est encore valide
    const arg = navigator.share.mock.calls[0][0];
    expect(arg.files).toHaveLength(1);
    expect(arg.files[0].name).toBe('Bilan Novembre 2026.pdf');
    expect(arg.files[0].type).toBe('application/pdf');
    expect(arg.files[0].size).toBe(4);
    await tick();
    expect(overlay()).not.toBeNull(); // on peut imprimer puis revenir regarder, ou partager ailleurs
    expect(toast).not.toHaveBeenCalled();
  });

  test('partage annulé par l\'utilisateur : aucun message ; autre échec : message', async () => {
    renderPdf.mockResolvedValue(ONE);
    navigator.canShare = vi.fn(() => true);
    navigator.share = vi.fn(() => Promise.reject(new DOMException('annulé', 'AbortError')));
    await exportPdfFile('<html></html>', 'B');
    button('share').click();
    await tick();
    expect(overlay()).not.toBeNull();
    expect(toast).not.toHaveBeenCalled();
    navigator.share = vi.fn(() => Promise.reject(new DOMException('refusé', 'NotAllowedError')));
    button('share').click();
    await tick();
    expect(overlay()).not.toBeNull();
    expect(toast).toHaveBeenCalledWith('Partage impossible : réessaie');
  });

  test('sans feuille de partage : bouton Télécharger, le fichier est offert en téléchargement', async () => {
    renderPdf.mockResolvedValue(ONE);
    URL.createObjectURL = vi.fn((blob) => (blob.type === 'application/pdf' ? 'blob:pdf' : 'blob:page'));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { click.mock.contexts.push(this); });
    await exportPdfFile('<html></html>', 'Bilan Novembre 2026');
    expect(button('share')).toBeNull();
    expect(button('download').textContent).toBe('Télécharger');
    button('download').click();
    expect(click).toHaveBeenCalledTimes(1);
    const a = click.mock.contexts.at(-1);
    expect(a.download).toBe('Bilan Novembre 2026.pdf');
    expect(a.href).toBe('blob:pdf');
    expect(overlay()).not.toBeNull();
    click.mockRestore();
  });

  test('canShare qui refuse les fichiers → Télécharger, jamais un Partager voué à l\'échec', async () => {
    renderPdf.mockResolvedValue(ONE);
    navigator.share = vi.fn();
    navigator.canShare = vi.fn(() => false);
    await exportPdfFile('<html></html>', 'B');
    expect(button('share')).toBeNull();
    expect(button('download')).not.toBeNull();
  });

  test('Fermer l\'aperçu : la fenêtre disparaît et les images des pages sont libérées', async () => {
    renderPdf.mockResolvedValue(TWO);
    await exportPdfFile('<html></html>', 'B');
    button('close').click();
    expect(overlay()).toBeNull();
    expect(URL.revokeObjectURL.mock.calls.map(([u]) => u)).toEqual(['blob:page-1', 'blob:page-2']);
    renderPdf.mockResolvedValue(ONE);
    await exportPdfFile('<html></html>', 'B'); // on peut recommencer
    expect(overlay()).not.toBeNull();
  });

  test('Annuler pendant la création : la fenêtre se ferme, le signal est coupé, le PDF terminé après coup n\'ouvre rien', async () => {
    let done;
    renderPdf.mockImplementation(() => new Promise((resolve) => { done = resolve; }));
    void exportPdfFile('<html></html>', 'B');
    const { signal } = renderPdf.mock.calls[0][2];
    button('cancel').click();
    expect(overlay()).toBeNull();
    expect(signal.aborted).toBe(true);
    done(TWO);
    await tick();
    expect(overlay()).toBeNull();
    expect(URL.createObjectURL).not.toHaveBeenCalled(); // rien à libérer : aucune image n'a été créée
  });

  test('échec de la création : message clair et bouton Fermer, jamais une fenêtre bloquée sur « Création »', async () => {
    renderPdf.mockRejectedValue(new Error('canvas trop grand'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await exportPdfFile('<html></html>', 'B');
    expect(overlay().querySelector('.dialog-title').textContent).toBe('PDF impossible à créer');
    expect(overlay().querySelector('.dialog-detail').textContent).toBe('Détail : canvas trop grand'); // de quoi diagnostiquer sur un téléphone
    expect(button('cancel')).toBeNull();
    button('close').click();
    expect(overlay()).toBeNull();
    error.mockRestore();
  });

  test('un second toucher pendant la création ne lance pas un second PDF ; après fermeture on peut recommencer', async () => {
    let done;
    renderPdf.mockImplementation(() => new Promise((resolve) => { done = resolve; }));
    void exportPdfFile('<html></html>', 'B');
    void exportPdfFile('<html></html>', 'B');
    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('.pdf-overlay')).toHaveLength(1);
    button('cancel').click();
    done(ONE);
    renderPdf.mockResolvedValue(ONE);
    await exportPdfFile('<html></html>', 'B');
    expect(renderPdf).toHaveBeenCalledTimes(2);
  });

  test('la progression par page s\'affiche quand il y en a plusieurs', async () => {
    let progress;
    let done;
    renderPdf.mockImplementation((_s, _n, opts) => { progress = opts.onProgress; return new Promise((resolve) => { done = resolve; }); });
    void exportPdfFile('<html></html>', 'B');
    progress(1, 1);
    expect(document.getElementById('pdf-progress').textContent).toBe('Quelques secondes.');
    progress(1, 3);
    expect(document.getElementById('pdf-progress').textContent).toBe('Page 1 sur 3');
    done(ONE);
  });
});
