import { expect, goByMenu, movements, startWithAccount, test } from './fixtures';

const STATEMENT = 'e2e/fixtures/sabadell-enero-2026.xls';

test('añadir un movimiento a mano, cambiarlo y borrarlo', async ({ page }) => {
  await startWithAccount(page, '/movimientos');
  await page.getByRole('button', { name: 'Añadir movimiento' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nuevo movimiento' });
  await expect(dialog.getByRole('textbox', { name: 'Importe' })).toBeFocused();
  await expect(dialog).toContainText('Se añade a Cuenta Sabadell');

  // Sin rellenar no se guarda y dice qué falta.
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog).toContainText('Escribe un importe mayor que cero');

  await dialog.getByRole('textbox', { name: 'Importe' }).fill('45');
  await dialog.getByRole('textbox', { name: 'Fecha' }).fill('27/09/2026');
  await dialog.getByRole('textbox', { name: 'Concepto' }).fill('Mercadillo');
  await dialog
    .getByRole('combobox', { name: 'Categoría' })
    .selectOption({ label: 'Variables › Hogar' });
  await dialog.getByRole('button', { name: 'Guardar y añadir otro' }).click();
  await expect(dialog).toContainText('Añadido: Mercadillo');
  await expect(dialog.getByRole('textbox', { name: 'Importe' })).toBeFocused();

  await dialog.getByRole('radio', { name: 'Ingreso' }).click();
  await dialog.getByRole('textbox', { name: 'Importe' }).fill('12,50');
  await dialog.getByRole('textbox', { name: 'Concepto' }).fill('Venta de un libro');
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await expect(movements.items(page)).toHaveCount(2);
  const market = movements.item(page, 'Mercadillo');
  await expect(market).toContainText('A mano');
  await expect(market).toContainText('-45,00');
  await expect(movements.item(page, 'Venta de un libro')).toContainText('12,50');

  await market.getByRole('button', { name: /^Editar movimiento/ }).click();
  const edit = page.getByRole('dialog', { name: 'Editar movimiento' });
  await edit.getByRole('textbox', { name: 'Importe' }).fill('50');
  await edit.getByRole('button', { name: 'Guardar' }).click();
  await expect(edit).toHaveCount(0);
  await expect(market).toContainText('-50,00');

  await market.getByRole('button', { name: /^Editar movimiento/ }).click();
  await edit.getByRole('button', { name: 'Borrar', exact: true }).click();
  const confirm = page.getByRole('alertdialog', { name: '¿Borrar este movimiento?' });
  await expect(confirm.getByRole('button', { name: 'Cancelar' })).toBeFocused();
  await confirm.getByRole('button', { name: 'Borrar movimiento' }).click();
  await expect(market).toHaveCount(0);
  await expect(movements.items(page)).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Añadir movimiento' })).toBeFocused();
});

test('deshacer una importación y volver a importar el fichero', async ({ page }) => {
  await startWithAccount(page);
  const importAll = async (count: number) => {
    await page.locator('main input[type="file"]').setInputFiles(STATEMENT);
    await page.getByRole('button', { name: `Guardar (${count})` }).click();
    await expect(page.getByText(`Movimientos guardados: ${count}.`)).toBeVisible();
  };
  await importAll(44);

  // Uno borrado a mano vuelve a salir como nuevo; los que siguen guardados, no.
  await page.getByRole('link', { name: 'Ver los movimientos' }).click();
  await movements
    .item(page, 'ABONO PROMOCIÓN')
    .getByRole('button', { name: /^Editar movimiento/ })
    .click();
  await page.getByRole('button', { name: 'Borrar', exact: true }).click();
  await page.getByRole('button', { name: 'Borrar movimiento' }).click();
  await expect(movements.item(page, 'ABONO PROMOCIÓN')).toHaveCount(0);
  // Con el diálogo abierto o cerrándose, el menú no está al alcance.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await goByMenu(page, '/importar');
  await importAll(1);
  await page.getByRole('button', { name: 'Importar otro extracto' }).click();

  const history = page.getByRole('region', { name: 'Importaciones anteriores' });
  const rows = history.locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await rows
    .nth(1)
    .getByRole('button', { name: /^Deshacer/ })
    .click();
  const confirm = page.getByRole('alertdialog', { name: '¿Deshacer esta importación?' });
  await expect(confirm).toContainText('Se borrarán los 43 movimientos');
  await confirm.getByRole('button', { name: 'Deshacer y borrar 43' }).click();
  await expect(rows.nth(1)).toContainText('Deshecha');
  await expect(rows.nth(1).getByRole('button')).toHaveCount(0);

  await importAll(43);
});

test('al importar se avisa de lo que ya se apuntó a mano (ADR-0046)', async ({ page }) => {
  await startWithAccount(page, '/movimientos');
  await page.getByRole('button', { name: 'Añadir movimiento' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nuevo movimiento' });
  await dialog.getByRole('textbox', { name: 'Importe' }).fill('69,09');
  await dialog.getByRole('textbox', { name: 'Fecha' }).fill('05/01/2026');
  await dialog.getByRole('textbox', { name: 'Concepto' }).fill('Luz de casa');
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await goByMenu(page, '/importar');
  await page.locator('main input[type="file"]').setInputFiles(STATEMENT);
  const notice = page.getByText('1 movimiento se parece a uno que añadiste a mano.');
  await expect(notice).toBeVisible();
  const include = page.getByRole('checkbox', { name: 'Guardar: ADEUDO RECIBO LUZ DEMO' });
  await expect(include).toBeChecked();
  await expect(include).toHaveAccessibleDescription(/Luz de casa, 05\/01\/2026/);
  const row = page.locator('tbody tr').filter({ has: include });
  await expect(row).toContainText('¿Repetido?');

  await include.uncheck();
  await expect(notice).toHaveCount(0);
  await page.getByRole('button', { name: 'Guardar (43)' }).click();
  await expect(page.getByText('Movimientos guardados: 43.')).toBeVisible();
});
