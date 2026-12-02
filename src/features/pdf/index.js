/**
 * Export PDF. Web : une fenêtre imprimable (comportement de club4), ou un fichier PDF à partager quand elle
 * ne s'ouvre pas ; la version native sera branchée derrière cette même fonction. Les polices sont embarquées
 * (fichiers @fontsource résolus par Vite) : aucune requête vers Google Fonts.
 */
import { exportPdfFile } from './file.js';
import bricolage600 from '@fontsource/bricolage-grotesque/files/bricolage-grotesque-latin-600-normal.woff2?url';
import bricolage700 from '@fontsource/bricolage-grotesque/files/bricolage-grotesque-latin-700-normal.woff2?url';
import bricolage800 from '@fontsource/bricolage-grotesque/files/bricolage-grotesque-latin-800-normal.woff2?url';
import inter500 from '@fontsource/inter/files/inter-latin-500-normal.woff2?url';
import inter600 from '@fontsource/inter/files/inter-latin-600-normal.woff2?url';
import inter700 from '@fontsource/inter/files/inter-latin-700-normal.woff2?url';
import inter800 from '@fontsource/inter/files/inter-latin-800-normal.woff2?url';

const FONTS = [
  ['Bricolage Grotesque', 600, bricolage600],
  ['Bricolage Grotesque', 700, bricolage700],
  ['Bricolage Grotesque', 800, bricolage800],
  ['Inter', 500, inter500],
  ['Inter', 600, inter600],
  ['Inter', 700, inter700],
  ['Inter', 800, inter800],
];

/** @returns {string} règles @font-face, en URL absolues (la fenêtre s'ouvre sur about:blank) */
export function fontFaceCss() {
  return FONTS.map(([family, weight, url]) => `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;font-display:swap;src:url('${new URL(url, document.baseURI).href}') format('woff2');}`).join('\n');
}

/** @param {string} source document HTML complet @returns {string} le même, avec les polices embarquées */
function withFonts(source) {
  const style = `<style>${fontFaceCss()}</style>`;
  return source.includes('</head>') ? source.replace('</head>', () => `${style}</head>`) : style + source;
}

/**
 * L'appli installée sur l'écran d'accueil d'un iPhone ou d'un iPad ne sait pas ouvrir de fenêtre
 * (window.open renvoie null) ni lancer l'impression (window.print est ignoré).
 * @returns {boolean}
 */
export function isIosStandalone() {
  return navigator.standalone === true;
}

/**
 * Exporte le bilan : fenêtre imprimable (ordinateur, Android, Safari), ou fichier PDF à partager quand
 * la fenêtre ne s'ouvre pas (appli iPhone installée, pop-up refusée).
 * @param {string} html document complet (déjà échappé par l'appelant) ; boutons optionnels #pdf-print et #pdf-close
 * @param {string} name titre de la fenêtre / nom du fichier PDF
 */
export function exportPdf(html, name) {
  const source = withFonts(String(html));
  if (isIosStandalone()) {
    void exportPdfFile(source, name);
    return;
  }
  const win = window.open('', '_blank', 'width=860,height=700,scrollbars=yes');
  if (!win || win.closed) {
    void exportPdfFile(source, name);
    return;
  }
  win.document.write(source);
  win.document.close();
  // Boutons de la barre d'outils (ids pdf-print / pdf-close) : écouteurs posés depuis l'application, sans script dans la fenêtre
  win.document.getElementById?.('pdf-print')?.addEventListener('click', () => win.print());
  win.document.getElementById?.('pdf-close')?.addEventListener('click', () => win.close());
  if (name) win.document.title = name;
}
