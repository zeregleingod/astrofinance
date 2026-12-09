import { enterFrom, expect, openDemo, test } from './fixtures';

test('el idioma se cambia desde la barra lateral, sin recargar, y se recuerda', async ({
  page,
}) => {
  await openDemo(page);
  await expect(page.getByText('diciembre de 2026')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  const openMenu = page.getByRole('button', { name: 'Abrir menú' });
  if (await openMenu.isVisible()) await openMenu.click();

  await page.getByRole('button', { name: 'Idioma' }).click();
  await page.getByRole('menuitemradio', { name: 'English' }).click();

  // La página no se ha recargado: sigue en la demo, ya en inglés.
  await expect(page.getByText('December 2026')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Yearly overview' })).toBeAttached();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveTitle('Monthly overview · AstroFinance');
  // Los importes se siguen escribiendo a la española.
  await expect(page.getByText(/\d,\d{2}\s€/).first()).toBeVisible();

  // Al recargar se vuelve a la landing (ADR-0029), ya en inglés.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Your finances, on your own computer.',
  );
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await enterFrom(page, 'View demo');
  await expect(page).toHaveTitle('Monthly overview · AstroFinance');
});

test('en catalán, con los meses del calendario también en catalán', async ({ page }) => {
  await openDemo(page);
  await expect(page.getByText('diciembre de 2026')).toBeVisible();
  const openMenu = page.getByRole('button', { name: 'Abrir menú' });
  if (await openMenu.isVisible()) await openMenu.click();

  await page.getByRole('button', { name: 'Idioma' }).click();
  await page.getByRole('menuitemradio', { name: 'Català' }).click();

  await expect(page.getByText('desembre de 2026')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ca');
  await expect(page).toHaveTitle('Resum mensual · AstroFinance');
});

test('las categorías se ven con su nombre en el idioma elegido, si lo tienen', async ({ page }) => {
  await openDemo(page);
  await expect(page.getByText('diciembre de 2026')).toBeVisible();
  const main = page.locator('main');
  await expect(main.getByText('Suministros', { exact: true }).first()).toBeVisible();
  const openMenu = page.getByRole('button', { name: 'Abrir menú' });
  if (await openMenu.isVisible()) await openMenu.click();

  await page.getByRole('button', { name: 'Idioma' }).click();
  await page.getByRole('menuitemradio', { name: 'English' }).click();

  await expect(main.getByText('Utilities', { exact: true }).first()).toBeVisible();
  await expect(main.getByText('Suministros', { exact: true })).toHaveCount(0);
});
