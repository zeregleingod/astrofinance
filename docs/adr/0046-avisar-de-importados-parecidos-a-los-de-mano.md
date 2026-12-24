# ADR-0046: Avisar de los importados que se parecen a uno a mano

- **Estado:** aceptado
- **Fecha:** 2026-12-24

## Contexto

Un movimiento añadido a mano no tiene la huella del banco (ADR-0045). Si después llega en un
extracto o en el libro de gastos, sale como nuevo y se guarda dos veces.

## Decisión

- Al revisar el fichero se compara cada movimiento que aún no está guardado con los añadidos a mano
  en la cuenta de destino. **Se parecen si tienen el mismo importe, al céntimo y con su signo, y como
  mucho cinco días de diferencia**: el banco apunta algunos pagos días después. El concepto no
  cuenta, porque el del banco casi nunca es el que escribe el usuario.
- Cada uno a mano se empareja con uno solo del fichero, el de fecha más próxima. Con dos pagos
  iguales y uno apuntado, solo se avisa de uno.
- **Se avisa y no se descarta nada.** La fila lleva el estado «¿Repetido?» y dice a cuál se parece;
  arriba se cuentan los que quedan. El usuario desmarca «Guardar» si es el mismo. Descartarlo solo
  podría perder un pago de verdad sin que nadie se diera cuenta.
- En el libro, el aviso aparece también al completar una fecha que faltaba, y el filtro de los que
  hay que revisar incluye los parecidos.

## Consecuencias

- Al desmarcar el del banco se conserva el que se apuntó a mano, con su categoría y sus notas, pero
  sin la huella: si se vuelve a importar el mismo fichero, se avisa otra vez.
- No se detecta si el importe apuntado no es exacto o si pasan más de cinco días.
- Solo se compara al importar: añadir a mano algo que ya vino en un extracto no avisa.
