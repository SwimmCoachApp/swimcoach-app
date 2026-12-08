import { test, expect } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installFakeSupabase } from './fake-supabase.js';

test.use({ timezoneId: 'Europe/Paris', locale: 'fr-FR' });

const T1 = '55555555-5555-4555-8555-555555555555';
const G1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MORNING = new Date('2026-11-20T09:00:00+01:00');
const PASSWORD = 'motdepasse-long';
const sid = (i) => `33333333-3333-4333-8333-${String(i).padStart(12, '0')}`;
const swId = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const sess = (i, date, type, km) => ({ id: sid(i), team_id: T1, date, title: `S${i}`, type, time: '18:00', content: '', km, photo_path: null });
const SESSIONS = [sess(1, '2026-11-03', 'nat', 3), sess(2, '2026-11-05', 'nat', 1), sess(3, '2026-11-10', 'other', 2), sess(4, '2026-11-12', 'comp', null), sess(5, '2026-11-14', 'musc', null)];

/** Un groupe de `n` nageurs, tous présents à la première séance de natation. */
function seed(n) {
  const swimmers = Array.from({ length: n }, (_, i) => ({ id: swId(i + 1), team_id: T1, firstname: `Prénom${i + 1}`, lastname: `Nom${i + 1}`, group_id: G1, joined_season: 2026, left_season: null }));
  return {
    clock: MORNING,
    users: [{ email: 'coach@toac.fr', password: PASSWORD, activated: true }],
    teams: [{ id: T1, name: 'TOAC Natation' }],
    members: [{ team_id: T1, email: 'coach@toac.fr' }],
    tables: {
      groups: [{ id: G1, team_id: T1, name: 'Benjamins', sort_order: 0 }],
      swimmers,
      sessions: SESSIONS,
      presence: swimmers.flatMap((s, i) => [{ team_id: T1, session_id: sid(1), swimmer_id: s.id }, ...(i % 2 ? [{ team_id: T1, session_id: sid(2), swimmer_id: s.id }] : [])]),
    },
  };
}

async function login(page) {
  await page.clock.install({ time: MORNING });
  await page.goto('/');
  await page.getByLabel('Adresse e-mail').fill('coach@toac.fr');
  await page.getByLabel('Mot de passe').fill(PASSWORD);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.locator('[data-screen="calendar"]')).toBeVisible();
}

/**
 * Simule l'appli installée sur l'écran d'accueil d'un iPhone : navigator.standalone, window.open qui renvoie null,
 * feuille de partage qui garde le fichier reçu (en base64) dans window.__shared.
 */
