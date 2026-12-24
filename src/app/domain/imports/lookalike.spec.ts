import { findLookalikes, type LookalikeCandidate, type ManualMovement } from './lookalike';

describe('parecidos entre lo importado y lo añadido a mano (ADR-0046)', () => {
  const row = (date: string, amountCents: number, duplicate = false): LookalikeCandidate => ({
    date,
    amountCents,
    duplicate,
  });
  const manual = (id: number, date: string, amountCents: number): ManualMovement => ({
    id,
    date,
    amountCents,
    description: `A mano ${id}`,
  });
  const ids = (rows: LookalikeCandidate[], movements: ManualMovement[]) =>
    findLookalikes(rows, movements).map((found) => found?.id ?? null);

  it('se parecen si tienen el mismo importe y como mucho cinco días de diferencia', () => {
    const movements = [manual(1, '2026-01-30', -4500)];

    expect(ids([row('2026-01-30', -4500)], movements)).toEqual([1]);
    expect(ids([row('2026-02-04', -4500)], movements)).toEqual([1]);
    expect(ids([row('2026-01-25', -4500)], movements)).toEqual([1]);
    expect(ids([row('2026-02-05', -4500)], movements)).toEqual([null]);
    expect(ids([row('2026-01-24', -4500)], movements)).toEqual([null]);
  });

  it('un céntimo o el signo distintos ya no se parecen', () => {
    const movements = [manual(1, '2026-01-30', -4500)];

    expect(ids([row('2026-01-30', -4501), row('2026-01-30', 4500)], movements)).toEqual([
      null,
      null,
    ]);
  });

  it('cada uno a mano se empareja con uno solo, el de fecha más próxima', () => {
    const rows = [row('2026-01-08', -150), row('2026-01-10', -150), row('2026-01-11', -150)];

    expect(ids(rows, [manual(1, '2026-01-10', -150)])).toEqual([null, 1, null]);
    expect(ids(rows, [manual(1, '2026-01-10', -150), manual(2, '2026-01-10', -150)])).toEqual([
      null,
      1,
      2,
    ]);
  });

  it('los ya guardados y los que no tienen fecha no se comparan', () => {
    const rows = [row('2026-01-10', -150, true), row('', -150), row('2026-01-12', -150)];

    expect(ids(rows, [manual(1, '2026-01-10', -150)])).toEqual([null, null, 1]);
  });

  it('sin nada a mano no hay parecidos', () => {
    expect(ids([row('2026-01-10', -150)], [])).toEqual([null]);
    expect(findLookalikes([], [manual(1, '2026-01-10', -150)])).toEqual([]);
  });
});
