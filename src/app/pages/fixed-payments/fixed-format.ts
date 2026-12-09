import { daysBetween, monthsBetween } from '@domain/recurring/calendar';
import { numberLocale } from '@ui/charts/number-locale';
import { fill } from '@ui/format/fill-text';
import { TEXTS } from '@ui/texts';

function monthShort(date: string): string {
  return TEXTS.period.monthsShort[Number(date.slice(5, 7)) - 1] ?? '';
}

/** «15 dic». */
export function dayMonth(date: string): string {
  return `${Number(date.slice(8, 10))} ${monthShort(date)}`;
}

/** «15 dic 2027». */
export function dayMonthYear(date: string): string {
  return `${dayMonth(date)} ${date.slice(0, 4)}`;
}

/** «dic 2027». */
export function monthYear(date: string): string {
  return `${monthShort(date)} ${date.slice(0, 4)}`;
}

/** «septiembre». */
export function monthName(date: string): string {
  return TEXTS.period.months[Number(date.slice(5, 7)) - 1] ?? '';
}

/** El título de un mes en los recuadros de los gráficos: «Septiembre de 2026». */
export function monthTitle(month: number, year: number | string): string {
  const name = TEXTS.period.months[month] ?? '';
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}${TEXTS.period.monthYear}${year}`;
}

/** Una fecha, con el año solo si no es el de hoy. */
export function shortDate(date: string, today: string): string {
  return date.slice(0, 4) === today.slice(0, 4) ? dayMonth(date) : dayMonthYear(date);
}

/** «hoy», «mañana» o «en 5 días» si faltan siete días o menos; si no, `null`. */
export function soon(date: string, today: string): string | null {
  const days = daysBetween(today, date);
  if (days < 0 || days > 7) return null;
  const t = TEXTS.fixedPayments;
  if (days === 0) return t.today;
  if (days === 1) return t.tomorrow;
  return fill(t.inDays, { n: days });
}

/** Lo que falta hasta el mes de `end`: «dentro de 2 años y 3 meses», o «este mes». */
export function timeLeft(today: string, end: string): string {
  const t = TEXTS.fixedPayments;
  const months = Math.max(monthsBetween(today, end), 0);
  if (months === 0) return t.thisMonth;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts: string[] = [];
  if (years) parts.push(years === 1 ? t.yearOne : fill(t.yearsMany, { n: years }));
  if (rest) parts.push(rest === 1 ? t.monthOne : fill(t.monthsMany, { n: rest }));
  return fill(t.within, { time: parts.join(t.and) });
}

/** Una parte (0–1) como porcentaje con un decimal como mucho: «7,7 %». */
export function percent(share: number): string {
  return new Intl.NumberFormat(numberLocale(), {
    style: 'percent',
    maximumFractionDigits: 1,
  }).format(share);
}
