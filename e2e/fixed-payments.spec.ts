import { type Page } from '@playwright/test';
import { expect, openDemo, test } from './fixtures';

async function openFixedPayments(page: Page) {
  await openDemo(page);
  await expect(page.getByText('diciembre de 2026')).toBeVisible();
  const openMenu = page.getByRole('button', { name: 'Abrir menú' });
  if (await openMenu.isVisible()) await openMenu.click();
  await page.getByRole('link', { name: 'Pagos fijos' }).click();
  await expect(page).toHaveTitle('Suscripciones y financiaciones · AstroFinance');
}

test('las suscripciones enseñan los cambios de precio y el historial de cada una', async ({
  page,
}) => {
  await openFixedPayments(page);
  await expect(page.getByRole('heading', { name: 'Cambios de precio en 2026' })).toBeVisible();

  const streaming = page.getByRole('button', { name: /^Streaming Demo/ });
  await expect(streaming).toContainText('Subió');
  await streaming.click();
  await expect(streaming).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('heading', { name: 'Historial de precio' })).toBeVisible();

  // Aceptar la sugerencia la pasa a la lista.
  await page.getByRole('button', { name: 'Sí, añadirla' }).click();
  await expect(page.getByText('«Nube Demo» añadida a tus suscripciones.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Nube Demo/ })).toBeVisible();
});

test('las financiaciones enseñan lo pagado y lo pendiente, y la pestaña va en la URL', async ({
  page,
}) => {
  await openFixedPayments(page);
  await page.getByRole('tab', { name: /Financiaciones/ }).click();
  await expect(page).toHaveURL(/\?pestana=financiaciones$/);

  const laptop = page.getByRole('article', { name: 'Portátil' });
  await expect(laptop).toContainText('3 de 12 cuotas pagadas');
  await laptop.getByText('Ver cuadro de cuotas').click();
  await expect(laptop.getByRole('cell', { name: 'Próxima' })).toBeVisible();

  const chart = page.getByRole('group', { name: /^Cuota mensual de las financiaciones/ });
  await chart.focus();
  await expect(page.getByText(/^Diciembre de 2027\. /)).toBeAttached();

  await page.getByRole('tab', { name: /Suscripciones/ }).click();
  await expect(page).not.toHaveURL(/pestana=/);
});

test('al pasar el ratón por una suscripción o una financiación su gráfico apaga las demás', async ({
  page,
}) => {
  await openFixedPayments(page);
  const dimmed = page.locator('app-bar-chart path.bar.dimmed');
  await expect(page.locator('app-bar-chart path.bar').first()).toBeVisible();
  await expect(dimmed).toHaveCount(0);

  await page.getByRole('button', { name: /^Streaming Demo/ }).hover();
  await expect(dimmed).not.toHaveCount(0);
  await page.getByRole('heading', { name: 'Suscripciones y financiaciones' }).hover();
  await expect(dimmed).toHaveCount(0);

  await page.getByRole('tab', { name: /Financiaciones/ }).click();
  await page.getByRole('article', { name: /Portátil/ }).hover();
  await expect(dimmed).not.toHaveCount(0);
  await page.getByRole('heading', { name: 'Suscripciones y financiaciones' }).hover();
  await expect(dimmed).toHaveCount(0);
});

test('se da de alta una financiación con cuotas vencidas y se elige qué pasó con cada una', async ({
  page,
}) => {
  await openFixedPayments(page);
  await page.getByRole('tab', { name: /Financiaciones/ }).click();
  await page.getByRole('button', { name: 'Añadir financiación' }).click();

  const dialog = page.getByRole('dialog', { name: 'Añadir financiación' });
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog.getByText('Escribe un nombre.')).toBeVisible();

  await dialog.getByRole('textbox', { name: 'Nombre' }).fill('Gimnasio a plazos');
  await dialog.getByRole('textbox', { name: 'Cuota mensual' }).fill('39,90');
  await dialog.getByRole('textbox', { name: 'Número de cuotas' }).fill('12');
  await dialog.getByRole('textbox', { name: 'Fecha de la primera cuota' }).fill('02/06/2026');
  await expect(dialog.getByText('12 cuotas de 39,90 €')).toBeVisible();
  await dialog.getByRole('button', { name: 'Siguiente' }).click();

  const first = dialog.locator('#loan-row-1');
  await expect(first).toContainText('No encontrada');
  await first.getByRole('button', { name: 'Buscar movimiento' }).click();
  await expect(first.getByRole('searchbox', { name: 'Buscar por concepto' })).toBeFocused();
  await first.getByRole('button', { name: 'Pagada, pero no está en mis movimientos' }).click();
  await expect(first).toContainText('Pagada, sin movimiento');
  await dialog.getByRole('button', { name: 'Guardar financiación' }).click();
  await expect(dialog).toBeHidden();

  const gym = page.getByRole('article', { name: 'Gimnasio a plazos' });
  await expect(gym).toContainText('1 de 12 cuotas pagadas');

  // Terminarla antes la pasa a las terminadas.
  await gym.getByRole('button', { name: 'Opciones de Gimnasio a plazos' }).click();
  await page.getByRole('menuitem', { name: 'Terminar antes' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Terminar' }).click();
  await expect(gym).toBeHidden();
  await expect(page.getByText('Terminadas (4)')).toBeVisible();
});
