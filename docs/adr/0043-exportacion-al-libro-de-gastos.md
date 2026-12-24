# ADR-0043: Exportación al libro de gastos en Excel

- **Estado:** aceptado
- **Fecha:** 2026-12-11

## Contexto

El libro de gastos en Excel se puede importar (ADR-0037). Se quiere el paso inverso: sacar los
movimientos de la app con la misma forma que el libro original, para seguir usándolo, enseñarlo
o archivarlo.

## Decisión

- **Dónde.** Botón «Exportar a Excel» en el Resumen anual: exporta el año y la cuenta que se
  están viendo (ADR-0035).
- **Forma.** La del libro original: una hoja de resumen con el año por nombre, una hoja por mes
  de enero al último mes con movimientos (de la más reciente a la más antigua) y una
  `Plantilla`. Cada hoja de mes tiene el título en `B2`, las cabeceras de los paneles en `B4`
  (`INGRESSOS`) y `G4` (`VARIABLES`) y dos paneles de etiqueta, fecha, descripción e importe
  (B–E y G–J). Fechas `dd/mm/yyyy`, importes `#,##0.00 €`.
- **Secciones y bloques.** Cada categoría principal es una sección (en mayúsculas) y cada
  subcategoría un bloque; solo salen las que tienen movimientos ese año, y todas las hojas de mes
  tienen los mismos bloques (los vacíos, con una fila a cero). La principal que se llama
  «Variables» en algún idioma va en el panel derecho; las demás en el izquierdo, los ingresos
  primero bajo la cabecera del panel. Lo que no tiene categoría, o tiene una que ya no existe, va
  en una sección «Sense categoria» / «Sin categoría» al final.
- **Subtotales y resumen con fórmulas.** Cada bloque cierra con un `SUM` de sus filas; el
  resumen tiene una fila por bloque con una fórmula al subtotal de cada mes, el total del año y
  una fila de `TOTAL`. Cada fórmula lleva su resultado, para verse sin recalcular.
- **Divisiones y devoluciones.** Cada parte de un movimiento dividido va en su bloque y lo que
  queda sin dividir en el del movimiento (ADR-0019). Lo que un ingreso devuelve de un gasto
  (ADR-0021) se escribe justo debajo del gasto, en su bloque y en su mes, como en el libro, y no
  cuenta en el ingreso. Para eso las devoluciones de `TransactionRow` dicen con qué submovimiento
  del ingreso se devuelve (`splitId`).
- **Fecha de cada fila.** La original del movimiento; la hoja es la del mes al que se imputa.
- **Idioma.** Catalán si la interfaz está en catalán y, si no, castellano: los dos que sabe leer
  el importador. En castellano la cabecera del panel izquierdo es `INGRESOS`, que el lector
  acepta ahora también.
- **Fichero `.xlsx`**, no `.xls`: SheetJS no escribe fórmulas en BIFF8. Lo escribe el worker de
  hojas de cálculo (el mismo que lee extractos); el contenido de cada celda lo decide el dominio
  (`domain/imports/ledger/ledger-book.ts`). Nombre: `despesa_2026_<cuenta>.xlsx` o
  `gastos_2026_<cuenta>.xlsx`.
- **Inyección de fórmulas.** Solo llevan fórmula las celdas que pone el dominio. Los conceptos y
  demás textos van como celdas de texto del `.xlsx`, que Excel no evalúa aunque empiecen por `=`,
  `+`, `-` o `@`; no se les añade nada delante, así el libro se vuelve a importar igual.

## Consecuencias

- Exportar e importar el libro da los mismos movimientos, bloques e importes, sin descuadres, y
  las devoluciones se vuelven a proponer (probado con el lector de ADR-0037).
- Las notas, las personas con las que se comparte y el vínculo entre las dos patas de un
  traspaso no tienen sitio en el libro: no se exportan (cada pata sale como una fila más).
- Negrita, colores y celdas combinadas del libro original no se reproducen: la versión de SheetJS
  del proyecto no escribe estilos.
- Si se reimporta un libro exportado en la misma cuenta, la huella (hoja, fecha, importe y
  concepto) solo coincide con la de los movimientos que vinieron de un libro y no se han tocado:
  lo que vino de extractos saldría como nuevo.
