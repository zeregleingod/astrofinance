import {
  LOAN_NAME_MAX,
  dueDates,
  loanPreview,
  validateLoanDraft,
  type LoanDraft,
} from './loan-draft';

const draft = (patch: Partial<LoanDraft> = {}): LoanDraft => ({
  name: 'Lavadora',
  kind: 'financiacion',
  lender: null,
  accountId: 1,
  categoryId: null,
  installmentCents: 4550,
  installmentsTotal: 10,
  firstDueDate: '2026-07-05',
  principalCents: null,
  annualRateBp: null,
  sharedPersonId: null,
  sharedPersonName: null,
  sharedCents: null,
  ...patch,
});

describe('validateLoanDraft', () => {
  it('una financiación bien rellenada no tiene errores', () => {
    expect(validateLoanDraft(draft())).toEqual({});
  });

  it('pide nombre, cuota, número de cuotas y fecha', () => {
    expect(
      validateLoanDraft(
        draft({
          name: '  ',
          installmentCents: 0,
          installmentsTotal: 0,
          firstDueDate: '2026-02-30',
        }),
      ),
    ).toEqual({
      name: 'required',
      installmentCents: 'positive',
      installmentsTotal: 'range',
      firstDueDate: 'date',
    });
    expect(validateLoanDraft(draft({ name: 'x'.repeat(LOAN_NAME_MAX + 1) })).name).toBe('tooLong');
    expect(validateLoanDraft(draft({ installmentsTotal: 601 })).installmentsTotal).toBe('range');
    expect(validateLoanDraft(draft({ installmentsTotal: 2.5 })).installmentsTotal).toBe('range');
  });

  it('la parte compartida necesita a alguien y no pasa de la cuota', () => {
    expect(validateLoanDraft(draft({ sharedCents: 2275 })).sharedPerson).toBe('required');
    expect(validateLoanDraft(draft({ sharedPersonId: 1, sharedCents: 5000 })).sharedCents).toBe(
      'tooBig',
    );
    expect(validateLoanDraft(draft({ sharedPersonName: 'Alex', sharedCents: null }))).toEqual({
      sharedCents: 'positive',
    });
    expect(validateLoanDraft(draft({ sharedPersonName: 'Alex', sharedCents: 2275 }))).toEqual({});
  });

  it('el importe financiado y el TIN, si se dan, tienen que tener sentido', () => {
    expect(validateLoanDraft(draft({ principalCents: 0 })).principalCents).toBe('positive');
    expect(validateLoanDraft(draft({ annualRateBp: 10001 })).annualRateBp).toBe('range');
    expect(validateLoanDraft(draft({ principalCents: 42900, annualRateBp: 0 }))).toEqual({});
  });
});

describe('dueDates', () => {
  it('el mismo día de cada mes, o el último si ese mes es más corto', () => {
    expect(dueDates('2026-01-31', 3)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });
});

describe('loanPreview', () => {
  it('resume las cuotas, cuándo termina y cuántas han vencido', () => {
    expect(loanPreview(draft({ principalCents: 42900 }), '2026-12-09')).toEqual({
      endDate: '2027-04-05',
      totalCents: 45500,
      pastCount: 6,
      pendingCount: 4,
      pendingCents: 18200,
      interestCents: 2600,
    });
  });

  it('la cuota del mismo día de hoy ya ha vencido; sin importe financiado no hay intereses', () => {
    const preview = loanPreview(draft({ firstDueDate: '2026-12-09' }), '2026-12-09');
    expect(preview?.pastCount).toBe(1);
    expect(preview?.interestCents).toBeNull();
  });

  it('sin cuota, número de cuotas o fecha válidos no hay resumen', () => {
    expect(loanPreview(draft({ installmentCents: 0 }), '2026-12-09')).toBeNull();
    expect(loanPreview(draft({ installmentsTotal: 0 }), '2026-12-09')).toBeNull();
    expect(loanPreview(draft({ firstDueDate: '' }), '2026-12-09')).toBeNull();
  });
});
