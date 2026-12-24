/** Rellena las llaves de un texto: `fill('día {day}', { day: 5 })` → «día 5». */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}

/** Como `fill`, con el texto que toca según `count` (uno o varios), que entra como `{count}`. */
export function fillCount(
  texts: { readonly one: string; readonly many: string },
  count: number,
  values: Readonly<Record<string, string | number>> = {},
): string {
  return fill(count === 1 ? texts.one : texts.many, { ...values, count });
}
