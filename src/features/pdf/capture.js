/**
 * Fabrique un fichier PDF à partir du document HTML d'un bilan : le document est affiché hors écran à la largeur
 * d'une page A4 (794 px), découpé en blocs que l'on répartit sur des pages (layout.js), photographié page par page
 * (html2canvas, chargé à la demande) et assemblé en PDF (writer.js). Sert quand le navigateur ne sait pas ouvrir
 * la fenêtre d'impression, comme l'appli installée sur l'écran d'accueil d'un iPhone.
 */
import { planPages } from './layout.js';
import { makePdf } from './writer.js';

export const PAGE_W = 794; // largeur d'une page A4 en pixels CSS ; la hauteur en découle (rapport 297/210)
export const PAGE_H = Math.round((PAGE_W * 297) / 210);
const SCALE = 2; // 2 pixels d'image par pixel CSS : environ 190 points par pouce, net à l'impression
const JPEG_QUALITY = 0.92;
const MIN_MARGIN = 24; // marge haute des pages suivantes quand le document commence au ras du bord (fiche à bandeau)
const HEADINGS = 'h2, .section-hint'; // restent collés au bloc qui les suit
const CUT_ROWS = 'tr, .row'; // une page peut se terminer après une ligne de tableau ou de liste

// Aspect « papier » : l'écran gris et les ombres de la fenêtre d'aperçu n'ont rien à faire dans le fichier.
const PAPER_CSS = `html,body{background:#fff!important;}
.toolbar,.pdf-toolbar{display:none!important;}
.sheet{box-shadow:none!important;margin:0!important;max-width:none!important;}`;

// Le document n'a aucun script : cette règle garantit qu'un texte mal échappé n'en exécuterait pas non plus.
const NO_SCRIPT = `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'">`;

/**
 * @param {string} source document HTML complet
 * @returns {string} le même, avec l'aspect papier et l'interdiction d'exécuter des scripts (placés en tête de <head>)
 */
export function paper(source) {
  const head = `${NO_SCRIPT}<style>${PAPER_CSS}</style>`;
  return /<head[^>]*>/i.test(source) ? source.replace(/<head[^>]*>/i, (open) => open + head) : head + source;
}

const LOAD_TIMEOUT = 15000;

/** @returns {boolean} le cadre contient le document du bilan (et non l'iframe vide qu'un navigateur charge d'abord) */
const hasDocument = (frame) => !!frame.contentDocument?.querySelector('meta[http-equiv="Content-Security-Policy"]');

