# ADR-0041: Alta y edición de financiaciones

- **Estado:** aceptado
- **Fecha:** 2026-12-09

## Contexto

La pestaña Financiaciones (ADR-0040) solo enseñaba las financiaciones que ya estaban en la BD.
Se pidió poder darlas de alta y, si alguna cuota no casa con un movimiento, buscarlo a mano para
cada mes. Se aprobó la maqueta del diálogo en dos pasos antes de implementarlo.

## Decisión

- **Un diálogo en dos pasos** (`LoanDialog`), que se abre con «Añadir financiación» o con
  «Editar» en el menú de cada tarjeta:
  1. **Datos**: nombre, tipo, cuota mensual, número de cuotas y fecha de la primera. Debajo, un
     resumen que se calcula mientras se escribe: total, cuotas vencidas y pendientes, y un
     cuadrado por cuota (hasta 60). «Más detalles» guarda lo opcional: entidad, cuenta,
     categoría, capital e interés (para calcular los intereses) y si se comparte con alguien.
  2. **Cuotas ya pagadas**: solo si hay cuotas vencidas. Si no las hay, se guarda en el paso 1.
- **Cómo se busca el movimiento de cada cuota vencida** (`matchInstallments`):
  - un cargo de la cuenta con el **mismo importe**, **hasta 5 días** antes o después de la fecha;
  - es **encontrada** si su concepto tiene palabras de 4 letras o más que salen del nombre o de
    la entidad, o que se repiten en las ventanas de 2 cuotas o más;
  - si no, el cargo más cercano queda como **«¿Es este?»**, que hay que confirmar;
  - si no hay ninguno, **no encontrada**;
  - cada movimiento se usa una vez, y no se proponen los que ya pagan otra cuota o una
    suscripción.
- **Búsqueda a mano por cuota**: concepto, ±1 semana, ±1 mes o cualquier fecha, y «Solo» el
  importe de la cuota. Lo que ya está enlazado se ve, pero no se puede elegir. También se puede
  marcar la cuota como **«Pagada, pero no está en mis movimientos»** o **«Dejarla pendiente»**.
- **Al guardar**, lo que queda por confirmar se guarda como pendiente: no se enlaza nada que la
  persona no haya visto.
- **Migración 012**: `loan_installments.paid_off_book` (0/1), para las cuotas pagadas sin
  movimiento.
- **Una fila guardada del cuadro manda**: está pagada si tiene movimiento o `paid_off_book = 1`.
  Solo las cuotas sin fila se deducen como pagadas, si hay otra posterior que lo está. El diálogo
  guarda una fila por cada cuota vencida, también las pendientes, para que una pendiente no se
  dé por pagada.
- **Al editar** se conservan los enlaces de las cuotas que siguen existiendo. Si cambian la fecha
  o la cuota, se recalculan la fecha y el importe de las filas guardadas. Si se reducen las
  cuotas, se borran las que sobran.
- **Menú de cada tarjeta**:
  - Editar.
  - Terminar antes: pasa a `cancelado` y aparece en Terminadas.
  - Borrar: los movimientos no se tocan, solo pierden el enlace.
  - En Terminadas, «Volver a activar», si se terminó antes.
- **El nombre no se repite** entre financiaciones, terminadas incluidas. Si se repite, el error
  se ve en el campo del nombre.

## Consecuencias

- Las financiaciones dejan de depender de la demo o de una importación: se crean desde la app.
- Enlazar las cuotas al importar un extracto, y enlazar una cuota desde un movimiento, queda para
  una segunda fase.
- `paid_off_book` cuenta en lo pagado, pero no aparece en Movimientos: lo pagado de la
  financiación y lo gastado del mes pueden no coincidir. Es lo esperado, porque ese pago no está
  en el extracto.
