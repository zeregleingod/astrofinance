# ADR-0039: Varios tipos de gráfico en Métricas y tasa de ahorro del año

- **Estado:** aceptado
- **Fecha:** 2026-12-09

## Contexto

De las cuatro maquetas de Métricas (ADR-0038) se implementó la de tendencia, con líneas. Las
otras tres (columnas con balance, columnas apiladas por categoría y mapa de calor) responden a
preguntas que las líneas no dejan tan a la vista: qué meses se gastó más de lo que entró, en qué se
fue el dinero de un mes concreto y qué meses fueron raros en cada categoría. Se pidió poder ver
cada gráfico de una forma u otra, que la elección se recuerde, y añadir la tasa de ahorro del año
de la maqueta del mapa de calor.

## Decisión

- **Un selector en cada tarjeta** (`mat-button-toggle`, con icono y nombre) que cambia solo el
  dibujo. Los datos, la leyenda, las categorías elegidas y «Ver como tabla» no cambian:
  - **Ingresos y gastos:** Líneas (como hasta ahora), **Columnas** (las dos de cada mes una junto
    a otra) y **Balance** (ingresos menos gastos, sin el ahorro apartado: índigo por encima de
    cero y rojo por debajo, con la cifra del mejor y del peor mes escrita).
  - **Gasto por categoría:** Líneas, **Apiladas** (una columna por mes partida por las categorías
    del gráfico; al pulsar una, o con Intro, al lado sale su desglose de mayor a menor con la
    diferencia con el mes anterior) y **Mapa de calor** (una fila por categoría y un cuadro por
    mes en un solo tono; con la escala de cada fila o la misma para todas).
  - En pantallas estrechas, las opciones no elegidas enseñan solo el icono (con su nombre
    accesible).
- **Se recuerda en este navegador** (`localStorage`, `astrofinance.metricas.graficos`): solo el
  nombre de cada vista y la escala del mapa, sin datos financieros; lo que no tiene buena forma se
  descarta. Las categorías elegidas siguen sin recordarse (ADR-0038).
- **Tasa de ahorro del año**, entre las tarjetas del mes y el gráfico: lo apartado entre lo
  ingresado en los meses con movimientos (`savingsRate` en `domain/reports/year-metrics.ts`), con
  los dos importes y una barra. Sin ingresos no se enseña.
- **Gráficos SVG propios**, como los de líneas: `ui/charts/bar-chart.ts` (agrupadas, apiladas y
  balance) y `ui/charts/heat-map.ts`. Comparten con el de líneas el recuadro (`chart-tooltip.ts`),
  la medida del ancho (`chart-width.ts`) y el paso con el teclado (`stepMonth`). Columnas con el
  extremo del dato redondeado (4 px) y la base recta, 2 px de separación entre columnas y entre
  tramos apilados; el color sigue a la categoría, nunca a su puesto.
- **El mapa de calor** mide cada cuadro **desde cero** hasta lo más alto de su fila (o del mapa):
  así una cuota fija se ve pareja y no se exageran diferencias de céntimos. Los meses sin datos van
  rayados. Se recorre con las cuatro flechas y cada cuadro se anuncia.
- **Colores nuevos** (`styles.scss`), comprobados con el validador para daltonismo en claro y en
  oscuro: `--af-chart-negative` (`#d0473d` / `#eb6263`, frente al índigo de los positivos) y
  `--af-chart-heat` (`#c9581a` / `#f08a4b`, el tono del mapa).

- **Resaltar una categoría:** al pasar el ratón, o el foco, por su tarjeta o por su etiqueta del
  gráfico, el gráfico de categorías (en las tres vistas) pinta las demás de un gris sin tono
  (`--af-chart-dimmed`); al salir, todo vuelve a su color. Se cambia el color y no se usa
  `filter: grayscale()`, que Chromium no aplica igual en todos los elementos SVG. Los gráficos lo reciben por la entrada `highlight` (la
  `key` de la serie); solo resalta si la categoría está en el gráfico. La transición (150 ms) se
  quita con `prefers-reduced-motion`.

- **Métricas pasa a ser la primera opción del menú**, encima del Resumen mensual. La página de
  inicio (`/`) sigue siendo el Resumen mensual.

## Consecuencias

- Tres formas de ver cada tarjeta sin otra pantalla ni otra librería; todas con teclado, lector de
  pantalla y la tabla de siempre.
- El desglose de «Apiladas» empieza en el mes de referencia y vuelve a él al cambiar de año.
- Pendiente de T8.1: elegir otro mes de referencia distinto del último con movimientos.