/** @returns {Promise<HTMLIFrameElement>} cadre hors écran, avec le document du bilan chargé */
function openFrame(source) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${PAGE_W}px;height:${PAGE_H}px;border:0;opacity:0;pointer-events:none;`;
  // Le contenu est posé avant l'insertion. Une iframe insérée vide déclenche tout de suite un « load » à vide
  // (Safari charge le contenu un peu plus tard) : on n'accepte donc que le « load » où le document est là.
  frame.srcdoc = paper(source);
  return new Promise((resolve, reject) => {
    const fail = (message) => {
      clearTimeout(timer);
      frame.remove();
      reject(new Error(message));
    };
    const timer = setTimeout(() => fail('document trop long à charger'), LOAD_TIMEOUT);
    frame.addEventListener('load', () => {
      if (!hasDocument(frame)) return;
      clearTimeout(timer);
      resolve(frame);
    });
    frame.addEventListener('error', () => fail('document illisible'));
    document.body.append(frame);
  });
}

/** Rattache l'étape en cours à l'erreur : le message affiché dit où ça a échoué. */
async function step(name, work) {
  try {
    return await work();
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw Object.assign(new Error(`${name} : ${err?.message ?? err}`), { cause: err });
  }
}

/**
 * Blocs du document : enfants de la fiche (`.sheet`) ou du corps. Un titre (h2, indication) est collé au bloc suivant.
 * @param {Document} doc
 * @returns {{top: number, h: number, gap: number, cuts: number[]}[]} positions en pixels CSS depuis le haut du document
 */
export function measureBlocks(doc) {
  const root = doc.querySelector('.sheet') ?? doc.body;
  const shown = [...root.children].filter((el) => el.getClientRects().length > 0);
  const groups = [];
  let heading = [];
  for (const el of shown) {
    if (el.matches(HEADINGS)) heading.push(el);
    else {
      groups.push([...heading, el]);
      heading = [];
    }
  }
  if (heading.length) groups.push(heading);
  let prevBottom = null;
  return groups.map((els) => {
    const top = els[0].getBoundingClientRect().top;
    const bottom = els[els.length - 1].getBoundingClientRect().bottom;
    const block = { top, h: bottom - top, gap: prevBottom === null ? 0 : Math.max(0, top - prevBottom), cuts: [] };
    prevBottom = bottom;
    for (const el of els) {
      for (const row of el.querySelectorAll(CUT_ROWS)) {
        if (row.nextElementSibling?.classList.contains('splits-row')) continue; // un résultat reste avec ses temps intermédiaires
        block.cuts.push(row.getBoundingClientRect().bottom - top);
      }
    }
    return block;
  });
}

/** @param {HTMLCanvasElement} canvas @returns {Promise<Uint8Array>} */
function jpegBytes(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error('Image de page impossible à créer'));
      else blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
    }, 'image/jpeg', JPEG_QUALITY);
  });
}

/**
 * @param {string} source document HTML complet du bilan (polices déjà incluses)
 * @param {string} title titre du fichier
 * @param {{signal?: AbortSignal, onProgress?: (done: number, total: number) => void}} [opts]
 * @returns {Promise<{pdf: Uint8Array, pages: Uint8Array[]}>} le fichier PDF et l'image JPEG de chaque page (pour l'aperçu)
 * @throws {DOMException} AbortError si `signal` est annulé
 */
export async function renderPdf(source, title, { signal, onProgress } = {}) {
  const stop = () => { if (signal?.aborted) throw new DOMException('PDF annulé', 'AbortError'); };
  const [{ default: html2canvas }, frame] = await step('chargement', () => Promise.all([import('html2canvas'), openFrame(source)]));
  try {
    stop();
    const doc = frame.contentDocument;
    await step('polices', () => doc.fonts.ready); // les mesures ci-dessous dépendent des polices
    frame.style.height = `${doc.documentElement.scrollHeight}px`;
    const blocks = await step('mesure', () => measureBlocks(doc));
    if (!blocks.length) throw new Error('mesure : document vide');
    const firstTop = Math.round(blocks[0].top);
    const margin = Math.max(firstTop, MIN_MARGIN);
    const pages = planPages(blocks, { pageH: PAGE_H, top: margin, bottom: firstTop, firstTop });

    const out = [];
    for (const [index, slices] of pages.entries()) {
      stop();
      const first = slices[0];
      const last = slices[slices.length - 1];
      const from = Math.round(blocks[first.block].top + first.srcY);
      const to = Math.round(blocks[last.block].top + last.srcY + last.h);
      const strip = await step(`photo page ${index + 1}`, () => html2canvas(doc.documentElement, {
        scale: SCALE, x: 0, y: from, width: PAGE_W, height: Math.max(1, to - from),
        windowWidth: PAGE_W, windowHeight: Math.ceil(doc.documentElement.scrollHeight),
        backgroundColor: '#ffffff', logging: false,
      }));
      const canvas = document.createElement('canvas');
      canvas.width = PAGE_W * SCALE;
      canvas.height = PAGE_H * SCALE;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(strip, 0, first.y * SCALE);
      strip.width = strip.height = 0; // rend la mémoire tout de suite (iPhone)
      out.push({ data: await step(`image page ${index + 1}`, () => jpegBytes(canvas)), width: canvas.width, height: canvas.height });
      canvas.width = canvas.height = 0;
      onProgress?.(index + 1, pages.length);
    }
    const pdf = await step('assemblage', () => makePdf(out, title));
    return { pdf, pages: out.map((page) => page.data) };
  } finally {
    frame.remove();
  }
}
