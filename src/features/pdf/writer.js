/**
 * Assemble un PDF à partir d'images JPEG, une par page A4 : aucun module externe, le fichier est lisible partout
 * (aperçu iOS, Mail, AirPrint). Les JPEG sont copiés tels quels (filtre DCTDecode).
 */
const PAGE_W = 595.28; // A4 en points (1/72 pouce)
const PAGE_H = 841.89;
const encoder = new TextEncoder();

/** Titre du document en UTF-16 (avec BOM) : accents et espaces sans octet hors ASCII. */
function utf16Hex(text) {
  let out = 'FEFF';
  for (let i = 0; i < text.length; i += 1) out += text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${out}>`;
}

/**
 * @param {{data: Uint8Array, width: number, height: number}[]} pages JPEG de chaque page (largeur et hauteur en pixels)
 * @param {string} [title] titre du document
 * @returns {Uint8Array} le fichier PDF
 * @throws {Error} aucune page
 */
export function makePdf(pages, title = '') {
  if (!pages.length) throw new Error('Aucune page');
  const parts = [];
  const offsets = [];
  let length = 0;
  const push = (part) => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (n, body) => {
    offsets[n] = length;
    push(`${n} 0 obj\n${body}\nendobj\n`);
  };
  const stream = (n, dict, bytes) => {
    offsets[n] = length;
    push(`${n} 0 obj\n<<${dict}/Length ${bytes.length}>>\nstream\n`);
    push(bytes);
    push('\nendstream\nendobj\n');
  };

  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // commentaire binaire : le fichier est traité comme binaire
  object(1, '<</Type /Catalog /Pages 2 0 R>>');
  object(2, `<</Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + 3 * i} 0 R`).join(' ')}]>>`);
  object(3, `<</Title ${utf16Hex(title)} /Producer (SwimCoach App)>>`);
  pages.forEach((page, i) => {
    const [pageObj, content, image] = [4 + 3 * i, 5 + 3 * i, 6 + 3 * i];
    object(pageObj, `<</Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources <</XObject <</Im0 ${image} 0 R>>>> /Contents ${content} 0 R>>`);
    stream(content, '', encoder.encode(`q ${PAGE_W} 0 0 ${PAGE_H} 0 0 cm /Im0 Do Q`));
    stream(image, `/Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode `, page.data);
  });

  const size = 4 + 3 * pages.length;
  const xref = length;
  let table = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let n = 1; n < size; n += 1) table += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  push(`${table}trailer\n<</Size ${size} /Root 1 0 R /Info 3 0 R>>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
