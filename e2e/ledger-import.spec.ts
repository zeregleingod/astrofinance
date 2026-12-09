import { expect, startWithAccount, test } from './fixtures';

/** Libro de gastos ficticio en catalán (`tools/make-ledger-fixture.mjs`), ADR-0037. */
const LEDGER = 'e2e/fixtures/despesa-2026.xls';

test('importar el libro de gastos: primero las categorías, luego los movimientos', async ({
  page,
}) => {
  await startWithAccount(page, '/importar', 'Cuenta conjunta', 'CaixaBank');
  await page.locator('main input[type="file"]').setInputFiles(LEDGER);

  // Paso 1: categorías. Lo que se llama igual (en cualquier idioma) ya viene emparejado.
  await expect(page.getByText('Paso 1 de 2 · Categorías')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Libro de gastos de 2026' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Roba' })).toHaveValue(/\d+/);
  await expect(page.getByRole('combobox', { name: 'Menjar' })).toHaveValue(/\d+/);
  await expect(page.getByRole('combobox', { name: 'Rebut Llum' })).toHaveValue('nueva');
  await expect(page.getByRole('status').filter({ hasText: 'con el nombre en' })).toContainText(
    'Català',
  );

  // Lo que no hace falta crear, a otra categoría que ya existe.
  await page.getByRole('combobox', { name: 'Estalvi Caixa Demo' }).selectOption({
    label: 'Aportación a ahorro',
  });
  // Las principales no se crean: la sección HIPOTECA no tiene una que se llame igual.
  const create = page.getByRole('button', { name: /^Crear y continuar/ });
  await expect(create).toBeDisabled();
  const createIn = page.getByRole('combobox', { name: 'Las nuevas, en (Hipoteca)' });
  await expect(createIn).toHaveAttribute('aria-invalid', 'true');
  await createIn.selectOption({ label: 'Hipoteca y vivienda' });
  await create.click();

  // Paso 2: movimientos, ya en su categoría; falta la fecha de la hipoteca de abril.
  await expect(page.getByText('Paso 2 de 2 · Movimientos')).toBeVisible();
  await expect(
    page.getByRole('combobox', { name: 'Categoría: Supermercat Demo' }).first(),
  ).toContainText('Comida');
  await page.getByRole('button', { name: /^Usar 05\/04\/2026/ }).click();
  await page.getByRole('button', { name: /^Guardar \(\d+\)$/ }).click();
  await expect(page.getByText(/Movimientos guardados: \d+\./)).toBeVisible();
});
