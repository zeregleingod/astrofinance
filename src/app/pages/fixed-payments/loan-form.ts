import { centsToInput, parseCents } from '@domain/money/parse-cents';
import type { CategoryOption } from '@domain/imports/import-batch';
import type { LoanDraft } from '@domain/recurring/loan-draft';
import type { LoanKind } from '@domain/recurring/loans';

/*
 * El formulario del alta de una financiación (ADR-0041): lo escrito, como texto, y su paso a
 * `LoanDraft` (importes en céntimos, el TIN en puntos básicos).
 */

/** En el selector de persona: escribir una nueva. */
export const NEW_PERSON = 'nueva';

export interface LoanModel {
  name: string;
  quota: string;
  count: string;
  firstDueDate: string;
  lender: string;
  accountId: string;
  categoryId: string;
  principal: string;
  rate: string;
  personId: string;
  personName: string;
  part: string;
}

export function emptyModel(accountId: number | null): LoanModel {
  return {
    name: '',
    quota: '',
    count: '',
    firstDueDate: '',
    lender: '',
    accountId: accountId === null ? '' : String(accountId),
    categoryId: '',
    principal: '',
    rate: '',
    personId: '',
    personName: '',
    part: '',
  };
}

/** Lo guardado, como se escribe en el formulario. */
export function modelOf(draft: LoanDraft): LoanModel {
  return {
    name: draft.name,
    quota: centsToInput(draft.installmentCents),
    count: String(draft.installmentsTotal),
    firstDueDate: draft.firstDueDate,
    lender: draft.lender ?? '',
    accountId: String(draft.accountId),
    categoryId: draft.categoryId === null ? '' : String(draft.categoryId),
    principal: draft.principalCents === null ? '' : centsToInput(draft.principalCents),
    rate: draft.annualRateBp === null ? '' : centsToInput(draft.annualRateBp),
    personId: draft.sharedPersonId === null ? '' : String(draft.sharedPersonId),
    personName: '',
    part: draft.sharedCents === null ? '' : centsToInput(draft.sharedCents),
  };
}

/**
 * Lo escrito como financiación. Lo que no se puede leer queda como un valor no válido (0, NaN o
 * −1) para que la validación lo señale; lo opcional vacío, `null`.
 */
export function draftOf(model: LoanModel, kind: LoanKind, shared: boolean): LoanDraft {
  const optional = (text: string) => (text.trim() === '' ? null : (parseCents(text) ?? -1));
  const person = shared && model.personId !== '' && model.personId !== NEW_PERSON;
  return {
    name: model.name,
    kind,
    lender: model.lender.trim() === '' ? null : model.lender,
    accountId: Number(model.accountId),
    categoryId: model.categoryId === '' ? null : Number(model.categoryId),
    installmentCents: parseCents(model.quota) ?? 0,
    installmentsTotal: /^\d{1,4}$/.test(model.count.trim()) ? Number(model.count) : Number.NaN,
    firstDueDate: model.firstDueDate,
    principalCents: optional(model.principal),
    annualRateBp: optional(model.rate),
    sharedPersonId: person ? Number(model.personId) : null,
    sharedPersonName: shared && model.personId === NEW_PERSON ? model.personName : null,
    sharedCents: shared ? (optional(model.part) ?? -1) : null,
  };
}

/** Las subcategorías de la plantilla para las cuotas, en los tres idiomas (ADR-0028). */
const DEFAULT_CATEGORY: Readonly<Record<LoanKind, readonly string[]>> = {
  hipoteca: ['Cuota hipoteca', 'Quota de la hipoteca', 'Mortgage payment'],
  prestamo: ['Financiaciones', 'Finançaments', 'Financing'],
  financiacion: ['Financiaciones', 'Finançaments', 'Financing'],
  aplazamiento: ['Financiaciones', 'Finançaments', 'Financing'],
};

/** La categoría que se propone según el tipo, si la plantilla la tiene; si no, ninguna. */
export function defaultCategory(options: readonly CategoryOption[], kind: LoanKind): string {
  const names = DEFAULT_CATEGORY[kind];
  const found = options.find((o) => names.some((name) => o.label.endsWith(`› ${name}`)));
  return found ? String(found.id) : '';
}