async function iphoneApp(page, { share = true } = {}) {
  await page.addInitScript((canShare) => {
    Object.defineProperty(navigator, 'standalone', { get: () => true });
    window.__opened = 0;
    window.open = () => { window.__opened += 1; return null; };
    window.__shared = null;
    if (canShare) {
      navigator.canShare = (data) => Array.isArray(data?.files) && data.files.length > 0;
      navigator.share = async (data) => {
        const file = data.files[0];
        const bytes = new Uint8Array(await file.arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        window.__shared = { name: file.name, type: file.type, title: data.title, base64: btoa(bin) };
      };
    }
  }, share);
}

const has = (cmd) => spawnSync('which', [cmd]).status === 0;

/** Écrit le PDF reçu, vérifie sa structure avec poppler et renvoie la couleur (r,g,b) d'un pixel du haut de chaque page. */
function inspect(base64) {
  const dir = mkdtempSync(join(tmpdir(), 'pdf-'));
  const file = join(dir, 'bilan.pdf');
  writeFileSync(file, Buffer.from(base64, 'base64'));
  const info = execFileSync('pdfinfo', [file], { encoding: 'utf8' });
  const pages = Number(/^Pages:\s+(\d+)/m.exec(info)[1]);
  expect(info).toMatch(/Page size:\s+595\.28 x 841\.89 pts \(A4\)/);
  execFileSync('pdftoppm', ['-r', '24', file, join(dir, 'p')]); // sortie PPM par défaut
  const tops = [];
  let white = 0;
  for (let n = 1; n <= pages; n += 1) {
    const ppm = readFileSync(join(dir, `p-${String(n).padStart(pages > 9 ? 2 : 1, '0')}.ppm`));
    const [, w, h] = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(ppm.subarray(0, 20).toString('latin1'));
    const data = ppm.subarray(ppm.length - w * h * 3);
    const at = (x, y) => [...data.subarray((y * w + x) * 3, (y * w + x) * 3 + 3)];
    tops.push(at(4, 4));
    for (let i = 0; i < data.length; i += 3) if (data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245) white += 1;
    expect(white / (w * h * n)).toBeLessThan(0.97); // une page vide serait blanche à 100 %
  }
  return { pages, tops, dir, file };
}

test.describe('appli installée sur iPhone : le bilan devient un fichier PDF à partager', () => {
  test('Stats : création, « PDF prêt », partage du fichier A4 (aucune fenêtre ouverte)', async ({ page }) => {
    await installFakeSupabase(page, seed(12));
    await iphoneApp(page);
    await login(page);
    await page.getByRole('button', { name: 'Stats' }).click();
    await page.getByRole('button', { name: /Exporter en PDF/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Aperçu du PDF' });
    await expect(dialog).toBeVisible({ timeout: 60000 });
    const sheets = dialog.locator('.pdf-page img');
    await expect(sheets).toHaveCount(1); // 12 nageurs : une page, montrée en aperçu avant tout partage
    await expect.poll(() => sheets.first().evaluate((img) => img.complete && img.naturalWidth)).toBe(1588);
    await expect(dialog.locator('.pdf-preview-title')).toHaveText('Bilan Novembre 2026');
    await dialog.getByRole('button', { name: 'Partager / Imprimer' }).click();
    await expect.poll(() => page.evaluate(() => window.__shared !== null)).toBe(true);
    await expect(dialog).toBeVisible(); // l'aperçu reste : on peut imprimer puis revenir
    await dialog.getByRole('button', { name: 'Fermer' }).click();
    await expect(dialog).toBeHidden();
    const shared = await page.evaluate(() => window.__shared);
    expect(await page.evaluate(() => window.__opened)).toBe(0);
    expect(shared.name).toBe('Bilan Novembre 2026.pdf');
    expect(shared.type).toBe('application/pdf');
    const bytes = Buffer.from(shared.base64, 'base64');
    expect(bytes.subarray(0, 8).toString('latin1')).toMatch(/^%PDF-1\.4/);
    test.skip(!has('pdfinfo') || !has('pdftoppm'), 'poppler absent : structure seule vérifiée');
    const { pages, tops, file } = inspect(shared.base64);
    expect(pages).toBe(1);
    expect(tops[0][2]).toBeGreaterThan(tops[0][0]); // bandeau marine en haut de la page
    expect(tops[0][0]).toBeLessThan(60);
    if (process.env.PDF_KEEP) writeFileSync(process.env.PDF_KEEP, readFileSync(file));
  });

  test('Safari charge le document du PDF en différé : le bilan est mesuré une fois chargé, pas à la place d\'une iframe vide', async ({ page }) => {
    // Régression iPhone (« PDF impossible à créer ») : une iframe ajoutée sans contenu déclenche tout de suite un « load » à vide.
    // Chrome remplace le contenu aussitôt, Safari plus tard : on retarde donc srcdoc pour reproduire Safari.
    await installFakeSupabase(page, seed(12));
    await iphoneApp(page);
    await page.addInitScript(() => {
      const real = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'srcdoc');
      Object.defineProperty(HTMLIFrameElement.prototype, 'srcdoc', {
        get: real.get,
        set(value) { setTimeout(() => real.set.call(this, value), 150); },
        configurable: true,
      });
    });
    await login(page);
    await page.getByRole('button', { name: 'Stats' }).click();
    await page.getByRole('button', { name: /Exporter en PDF/ }).click();
    await expect(page.getByRole('dialog', { name: 'Aperçu du PDF' })).toBeVisible({ timeout: 60000 });
  });

  test('beaucoup de nageurs : le bilan passe sur plusieurs pages sans page vide', async ({ page }) => {
    await installFakeSupabase(page, seed(45));
    await iphoneApp(page);
    await login(page);
    await page.getByRole('button', { name: 'Stats' }).click();
    await page.getByRole('button', { name: /Exporter en PDF/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Aperçu du PDF' });
    await expect(dialog).toBeVisible({ timeout: 90000 });
    await dialog.getByRole('button', { name: 'Partager / Imprimer' }).click();
    await expect.poll(() => page.evaluate(() => window.__shared !== null)).toBe(true);
    const shared = await page.evaluate(() => window.__shared);
    test.skip(!has('pdfinfo') || !has('pdftoppm'), 'poppler absent');
    const { pages, file } = inspect(shared.base64);
    expect(pages).toBeGreaterThanOrEqual(2);
    await expect(dialog.locator('.pdf-page img')).toHaveCount(pages); // l'aperçu montre toutes les pages du PDF
    await expect(dialog.locator('.pdf-page-num')).toHaveText(Array.from({ length: pages }, (_, i) => `Page ${i + 1} sur ${pages}`));
    if (process.env.PDF_KEEP_MANY) writeFileSync(process.env.PDF_KEEP_MANY, readFileSync(file));
  });

  test('« Annuler » pendant la création : la fenêtre se ferme, rien n\'est partagé', async ({ page }) => {
    await installFakeSupabase(page, seed(12));
    await iphoneApp(page);
    await login(page);
    await page.getByRole('button', { name: 'Stats' }).click();
    await page.getByRole('button', { name: /Exporter en PDF/ }).click();
    const working = page.getByRole('dialog', { name: 'Création du PDF' });
    await expect(working).toBeVisible();
    await working.getByRole('button', { name: 'Annuler' }).click();
    await expect(page.locator('.pdf-overlay')).toHaveCount(0);
    await page.waitForTimeout(1500);
    await expect(page.locator('.pdf-overlay')).toHaveCount(0); // la création arrêtée ne rouvre rien
    expect(await page.evaluate(() => window.__shared)).toBeNull();
  });

  test('sans feuille de partage : « Télécharger » enregistre le fichier', async ({ page }) => {
    await installFakeSupabase(page, seed(12));
    await iphoneApp(page, { share: false });
    await login(page);
    await page.getByRole('button', { name: 'Stats' }).click();
    await page.getByRole('button', { name: /Exporter en PDF/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Aperçu du PDF' });
    await expect(dialog).toBeVisible({ timeout: 60000 });
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Télécharger' }).click();
    expect((await download).suggestedFilename()).toBe('Bilan Novembre 2026.pdf');
  });
});

test('navigateur dont la pop-up est refusée : même parcours, plus de message « autorise les pop-up »', async ({ page }) => {
  await installFakeSupabase(page, seed(12));
  await page.addInitScript(() => { window.open = () => null; });
  await login(page);
  await page.getByRole('button', { name: 'Stats' }).click();
  await page.getByRole('button', { name: /Exporter en PDF/ }).click();
  await expect(page.getByRole('dialog', { name: 'Aperçu du PDF' })).toBeVisible({ timeout: 60000 });
  await expect(page.getByRole('status').filter({ hasText: 'pop-up' })).toHaveCount(0);
});

test.describe('écran d\'iPhone (390 px, 3×, tactile)', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

  test('l\'aperçu tient dans l\'écran, « Agrandir » le rend lisible en le faisant défiler, le PDF reste A4', async ({ page }) => {
    await installFakeSupabase(page, seed(12));
    await iphoneApp(page);
    await login(page);
    await page.getByRole('button', { name: 'Stats' }).click();
    await page.getByRole('button', { name: /Exporter en PDF/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Aperçu du PDF' });
    await expect(dialog).toBeVisible({ timeout: 60000 });
    const img = dialog.locator('.pdf-page img');
    await expect.poll(() => img.evaluate((i) => i.complete && i.naturalWidth)).toBeGreaterThan(0);
    const scroller = dialog.locator('.pdf-preview-scroll');
    const fit = await img.boundingBox();
    expect(fit.width).toBeLessThanOrEqual(390); // une page entière dans la largeur de l'écran, rien à glisser sur les côtés
    expect(await scroller.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (process.env.PDF_SHOT) await page.screenshot({ path: `${process.env.PDF_SHOT}-fit.png` });
    await dialog.getByRole('button', { name: 'Agrandir' }).tap();
    expect((await img.boundingBox()).width).toBeGreaterThan(fit.width * 2);
    expect(await scroller.evaluate((el) => el.scrollWidth > el.clientWidth && el.scrollHeight > el.clientHeight)).toBe(true); // agrandie, la page se fait défiler dans les deux sens
    if (process.env.PDF_SHOT) await page.screenshot({ path: `${process.env.PDF_SHOT}-zoom.png` });
    await dialog.getByRole('button', { name: 'Réduire' }).tap();
    expect((await img.boundingBox()).width).toBeLessThanOrEqual(390);
    await dialog.getByRole('button', { name: 'Partager / Imprimer' }).tap();
    await expect.poll(() => page.evaluate(() => window.__shared !== null)).toBe(true);
    const shared = await page.evaluate(() => window.__shared);
    test.skip(!has('pdfinfo') || !has('pdftoppm'), 'poppler absent');
    const { pages, tops } = inspect(shared.base64);
    expect(pages).toBe(1);
    expect(tops[0][0]).toBeLessThan(60); // bandeau marine en haut
  });
});
