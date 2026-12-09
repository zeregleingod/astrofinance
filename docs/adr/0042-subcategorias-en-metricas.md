# ADR-0042: Gasto por subcategoría en Métricas

- **Estado:** aceptado
- **Fecha:** 2026-12-09

## Contexto

Métricas enseña el gasto de cada categoría principal: una tarjeta por categoría y un gráfico en
el que se ponen y se quitan (ADR-0038, ADR-0039). Se pidió otro bloque igual, pero de
subcategorías.

Hay dos problemas para hacerlo igual:

- Con la plantilla hay unas 24 subcategorías de gasto, y solo «Variables» tiene 10.
- La mayoría no tiene color propio y hereda el de su categoría, así que en un mismo gráfico no
  se distinguirían.

Se eligió ver las subcategorías de una categoría cada vez.

## Decisión

- **Un bloque «Por subcategoría»**, bajo «Por categoría». Arriba a la derecha tiene un selector
  «Categoría». Al entrar está elegida la primera categoría con gasto; la elegida se mantiene
  mientras exista, también al cambiar de año.
- **El mismo componente para los dos bloques** (`SpendingBlock`): tarjetas que ponen y quitan,
  gráfico en líneas, apiladas o mapa de calor, desglose del mes, resaltado al pasar el ratón y
  tabla. Solo cambian los textos.
- **Cada bloque recuerda su propio tipo de gráfico y su escala del mapa de calor**
  (`subcategories` y `subHeatScale` en `astrofinance.metricas.graficos`).
- **Colores de las subcategorías**:
  - No se usa el color de la subcategoría. Las 6 de más gasto en el año llevan los 6 colores de
    la paleta, de mayor a menor gasto.
  - Las demás van en gris y empiezan fuera del gráfico. Se pueden añadir desde su tarjeta o
    desde «Añadir subcategoría».
  - El color no cambia al poner o quitar subcategorías del gráfico.
- **Lo puesto en la categoría principal sin subcategoría** cuenta como una subcategoría más,
  «Sin subcategoría».
- **La parte de cada subcategoría** («% del gasto») es del gasto total del mes, como en las
  categorías.

## Consecuencias

- Una subcategoría puede cambiar de color de un año a otro si cambia su puesto en el gasto.
- Con más de 6 subcategorías en el gráfico, las grises solo se distinguen por su nombre: en la
  etiqueta del final de la línea, en la leyenda, en el recuadro al pasar el ratón y en la tabla.
- `fill` (rellenar las llaves de un texto) pasa de los pagos fijos a `ui/format/fill-text`, para
  usarlo en las dos páginas.
