import { addDays, addMonths, daysBetween, monthsBetween } from './calendar';

describe('calendario de pagos fijos', () => {
  it('suma meses conservando el día, o el último del mes si no lo tiene', () => {
    expect(addMonths('2026-01-15', 1)).toBe('2026-02-15');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-11-05', 3)).toBe('2027-02-05');
    expect(addMonths('2026-03-10', -4)).toBe('2025-11-10');
  });

  it('suma días cruzando meses y años', () => {
    expect(addDays('2026-12-29', 7)).toBe('2027-01-05');
  });

  it('cuenta días y meses entre dos fechas', () => {
    expect(daysBetween('2026-12-09', '2026-12-15')).toBe(6);
    expect(daysBetween('2026-12-09', '2026-12-02')).toBe(-7);
    expect(monthsBetween('2026-12-09', '2027-02-01')).toBe(2);
  });
});
