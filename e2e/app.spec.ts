import { enterFrom, expect, startEmpty, test } from './fixtures';

test('la app carga y muestra el título', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('AstroFinance');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tus finanzas, en tu equipo.');

  await enterFrom(page, 'Empezar sin datos');
  await expect(page).toHaveTitle('Resumen mensual · AstroFinance');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('AstroFinance');
});

test('la barra lateral lista las secciones y marca la activa', async ({ page }) => {
  await startEmpty(page);
  const nav = page.getByRole('navigation', { name: 'Navegación principal' });
  const openMenu = page.getByRole('button', { name: 'Abrir menú' });
  if (await openMenu.isVisible()) {
    await openMenu.click();
  }
  await expect(nav.getByRole('link', { name: 'Resumen mensual' })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('la CSP no permite unsafe-inline ni unsafe-eval en scripts', async ({ page }) => {
  const response = await page.goto('/');
  const header = response?.headers()['content-security-policy'] ?? '';
  const meta =
    (await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')) ??
    '';

  for (const policy of [header, meta]) {
    expect(policy).not.toBe('');
    const directives = new Map(
      policy
        .split(';')
        .map((d) => d.trim().split(/\s+/))
        .filter((parts) => parts[0])
        .map(([name, ...values]) => [name, values] as const),
    );
    const scriptSrc = directives.get('script-src') ?? directives.get('default-src') ?? [];
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    expect(directives.get('object-src')).toEqual(["'none'"]);
    expect(directives.get('default-src')).toEqual(["'self'"]);
  }
});

test('el botón de modo oscuro cambia el tema en caliente y se recuerda', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await startEmpty(page);
  const openMenu = page.getByRole('button', { name: 'Abrir menú' });
  if (await openMenu.isVisible()) {
    await openMenu.click();
  }
  const toggle = page.getByRole('button', { name: 'Modo oscuro' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  await toggle.click();

  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveClass(/theme-dark/);
  // Se recuerda al recargar, dentro de la aplicación (ADR-0031) o, sin OPFS, en la landing.
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/theme-dark/);
  if (await openMenu.isVisible()) await openMenu.click();
  await expect(page.getByRole('button', { name: 'Modo oscuro' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});
