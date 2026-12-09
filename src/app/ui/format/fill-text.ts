/** Rellena las llaves de un texto: `fill('día {day}', { day: 5 })` → «día 5». */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}
