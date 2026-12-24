import { type Page } from '@playwright/test';
import { expect, goByMenu, openDemo, test } from './fixtures';

// El build de producción recorta Material Symbols a los iconos que encuentra en el código
// (tools/subset-icons.mjs). Si alguno se quedara fuera, la ligadura no se formaría y se vería
// su nombre en letras, más ancho que el icono: eso es lo que se busca aquí.

const pages = [
  '/metricas',
  '/',
  '/anual',
  '/suscripciones',
  '/movimientos',
  '/importar',
  '/configuracion/cuentas',
  '/configuracion/categorias',
  '/configuracion/reglas-de-categoria',
  '/configuracion/reglas-de-concepto',
  '/configuracion/copia-de-seguridad',
];

/** Los iconos visibles cuyo contenido no cabe en su caja: su nombre se ve como texto. */
async function iconsShownAsText(page: Page): Promise<string[]> {
  await page.evaluate(() => document.fonts.ready);
  return page.locator('mat-icon, .material-symbols-outlined').evaluateAll((icons) =>
    icons
      .filter((icon) => icon.checkVisibility())
      .filter((icon) => icon.scrollWidth > icon.clientWidth + 1)
      .map((icon) => icon.getAttribute('fonticon') ?? icon.textContent?.trim() ?? '?'),
  );
}

test('ningún icono se ve como texto', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Los iconos son los mismos en móvil');
  await page.goto('/');
  expect(await iconsShownAsText(page), 'landing').toEqual([]);

  // Por el menú y sin recargar: la demo vive en la memoria de la pestaña.
  await openDemo(page);
  for (const path of pages) {
    await goByMenu(page, path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    expect(await iconsShownAsText(page), path).toEqual([]);
  }
});
