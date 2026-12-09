# ADR-0037: Importación del libro de gastos en Excel

- **Estado:** aceptado
- **Fecha:** 2026-11-11

## Contexto

Antes de la app, las cuentas se llevaban en un libro de Excel anual con una hoja por mes (`Gener`,
`Febrer`…), una hoja de resumen y una `Plantilla`. Cada hoja tiene dos paneles lado a lado
(etiqueta, fecha, descripción e importe) con secciones en mayúsculas (`INGRESSOS`, `ESTALVI`,
`VARIABLES`…), bloques que son la categoría (`Hogar`, `Rebut Llum`…) y una fila de subtotal al
final de cada bloque. Las devoluciones de la otra persona (`Part Proporcional …`, `Bizum - Recibido
…`) van justo debajo del gasto que devuelven, y las que llegan el mes siguiente se apuntan en la
hoja del mes del gasto.

Se quieren pasar esos años a movimientos ya categorizados. El contrato `BankProfile` no encaja: lee
una sola hoja, espera una lista plana con saldos y deja la categoría a las reglas, mientras que
aquí hay varias hojas, no hay saldos y la categoría la da la posición de la fila.

## Decisión

- **Flujo paralelo al de los extractos, con el mismo final.** El libro se sube en la misma página
  de importar y a la cuenta elegida antes del fichero (ADR-0035). Se reconoce por su contenido
  (hojas con nombre de mes y las cabeceras `INGRESSOS` y `VARIABLES`). Tiene su propio lector de
  dominio (`domain/imports/ledger/`), un paso para asociar cada bloque a una categoría y su
  revisión; al confirmar genera un `ImportBatchInput` corriente con el perfil `libro-excel`, así
  que se guarda, se lista y se podrá revertir como cualquier lote.
- **Lectura.** El worker lee todas las hojas, ancladas en `A1`, sin fórmulas. Los paneles se
  localizan por las cabeceras `INGRESSOS` y `VARIABLES`. Se descartan las filas a cero, las de
  plantilla vacías, las filas de subtotal y lo que queda fuera de los paneles. El año sale de la
  hoja de resumen (`2026`) o, si no hay, del nombre del fichero.
- **Validación con los subtotales.** Cada subtotal se compara con la suma de las filas desde el
  subtotal anterior o el inicio de la sección (en `ESTALVI` el subtotal es de toda la sección). Un
  descuadre no impide importar: se avisa con la hoja y la celda.
- **Importes.** Los medios céntimos de los gastos partidos (`12,275`) se redondean alejándose del
  cero, como los muestra Excel, y se marcan.
- **Fechas.** Se marcan, sin impedir importar: las corregidas (`03/04/206` → año del libro,
  `31/04/2026` → último día del mes), las heredadas de la fila anterior del bloque y las que caen
  a más de un mes de la hoja. Si la fecha cae fuera del mes de la hoja, el movimiento se imputa a
  ese mes con `booked_date` (el primer o el último día).
- **Lo que falta se rellena en la revisión.** No se inventan fechas: una fila con importe y sin
  fecha legible, o con el `Data` de la plantilla, llega sin fecha y no se puede guardar hasta que
  el usuario la escribe. Se propone el día que ese movimiento (mismo bloque y concepto, sin contar
  cifras como `19/24`) tiene más a menudo en los demás meses. Las filas de plantilla a cero se
  ignoran.
- **Devoluciones.** Un importe positivo en un bloque de gasto se propone como devolución del gasto
  anterior más cercano del mismo bloque que aún pueda cubrirla; al confirmar se vincula
  (ADR-0021). En `INGRESSOS` y `ESTALVI` no se proponen.
- **Duplicados.** La huella se calcula sobre el perfil, la hoja, la fecha, el importe y el concepto
  originales, sin la celda: al volver a subir el libro con un mes más solo entra lo nuevo.

## Consecuencias

- Si se corrige a mano una fila ya importada en el Excel, su huella cambia y al reimportar sale
  como nueva.
- La huella no comparte formato con la de los extractos: si de un mes se importa el libro y el
  extracto del banco, se duplica. Hay que elegir uno por mes.
- Sin fórmulas no se puede explicar un descuadre (un `SUM` que se deja una fila); solo avisarlo.
- La importación (`pages/import/ledger-review`) va en dos pasos:
  1. **Categorías.** Cada bloque va a una subcategoría existente, se crea o se queda sin
     categoría. Se propone la elegida la última vez (`settings`, clave `libro.categorias`) o la
     que se llama igual en cualquier idioma (nombre de origen o traducciones, sin tildes ni
     mayúsculas: «Roba» es Ropa). **Solo se crean subcategorías: las categorías principales no
     se crean nunca desde la importación.** Cada sección va a la principal que se llama igual o,
     si no hay, a la de sus bloques ya emparejados; si tampoco, queda sin elegir y, mientras
     tenga bloques que crear, no se puede seguir hasta escoger una principal existente. Antes de
     seguir se avisa de lo que se creará y de que el nombre irá en el idioma del libro (`ca` o
     `es`, por los nombres de las hojas; ADR-0030). El nombre se propone a partir del libro (lo
     escrito en mayúsculas pasa a nombre normal) y se puede cambiar; no se sigue mientras alguno
     esté vacío, pase de 60 caracteres o se repita en su principal, con lo que ya existe (en
     cualquier idioma) o con otra nueva. El tipo de la subcategoría sale de la sección
     (ingresos, ahorro) o, si no, del más común en su principal.
  2. **Movimientos**, ya cada uno en la categoría de su bloque: filtro por mes y por «solo lo
     que hay que revisar», fecha editable con el botón «Usar dd/mm/aaaa» cuando hay fecha
     habitual, avisos de cada fila y el gasto que devuelve.
- Las subcategorías se crean al pasar al segundo paso, no al guardar: si se cancela después, se
  quedan (y la próxima vez se proponen por su nombre).
- `ImportRowInput` gana `bookedDate` y `refundOf` (posición del gasto en el lote); los extractos
  los dejan a `null`. Al confirmar, las devoluciones se vinculan por lo que cabe en el gasto.
- El importe no se edita en la revisión del libro: si está mal, se corrige luego en Movimientos.
