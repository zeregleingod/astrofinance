import { setLanguage } from '@ui/texts';
import { dayMonth, percent, shortDate, soon, timeLeft } from './fixed-format';

describe('textos de los pagos fijos', () => {
  beforeEach(() => setLanguage('es'));

  it('escribe las fechas cortas, con el año solo si no es el de hoy', () => {
    expect(dayMonth('2026-12-02')).toBe('2 dic');
    expect(shortDate('2026-12-15', '2026-12-09')).toBe('15 dic');
    expect(shortDate('2027-01-15', '2026-12-09')).toBe('15 ene 2027');
  });

  it('avisa de lo que vence en los próximos siete días', () => {
    expect(soon('2026-12-09', '2026-12-09')).toBe('hoy');
    expect(soon('2026-12-10', '2026-12-09')).toBe('mañana');
    expect(soon('2026-12-15', '2026-12-09')).toBe('en 6 días');
    expect(soon('2026-12-17', '2026-12-09')).toBeNull();
    expect(soon('2026-12-01', '2026-12-09')).toBeNull();
  });

  it('dice lo que falta hasta el final en años y meses', () => {
    expect(timeLeft('2026-12-09', '2026-12-20')).toBe('este mes');
    expect(timeLeft('2026-12-09', '2027-01-10')).toBe('dentro de 1 mes');
    expect(timeLeft('2026-12-09', '2027-09-10')).toBe('dentro de 9 meses');
    expect(timeLeft('2026-12-09', '2046-04-01')).toBe('dentro de 19 años y 4 meses');
    expect(timeLeft('2026-12-09', '2027-12-01')).toBe('dentro de 1 año');
  });

  it('escribe porcentajes con un decimal como mucho', () => {
    expect(percent(0.077)).toMatch(/^7,7\s%$/);
  });
});
