import { language, type Language } from '@ui/texts';

/** Con qué `Intl` se escriben los números de los gráficos en cada idioma. */
const NUMBER_LOCALES: Readonly<Record<Language, string>> = {
  es: 'es-ES',
  ca: 'ca-ES',
  en: 'en-GB',
};

/** El locale de `Intl` del idioma activo; al leerlo en un `computed`, cambia con el idioma. */
export function numberLocale(): string {
  return NUMBER_LOCALES[language()];
}

/** Una parte (0–1) como porcentaje entero: «37 %» en español, «37%» en inglés. */
export function formatShare(share: number): string {
  return new Intl.NumberFormat(numberLocale(), {
    style: 'percent',
    maximumFractionDigits: 0,
  }).format(share);
}
