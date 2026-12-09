import { InjectionToken } from '@angular/core';

/**
 * El día de hoy (`AAAA-MM-DD`, hora local), para lo que depende de la fecha: el próximo cobro de
 * una suscripción o lo que falta para acabar una financiación (ADR-0040). Los tests lo fijan.
 */
export const TODAY = new InjectionToken<() => string>('today', {
  providedIn: 'root',
  factory: () => () => {
    const now = new Date();
    return [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0'),
    ].join('-');
  },
});
