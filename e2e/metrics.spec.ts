import { type Page } from '@playwright/test';
import { expect, openDemo, test } from './fixtures';

async function openMetrics(page: Page) {
  await openDemo(page);
  await expect(page.getByText('diciembre de 2026')).toBeVisible();
  const openMenu = page.getByRole('button', { name: 'Abrir menú' });
  if (await openMenu.isVisible()) await openMenu.click();
  await page.getByRole('link', { name: 'Métricas' }).click();
  await expect(page).toHaveTitle('Métricas · AstroFinance');
}

test('enseña los totales del último mes y recorre el gráfico con el teclado', async ({ page }) => {
  await openMetrics(page);
  const totals = page.getByRole('region', { name: 'Totales del mes' });
  await expect(totals.getByText('Ingresos', { exact: true })).toBeVisible();
  await expect(totals.getByText('frente a noviembre').first()).toBeVisible();

  const chart = page.getByRole('group', { name: 'Ingresos y gastos 2026' });
  await chart.focus();
  // Con el foco, el último mes con movimientos; con la flecha izquierda, el anterior.
  await expect(page.getByText(/^Diciembre de 2026\. Ingresos: /)).toBeAttached();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByText(/^Noviembre de 2026\. Ingresos: /)).toBeAttached();
});

test('las categorías salen todas y se quitan y se ponen del gráfico', async ({ page }) => {
  await openMetrics(page);
  const inChart = page.getByRole('list', { name: 'Categorías en el gráfico', exact: true });
  const tiles = page.getByRole('region', { name: 'Por categoría' }).locator('.category-tile');
  await expect(tiles.first()).toBeVisible();
  const count = await tiles.count();
  expect(count).toBeGreaterThan(1);
  await expect(inChart.getByRole('listitem')).toHaveCount(count);

  // La tarjeta quita y pone.
  const variables = page.getByRole('button', { name: /^Variables/ });
  await variables.click();
  await expect(variables).toHaveAttribute('aria-pressed', 'false');
  await expect(inChart.getByRole('listitem')).toHaveCount(count - 1);

  // El menú la vuelve a añadir.
  await page.getByRole('button', { name: 'Añadir categoría' }).click();
  await page.getByRole('menuitem', { name: 'Variables' }).click();
  await expect(variables).toHaveAttribute('aria-pressed', 'true');

  // «Quitar todas» deja el gráfico vacío con su aviso; la × de una etiqueta también quita.
  await page.getByRole('button', { name: 'Añadir categoría' }).click();
  await page.getByRole('menuitem', { name: 'Quitar todas' }).click();
  await expect(page.getByText('No hay ninguna categoría en el gráfico.')).toBeVisible();

  await page.getByRole('button', { name: 'Añadir categoría' }).click();
  await page.getByRole('menuitem', { name: 'Añadir todas' }).click();
  await page.getByRole('button', { name: 'Quitar del gráfico: Variables' }).click();
  await expect(variables).toHaveAttribute('aria-pressed', 'false');
  await expect(
    page
      .getByRole('region', { name: 'Por categoría' })
      .getByRole('button', { name: /^Quitar del gráfico: / })
      .last(),
  ).toBeFocused();
});

test('cada gráfico se ve de varias formas y la elección se recuerda', async ({ page }) => {
  await openMetrics(page);
  await expect(page.getByRole('heading', { name: 'Tasa de ahorro de 2026' })).toBeVisible();

  const trendType = page.getByRole('radiogroup', { name: 'Tipo de gráfico: Ingresos y gastos' });
  await trendType.getByRole('radio', { name: 'Balance' }).click();
  const balance = page.getByRole('group', { name: 'Balance por mes 2026' });
  await balance.focus();
  await expect(page.getByText(/^Diciembre de 2026\. Ingresos: /)).toBeAttached();

  const categoryType = page.getByRole('radiogroup', {
    name: 'Tipo de gráfico: Gasto por categoría',
  });
  await categoryType.getByRole('radio', { name: 'Apiladas' }).click();
  await expect(page.getByRole('heading', { name: 'Diciembre de 2026', level: 5 })).toBeVisible();
  const stacked = page.getByRole('group', { name: 'Gasto por categoría 2026' });
  await stacked.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Noviembre de 2026', level: 5 })).toBeVisible();

  await categoryType.getByRole('radio', { name: 'Mapa de calor' }).click();
  // Se llama como el de columnas: se busca dentro del mapa para no enfocar el que se va.
  const heat = page
    .locator('app-heat-map')
    .getByRole('group', { name: 'Gasto por categoría 2026' });
  await expect(page.locator('app-bar-chart')).toHaveCount(1);
  await heat.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('app-heat-map [aria-live]')).toContainText('Diciembre');

  // Al salir y volver, cada tarjeta sigue con el tipo elegido.
  const openMenu = page.getByRole('button', { name: 'Abrir menú' });
  if (await openMenu.isVisible()) await openMenu.click();
  await page.getByRole('link', { name: 'Resumen anual' }).click();
  if (await openMenu.isVisible()) await openMenu.click();
  await page.getByRole('link', { name: 'Métricas' }).click();
  await expect(trendType.getByRole('radio', { name: 'Balance' })).toBeChecked();
  await expect(categoryType.getByRole('radio', { name: 'Mapa de calor' })).toBeChecked();
});

test('al pasar el ratón por una categoría el gráfico apaga las demás', async ({ page }) => {
  await openMetrics(page);
  const chart = page.getByRole('region', { name: 'Por categoría' }).locator('app-line-chart');
  const lines = chart.locator('path.line');
  const dimmed = chart.locator('path.line.dimmed');
  await expect(lines.first()).toBeVisible();
  const count = await lines.count();
  await expect(dimmed).toHaveCount(0);

  await page.getByRole('button', { name: /^Variables/ }).hover();
  await expect(dimmed).toHaveCount(count - 1);
  // Al salir, todo vuelve a su color.
  await page.getByRole('heading', { name: 'Métricas' }).hover();
  await expect(dimmed).toHaveCount(0);
});

test('las subcategorías se ven por categoría, con su propio tipo de gráfico', async ({ page }) => {
  await openMetrics(page);
  const block = page.getByRole('region', { name: 'Por subcategoría' });
  const picker = block.getByLabel('Categoría', { exact: true });
  await expect(picker).toHaveValue(/\d+/);
  await expect(block.getByRole('heading', { level: 4 })).toHaveText(
    'Gasto en Hipoteca y vivienda por subcategoría',
  );

  await picker.selectOption({ label: 'Variables' });
  await expect(block.getByRole('heading', { level: 4 })).toHaveText(
    'Gasto en Variables por subcategoría',
  );
  const inChart = block.getByRole('list', { name: 'Subcategorías en el gráfico' });
  await expect(inChart.getByRole('listitem')).toHaveCount(6);

  // Una que empieza fuera se añade desde el menú.
  await block.getByRole('button', { name: 'Añadir subcategoría' }).click();
  await page.getByRole('menuitem', { name: 'Regalos' }).click();
  await expect(inChart.getByRole('listitem')).toHaveCount(7);

  await block.getByRole('radio', { name: 'Apiladas' }).click();
  await expect(block.getByText('Suma de las subcategorías elegidas')).toBeVisible();
  // El de categorías sigue en líneas.
  await expect(
    page.getByRole('region', { name: 'Por categoría' }).locator('app-line-chart'),
  ).toBeVisible();
});
