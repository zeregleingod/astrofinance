import { validateLoanDraft } from '@domain/recurring/loan-draft';
import {
  NEW_PERSON,
  defaultCategory,
  draftOf,
  emptyModel,
  modelOf,
  type LoanModel,
} from './loan-form';

const model = (patch: Partial<LoanModel> = {}): LoanModel => ({
  ...emptyModel(1),
  name: 'Lavadora',
  quota: '45,50',
  count: '10',
  firstDueDate: '2026-07-05',
  ...patch,
});

describe('formulario de financiación', () => {
  it('lee los importes en céntimos y el TIN en puntos básicos', () => {
    const draft = draftOf(model({ principal: '429', rate: '3,25' }), 'financiacion', false);
    expect(draft).toMatchObject({
      installmentCents: 4550,
      installmentsTotal: 10,
      principalCents: 42900,
      annualRateBp: 325,
      sharedCents: null,
    });
    expect(validateLoanDraft(draft)).toEqual({});
  });

  it('lo que no se puede leer no pasa la validación', () => {
    const draft = draftOf(
      model({ quota: '45,5o', count: '10,5', principal: 'mucho' }),
      'financiacion',
      false,
    );
    expect(validateLoanDraft(draft)).toEqual({
      installmentCents: 'positive',
      installmentsTotal: 'range',
      principalCents: 'positive',
    });
  });

  it('compartida: pide la persona y su parte', () => {
    expect(validateLoanDraft(draftOf(model(), 'financiacion', true)).sharedPerson).toBe('required');
    const withNew = draftOf(
      model({ personId: NEW_PERSON, personName: 'Sam', part: '20' }),
      'financiacion',
      true,
    );
    expect(withNew).toMatchObject({
      sharedPersonId: null,
      sharedPersonName: 'Sam',
      sharedCents: 2000,
    });
    expect(draftOf(model({ personId: '1', part: '20' }), 'financiacion', true).sharedPersonId).toBe(
      1,
    );
  });

  it('lo guardado se vuelve a escribir igual', () => {
    const draft = draftOf(model({ principal: '429,00', rate: '3,25' }), 'prestamo', false);
    expect(draftOf(modelOf(draft), 'prestamo', false)).toEqual(draft);
  });

  it('propone la subcategoría de la plantilla según el tipo, en cualquier idioma', () => {
    const options = [
      { id: 1, label: 'Vivienda › Cuota hipoteca' },
      { id: 2, label: 'Loans and financing › Financing' },
    ];
    expect(defaultCategory(options, 'hipoteca')).toBe('1');
    expect(defaultCategory(options, 'financiacion')).toBe('2');
    expect(defaultCategory([], 'prestamo')).toBe('');
  });
});
