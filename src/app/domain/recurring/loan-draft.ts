import { isIsoDate } from '../dates/period';
import { addMonths } from './calendar';
import type { InstallmentDue, PaymentCandidate } from './installment-match';
import type { LoanKind, LoanStatus } from './loans';

/*
 * Alta y edición de una financiación (ADR-0041): lo que se escribe en el formulario, su
 * validación y el resumen que se enseña mientras se rellena.
 */

export const LOAN_NAME_MAX = 80;
export const LOAN_LENDER_MAX = 80;
export const PERSON_NAME_MAX = 60;
export const LOAN_INSTALLMENTS_MAX = 600;
/** El TIN se guarda en puntos básicos: 100 % = 10 000. */
export const LOAN_RATE_MAX_BP = 10_000;

export interface LoanDraft {
  readonly name: string;
  readonly kind: LoanKind;
  readonly lender: string | null;
  readonly accountId: number;
  readonly categoryId: number | null;
  readonly installmentCents: number;
  readonly installmentsTotal: number;
  readonly firstDueDate: string;
  readonly principalCents: number | null;
  readonly annualRateBp: number | null;
  /** Con quién se comparte: una persona que ya existe o el nombre de una nueva. */
  readonly sharedPersonId: number | null;
  readonly sharedPersonName: string | null;
  /** Lo que paga esa persona de cada cuota. */
  readonly sharedCents: number | null;
}

export type LoanDraftField =
  | 'name'
  | 'lender'
  | 'installmentCents'
  | 'installmentsTotal'
  | 'firstDueDate'
  | 'principalCents'
  | 'annualRateBp'
  | 'sharedPerson'
  | 'sharedCents';

export type LoanDraftError = 'required' | 'tooLong' | 'positive' | 'range' | 'date' | 'tooBig';

export type LoanDraftErrors = Partial<Record<LoanDraftField, LoanDraftError>>;

export function validateLoanDraft(draft: LoanDraft): LoanDraftErrors {
  const errors: LoanDraftErrors = {};
  const name = draft.name.trim();
  if (name === '') errors.name = 'required';
  else if (name.length > LOAN_NAME_MAX) errors.name = 'tooLong';
  if ((draft.lender ?? '').trim().length > LOAN_LENDER_MAX) errors.lender = 'tooLong';
  if (!isPositiveCents(draft.installmentCents)) errors.installmentCents = 'positive';
  if (!isInstallmentCount(draft.installmentsTotal)) errors.installmentsTotal = 'range';
  if (!isIsoDate(draft.firstDueDate)) errors.firstDueDate = 'date';
  if (draft.principalCents !== null && !isPositiveCents(draft.principalCents)) {
    errors.principalCents = 'positive';
  }
  if (
    draft.annualRateBp !== null &&
    !(
      Number.isSafeInteger(draft.annualRateBp) &&
      draft.annualRateBp >= 0 &&
      draft.annualRateBp <= LOAN_RATE_MAX_BP
    )
  ) {
    errors.annualRateBp = 'range';
  }
  const person = (draft.sharedPersonName ?? '').trim();
  const hasPerson = draft.sharedPersonId !== null || person !== '';
  if (person.length > PERSON_NAME_MAX) errors.sharedPerson = 'tooLong';
  if (draft.sharedCents !== null && !hasPerson) errors.sharedPerson = 'required';
  if (hasPerson) {
    if (draft.sharedCents === null || !isPositiveCents(draft.sharedCents)) {
      errors.sharedCents = 'positive';
    } else if (
      isPositiveCents(draft.installmentCents) &&
      draft.sharedCents > draft.installmentCents
    ) {
      errors.sharedCents = 'tooBig';
    }
  }
  return errors;
}

/** Las fechas de las cuotas: el mismo día de cada mes, o el último si el mes es más corto. */
export function dueDates(firstDueDate: string, count: number): string[] {
  return Array.from({ length: count }, (_, k) => addMonths(firstDueDate, k));
}

export interface LoanPreview {
  readonly endDate: string;
  readonly totalCents: number;
  /** Cuotas con fecha de hoy o anterior. */
  readonly pastCount: number;
  readonly pendingCount: number;
  readonly pendingCents: number;
  /** Lo que se paga de más sobre lo financiado; `null` si no se sabe lo financiado. */
  readonly interestCents: number | null;
}

/** El resumen del formulario; `null` mientras falten la cuota, el número o la fecha. */
export function loanPreview(draft: LoanDraft, today: string): LoanPreview | null {
  const { installmentCents: cents, installmentsTotal: count, firstDueDate } = draft;
  if (!isPositiveCents(cents) || !isInstallmentCount(count) || !isIsoDate(firstDueDate)) {
    return null;
  }
  const dates = dueDates(firstDueDate, count);
  const pastCount = dates.filter((d) => d <= today).length;
  const totalCents = cents * count;
  return {
    endDate: dates.at(-1) ?? firstDueDate,
    totalCents,
    pastCount,
    pendingCount: count - pastCount,
    pendingCents: cents * (count - pastCount),
    interestCents:
      draft.principalCents !== null && isPositiveCents(draft.principalCents)
        ? Math.max(totalCents - draft.principalCents, 0)
        : null,
  };
}

function isPositiveCents(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function isInstallmentCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1 && value <= LOAN_INSTALLMENTS_MAX;
}

/** Qué se hace con una cuota vencida al guardar (paso 2 del diálogo). */
export interface InstallmentDecision {
  readonly number: number;
  /** El movimiento que la paga; `null` si no tiene. */
  readonly transactionId: number | null;
  /** Pagada aunque su movimiento no esté en la app. */
  readonly paidOffBook: boolean;
}

export interface LoanSave {
  /** `null` al dar de alta. */
  readonly id: number | null;
  readonly draft: LoanDraft;
  readonly installments: readonly InstallmentDecision[];
}

export type LoanSaveResult =
  { readonly ok: true; readonly id: number } | { readonly ok: false; readonly error: 'nameTaken' };

/** Una cuota guardada, con el movimiento que la paga, para editar la financiación. */
export interface StoredDecision {
  readonly number: number;
  readonly transaction: PaymentCandidate | null;
  readonly paidOffBook: boolean;
}

/** Una financiación tal como se edita. */
export interface LoanDetail {
  readonly id: number;
  readonly status: LoanStatus;
  readonly draft: LoanDraft;
  readonly installments: readonly StoredDecision[];
}

/** Búsqueda a mano del movimiento de una cuota. */
export interface CandidateSearch {
  readonly accountId: number;
  /** La financiación que se edita: sus propios enlaces no cuentan como ocupados. */
  readonly loanId: number | null;
  /** Entre estas fechas (incluidas); `null` en las dos para cualquier fecha. */
  readonly from: string | null;
  readonly to: string | null;
  /** Solo este importe; `null` para cualquiera. */
  readonly cents: number | null;
  readonly query: string;
}

/** Lo que el worker busca solo para las cuotas vencidas al guardar. */
export interface MatchRequest {
  readonly accountId: number;
  readonly loanId: number | null;
  readonly cents: number;
  readonly dues: readonly InstallmentDue[];
  /** El nombre y la entidad: hacen fiable un concepto que los lleve. */
  readonly hints: readonly (string | null)[];
}

export interface Person {
  readonly id: number;
  readonly name: string;
}
