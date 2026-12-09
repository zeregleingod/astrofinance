# ADR-0040: Pantalla de suscripciones y financiaciones

- **Estado:** aceptado
- **Fecha:** 2026-12-09

## Contexto

La BD ya guardaba los pagos que se repiten (`recurring_series` y sus cobros en
`recurring_occurrences`) y las financiaciones (`loans` y su cuadro en `loan_installments`), pero
ninguna pantalla los enseñaba. Se pidió ver cuántas suscripciones hay activas, cómo evoluciona lo
que se paga, si alguna ha subido o bajado de precio, y de cada financiación las cuotas pagadas y
las que quedan hasta terminar. Se aprobó la maqueta con dos pestañas.

## Decisión

- **Una página, `/suscripciones`**, con el título «Suscripciones y financiaciones». En el menú se
  llama **«Pagos fijos»**, porque el título no cabe: las rutas admiten `data.navLabel`, un nombre
  más corto para el menú. Va tras el Resumen anual.
- **Cuatro cifras arriba**: pagos fijos activos, lo que cuestan al mes (y al año), financiaciones
  activas con su cuota del mes (y tu parte si se comparten) y lo pendiente de pagar.
- **Dos pestañas** (`mat-tab-nav-bar`), con la elegida en la URL (`?pestana=financiaciones`).
- **Suscripciones**:
  - aviso con los cambios de precio del año;
  - las sugerencias del detector, con «Sí, añadirla» (pasa a confirmada) o «No lo es» (pasa a
    descartada, que ya no se lee);
  - lo pagado cada mes en columnas apiladas, solo suscripciones o todos los pagos fijos;
  - dos listas, **Suscripciones** y **Otros pagos fijos** (seguros, impuestos…). Cada fila tiene
    un minigráfico del precio en escalones, el importe con «▲ Subió» o «▼ Bajó» si cambió en los
    últimos trece meses, el próximo cobro y lo pagado en el año. Se despliega con el historial de
    precio y los últimos cobros;
  - las finalizadas, plegadas.
- **Financiaciones**:
  - la cuota mensual del año de hoy y el siguiente en columnas apiladas: lo que está sin pagar,
    más claro, y la bajada rotulada cuando termina alguna; total o solo tu parte;
  - una tarjeta por financiación activa (de la que termina antes a la que termina después) con
    las cuotas pagadas (un cuadrado por cuota hasta 36; si no, una barra), pagado, pendiente,
    fecha de fin, la próxima cuota resaltada si vence en siete días y el cuadro de cuotas;
  - las terminadas, plegadas.
- **Suscripción o recibo**: la migración 011 añade `recurring_series.kind`
  (`suscripcion` | `recibo`). Las series dadas de alta a mano eran los previstos declarados (IBI,
  seguros) y pasan a recibos; las detectadas, a suscripciones.
- **El cuadro de cuotas se deduce**: de `loan_installments` solo hace falta guardar las cuotas con
  algo propio (su movimiento o un importe o fecha distintos); las demás salen de la cuota y la
  fecha de la primera, mes a mes. Una cuota está pagada si tiene movimiento **o si lo tiene una
  posterior**: así una financiación dada de alta a medias, o la hipoteca de la demo, que empieza en
  2021, cuenta bien lo ya pagado. Una financiación terminada o cancelada no está activa.
- **De qué cuenta**: una serie o una financiación es de la cuenta que tiene asignada o, si no
  tiene ninguna, de la de sus movimientos enlazados (ADR-0035).
- **Lo que depende de hoy** (próximo cobro, «dentro de 9 meses», el año de las cifras) lee la fecha
  de `TODAY` (`services/period/today.ts`), que los tests fijan.
- **Paleta categórica** propia, en orden fijo y validada con el validador de dataviz en claro y
  oscuro (`--af-chart-series-1…6` y el gris `--af-chart-other`, como tonos `series-n` y `other`).
  Cada suscripción o financiación lleva el color de su orden de alta, no el de su puesto en la
  lista; a partir de la séptima van en gris, juntas. El contraste no llega a 3:1 en todos los
  pares: por eso siempre hay leyenda y «Ver como tabla».
- **Gráficos reutilizados**: el de columnas (ADR-0039) admite ahora cualquier número de meses
  (los nombres que no caben se saltan), tramos previstos (`pending`), cifras sobre las columnas
  (`labels`) y grupos de meses con su año (`groups`). Nuevo `app-price-chart` para el precio en
  escalones.
- **Demo**: Streaming Demo pasa a confirmada con sus cobros (sube en septiembre); nuevas «Fibra y
  móvil Demo» (baja en octubre), la sugerencia «Nube Demo» y la «Revista Demo» finalizada en abril;
  dos financiaciones desde octubre, Portátil (12 cuotas) y Móvil (24). Septiembre no cambia: sus
  cifras salen en la landing.

- **Resaltar una serie** (como en Métricas, ADR-0039): al pasar el ratón por la leyenda, por la
  fila de una suscripción o por la tarjeta de una financiación (o al llevarles el foco), su gráfico
  deja en gris las demás. Los pagos sin color propio resaltan «Otros pagos fijos».

## Consecuencias

- Es de solo lectura salvo las sugerencias: dar de alta y editar suscripciones y financiaciones
  (T7.5, T7.6) y el detector de suscripciones (T1.8, T7.2) quedan para después. La lectura ya
  admite cuadros parciales, así que el alta solo tendrá que guardar la financiación.
- Si una suscripción tiene un cobro sin importar, el próximo cobro puede quedar en el pasado: se
  enseña tal cual, sin «en N días».
