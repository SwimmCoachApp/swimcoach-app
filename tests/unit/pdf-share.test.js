import { vi } from 'vitest';

const toast = vi.fn();
vi.mock('../../src/app/toast.js', () => ({ toast }));
const renderPdf = vi.fn();
vi.mock('../../src/features/pdf/capture.js', () => ({ renderPdf }));
const { exportPdfFile, pdfFileName } = await import('../../src/features/pdf/file.js');

const panel = () => document.querySelector('.modal-overlay.dialog');
const button = (action) => document.querySelector(`[data-pdf="${action}"]`);
const tick = () => new Promise((r) => setTimeout(r, 0));
const BYTES = new Uint8Array([37, 80, 68, 70]); // %PDF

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
  test('une fenêtre « Création du PDF » s\'ouvre tout de suite, puis laisse place à « PDF prêt » avec Partager', async () => {
    let done;
    renderPdf.mockReturnValue(new Promise((resolve) => { done = resolve; }));
    navigator.share = vi.fn();
    navigator.canShare = vi.fn(() => true);
    void exportPdfFile('<html></html>', 'Bilan Novembre 2026');
    expect(panel().querySelector('.dialog-title').textContent).toBe('Création du PDF…');
    expect(button('cancel')).not.toBeNull();
    expect(renderPdf).toHaveBeenCalledWith('<html></html>', 'Bilan Novembre 2026', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    done(BYTES);
    await tick();
    expect(panel().querySelector('.dialog-title').textContent).toBe('PDF prêt');
    expect(button('share').textContent).toBe('Partager');
    expect(button('download')).toBeNull();
  });

  test('le toucher sur Partager appelle navigator.share sur-le-champ, avec le fichier PDF nommé d\'après le bilan', async () => {
    renderPdf.mockResolvedValue(BYTES);
    navigator.share = vi.fn(() => Promise.resolve());
    navigator.canShare = vi.fn(() => true);
    await exportPdfFile('<html></html>', 'Bilan Novembre 2026');
    button('share').click();
    expect(navigator.share).toHaveBeenCalledTimes(1); // synchrone : le geste de l'utilisateur est encore valide
    const arg = navigator.share.mock.calls[0][0];
    expect(arg.files).toHaveLength(1);
    expect(arg.files[0].name).toBe('Bilan Novembre 2026.pdf');
    expect(arg.files[0].type).toBe('application/pdf');
    expect(arg.files[0].size).toBe(4);
    await tick();
    expect(panel()).toBeNull(); // partage terminé : la fenêtre se ferme
  });

  test('partage annulé par l\'utilisateur : la fenêtre reste, aucun message ; autre échec : message', async () => {
    renderPdf.mockResolvedValue(BYTES);
    navigator.canShare = vi.fn(() => true);
    navigator.share = vi.fn(() => Promise.reject(new DOMException('annulé', 'AbortError')));
    await exportPdfFile('<html></html>', 'B');
    button('share').click();
    await tick();
    expect(panel()).not.toBeNull();
    expect(toast).not.toHaveBeenCalled();
    navigator.share = vi.fn(() => Promise.reject(new DOMException('refusé', 'NotAllowedError')));
    button('share').click();
    await tick();
    expect(panel()).not.toBeNull();
    expect(toast).toHaveBeenCalledWith('Partage impossible : réessaie');
  });

  test('sans feuille de partage : bouton Télécharger, le fichier est offert en téléchargement', async () => {
    renderPdf.mockResolvedValue(BYTES);
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { click.mock.contexts.push(this); });
    await exportPdfFile('<html></html>', 'Bilan Novembre 2026');
    expect(button('share')).toBeNull();
    expect(button('download').textContent).toBe('Télécharger');
    button('download').click();
    expect(click).toHaveBeenCalledTimes(1);
    const a = click.mock.contexts.at(-1);
    expect(a.download).toBe('Bilan Novembre 2026.pdf');
    expect(a.href).toBe('blob:x');
    expect(panel()).not.toBeNull();
    click.mockRestore();
  });

  test('canShare qui refuse les fichiers → Télécharger, jamais un Partager voué à l\'échec', async () => {
    renderPdf.mockResolvedValue(BYTES);
    navigator.share = vi.fn();
    navigator.canShare = vi.fn(() => false);
    await exportPdfFile('<html></html>', 'B');
    expect(button('share')).toBeNull();
    expect(button('download')).not.toBeNull();
  });

  test('Annuler pendant la création : la fenêtre se ferme, le signal est coupé, le PDF terminé après coup n\'ouvre rien', async () => {
    let done;
    renderPdf.mockImplementation(() => new Promise((resolve) => { done = resolve; }));
    void exportPdfFile('<html></html>', 'B');
    const { signal } = renderPdf.mock.calls[0][2];
    button('cancel').click();
    expect(panel()).toBeNull();
    expect(signal.aborted).toBe(true);
    done(BYTES);
    await tick();
    expect(panel()).toBeNull();
  });

  test('échec de la création : message clair et bouton Fermer, jamais une fenêtre bloquée sur « Création »', async () => {
    renderPdf.mockRejectedValue(new Error('canvas trop grand'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await exportPdfFile('<html></html>', 'B');
    expect(panel().querySelector('.dialog-title').textContent).toBe('PDF impossible à créer');
    expect(panel().querySelector('.dialog-detail').textContent).toBe('Détail : canvas trop grand'); // de quoi diagnostiquer sur un téléphone
    expect(button('cancel')).toBeNull();
    button('close').click();
    expect(panel()).toBeNull();
    error.mockRestore();
  });

  test('un second toucher pendant la création ne lance pas un second PDF ; après fermeture on peut recommencer', async () => {
    let done;
    renderPdf.mockImplementation(() => new Promise((resolve) => { done = resolve; }));
    void exportPdfFile('<html></html>', 'B');
    void exportPdfFile('<html></html>', 'B');
    expect(renderPdf).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('.modal-overlay.dialog')).toHaveLength(1);
    button('cancel').click();
    done(BYTES);
    renderPdf.mockResolvedValue(BYTES);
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
    done(BYTES);
  });
});
