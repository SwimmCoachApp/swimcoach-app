/**
 * Bilan en fichier PDF, pour les appareils où la fenêtre d'impression ne s'ouvre pas (appli installée sur
 * l'écran d'accueil d'un iPhone, pop-up refusée). Une fenêtre suit la création du PDF, puis l'aperçu des pages
 * s'affiche en plein écran, avec « Partager / Imprimer » (feuille de partage : Imprimer, Fichiers, Mail…) ou
 * « Télécharger ». Le partage est lancé directement par le toucher sur le bouton : iOS refuse de l'ouvrir
 * plus de quelques secondes après un geste.
 */
import { html, raw } from '../../core/html.js';
import { toast } from '../../app/toast.js';
import { renderPdf } from './capture.js';

/** @type {{close: () => void} | null} */
let current = null;

/** @param {string} name @returns {string} nom de fichier sans caractère interdit */
export function pdfFileName(name) {
  const clean = String(name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim();
  return `${clean || 'Bilan'}.pdf`;
}

function canShareFile(file) {
  try {
    return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const box = (inner, label) => html`<div class="dialog-box pdf-panel" role="dialog" aria-modal="true" aria-label="${label}">${raw(inner)}</div>`;

const workingHtml = html`<div class="pdf-spin" aria-hidden="true"></div>
  <div class="dialog-title">Création du PDF…</div>
  <div class="dialog-text" id="pdf-progress" role="status">Quelques secondes.</div>
  <div class="dialog-actions"><button type="button" class="btn-full btn-ghost" data-pdf="cancel">Annuler</button></div>`;

const errorHtml = (detail) => html`<div class="dialog-icon" aria-hidden="true">⚠️</div>
  <div class="dialog-title">PDF impossible à créer</div>
  <div class="dialog-text">Le bilan n'a pas pu être mis en page. Réessaie, ou ferme puis rouvre l'application.</div>
  <div class="dialog-detail">Détail : ${detail}</div>
  <div class="dialog-actions"><button type="button" class="btn-full btn-accent" data-pdf="close">Fermer</button></div>`;

/** Aperçu plein écran : les pages telles qu'elles seront imprimées, puis l'action en bas (pouce). */
function previewHtml({ name, urls, share }) {
  const many = urls.length > 1;
  const pages = urls.map((url, i) => html`<figure class="pdf-page">
    <img src="${url}" alt="Page ${i + 1} sur ${urls.length}" decoding="async" />
    ${raw(many ? html`<figcaption class="pdf-page-num">Page ${i + 1} sur ${urls.length}</figcaption>` : '')}
  </figure>`);
  return html`<div class="pdf-preview-box" role="dialog" aria-modal="true" aria-label="Aperçu du PDF">
    <div class="pdf-preview-bar">
      <button type="button" class="pdf-preview-btn" data-pdf="close">Fermer</button>
      <div class="pdf-preview-title">${name}</div>
      <button type="button" class="pdf-preview-btn" data-pdf="zoom" aria-pressed="false">Agrandir</button>
    </div>
    <div class="pdf-preview-scroll"><div class="pdf-pages">${raw(pages.join(''))}</div></div>
    <div class="pdf-preview-foot">
      <button type="button" class="btn-full btn-accent" data-pdf="${share ? 'share' : 'download'}">${share ? 'Partager / Imprimer' : 'Télécharger'}</button>
    </div>
  </div>`;
}

/**
 * Crée le PDF du bilan et propose de le partager ou de le télécharger.
 * @param {string} source document HTML complet du bilan (polices incluses)
 * @param {string} name titre du bilan ; sert de nom de fichier
 * @returns {Promise<void>} termine quand le PDF est prêt (ou la création annulée / en échec)
 */
export async function exportPdfFile(source, name) {
  if (current) return; // un seul PDF à la fois : le second toucher ne relance rien
  const controller = new AbortController();
  const overlay = document.createElement('div');
  overlay.className = 'pdf-overlay modal-overlay dialog open';
  let urls = [];
  const close = () => {
    controller.abort();
    overlay.remove();
    for (const url of urls) URL.revokeObjectURL(url);
    current = null;
  };
  current = { close };
  let file = null;
  overlay.innerHTML = box(workingHtml, 'Création du PDF');
  overlay.addEventListener('click', (ev) => {
    const action = ev.target instanceof Element ? ev.target.closest('[data-pdf]')?.dataset.pdf : null;
    if (action === 'cancel' || action === 'close') close();
    else if (action === 'zoom') {
      const zoomed = overlay.querySelector('.pdf-pages')?.classList.toggle('zoom');
      const btn = overlay.querySelector('[data-pdf="zoom"]');
      btn.textContent = zoomed ? 'Réduire' : 'Agrandir';
      btn.setAttribute('aria-pressed', String(zoomed));
      if (!zoomed) overlay.querySelector('.pdf-preview-scroll').scrollLeft = 0;
    } else if (action === 'download' && file) download(file);
    else if (action === 'share' && file) {
      // Appel direct, sans attendre : c'est ce toucher qui autorise iOS à ouvrir la feuille de partage.
      navigator.share({ files: [file], title: name }).catch((err) => {
        if (err?.name !== 'AbortError') toast('Partage impossible : réessaie');
      });
    }
  });
  document.body.append(overlay);
  overlay.querySelector('[data-pdf]')?.focus();
  try {
    const { pdf, pages } = await renderPdf(source, name, {
      signal: controller.signal,
      onProgress: (done, total) => {
        const el = overlay.querySelector('#pdf-progress');
        if (el && total > 1) el.textContent = `Page ${done} sur ${total}`;
      },
    });
    if (controller.signal.aborted) return;
    file = new File([pdf], pdfFileName(name), { type: 'application/pdf' });
    urls = pages.map((data) => URL.createObjectURL(new Blob([data], { type: 'image/jpeg' })));
    overlay.className = 'pdf-overlay pdf-preview';
    overlay.innerHTML = previewHtml({ name, urls, share: canShareFile(file) });
    overlay.querySelector('[data-pdf="share"], [data-pdf="download"]')?.focus();
  } catch (err) {
    if (controller.signal.aborted) return;
    console.error('Export PDF', err);
    overlay.innerHTML = box(errorHtml(String(err?.message ?? err).slice(0, 200)), 'PDF impossible à créer');
    overlay.querySelector('[data-pdf]')?.focus();
  }
}
