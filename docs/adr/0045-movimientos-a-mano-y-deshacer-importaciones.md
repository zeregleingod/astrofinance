# ADR-0045: Movimientos a mano, borrar y deshacer una importación

- **Estado:** aceptado
- **Fecha:** 2026-12-24

## Contexto

Los movimientos solo entraban importando un extracto: un pago en efectivo no se podía apuntar, uno
sobrante no se podía quitar y equivocarse de fichero o de cuenta no tenía arreglo. El esquema ya
distinguía el origen (`transactions.origin`) y preveía los lotes revertidos
(`import_batches.status = 'revertido'`).

## Decisión

- **Alta a mano** desde «Movimientos», en la cuenta elegida en el menú. El importe se escribe sin
  signo y se elige gasto o ingreso. La categoría se propone como al importar (ADR-0018) hasta que
  el usuario elige una, y se guarda de dónde sale. «Guardar y añadir otro» conserva el tipo y la
  fecha. Llevan la etiqueta «A mano».
- **Editar uno a mano** cambia también el importe y su fecha, que es una sola (`op_date`). El
  importe no se cambia si algo cuadra con él: submovimientos, devoluciones, gasto compartido,
  traspaso o cuota.
- **Borrar** cualquier movimiento, desde su diálogo de edición y con una confirmación que dice qué
  pasa con lo demás. Las claves ajenas borran sus submovimientos y sus vínculos y dejan pendiente
  su cuota; los movimientos vinculados se quedan. Con él se borra su huella: al reimportar el
  extracto sale como nuevo, y los que siguen guardados, como «Ya guardado».
- **Deshacer una importación** desde «Importar extracto › Importaciones anteriores», entera o nada.
  Antes se avisa de cuántos movimientos se han cambiado, cuántos están vinculados con otros de
  fuera y cuántas cuotas vuelven a estar pendientes. Las reglas y las categorías no se tocan. Queda
  en la lista como «Deshecha», sin fecha, así que no hace falta migración.
- **La cuenta** olvida el final del IBAN y el saldo inicial al deshacer su última importación:
  podían ser de otra. Una cuenta sin movimientos se puede eliminar aunque le queden importaciones
  deshechas o vaciadas, que se van con ella.
- **La demo** guarda sus movimientos como importados, para que no salgan todos como «A mano».

## Consecuencias

- Un movimiento apuntado a mano no tiene huella: si después llega en un extracto, se guarda otra
  vez y hay que borrar uno de los dos. Al importar se avisa de los que se parecen (ADR-0046).
- Borrar y deshacer no se pueden revertir; la copia de seguridad es la única vuelta atrás.
