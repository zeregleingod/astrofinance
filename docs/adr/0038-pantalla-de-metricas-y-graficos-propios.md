# ADR-0038: Pantalla de métricas con gráficos SVG propios

- **Estado:** aceptado
- **Fecha:** 2026-12-09

## Contexto

Faltaba ver la evolución del año en gráficos (T8.1, T8.3): el Resumen mensual y el anual son
tablas. Se probaron cuatro maquetas (tendencia, columnas con balance, columnas apiladas por
categoría y mapa de calor) y se eligió la de tendencia, con una sección por categoría en el mismo
estilo.

El plan proponía Chart.js. Pero los gráficos que hacen falta son pocos y sencillos (líneas de doce
meses y minigráficos), la app es 100 % sin conexión, la plantilla no admite estilos en línea, los
colores tienen que seguir al modo oscuro con los tokens del tema, y hay que llegar a WCAG AA con
teclado y lector de pantalla. Con Chart.js se dibuja en `<canvas>`: los textos no se pueden
seleccionar, el tema hay que traducirlo a mano a su configuración, la accesibilidad hay que
construirla aparte y son unos 60–70 kB más.

## Decisión

Una pantalla **Métricas** (`/metricas?anio=AAAA`) y los gráficos hechos con **componentes SVG
propios** en `ui/charts/`, sin librería:

- **Arriba**, las tarjetas de Ingresos, Gastos, Ahorro y Balance (sin el ahorro apartado) del
  último mes con movimientos, con la diferencia frente al mes anterior (flecha, palabra para
  lectores de pantalla y verde o rojo según sea buena o mala) y un minigráfico del año.
- **Ingresos y gastos**: una línea por serie a lo largo de los doce meses.
- **Por categoría**: una tarjeta por categoría principal de gasto (Ingresos y Ahorro ya están
  arriba) y un gráfico con varias categorías a la vez. Al entrar se ven todas; se quitan y se
  ponen con las tarjetas, el menú «Añadir categoría» o la × de cada etiqueta. La elección no se
  guarda. Con una sola categoría, el gráfico añade la media del año y el área bajo la línea.
- Las cifras salen de la hoja anual (`buildYearMetrics` sobre `YearReport`): mismas reglas de
  signo y de traspasos; los meses sin movimientos quedan sin dato (`null`) y la línea se corta.

Cómo son los gráficos (skill de visualización de datos):

- Líneas de 2 px, guías finas, el cero marcado, eje con cifras redondas y abreviadas.
- Ingresos en el índigo de la marca y gastos en naranja (`--af-chart-income`,
  `--af-chart-expense`), comprobados para daltonismo en claro y en oscuro. Las categorías llevan
  su propio color; ningún texto va en el color de la serie.
- El nombre y el importe al final de cada línea; si chocan se separan con una guía hasta su línea.
  En pantallas estrechas solo quedan la leyenda y el recuadro.
- Al pasar el ratón, o con el foco y las flechas, un recuadro con el detalle del mes que también se
  anuncia en una región viva. Cada gráfico tiene su «Ver como tabla».
- Sin estilos en línea: un hexadecimal de categoría va como atributo SVG y un tono del tema como
  clase `af-tone-*` (`chart-color.ts`).

## Consecuencias

- Sin dependencias nuevas; la página se carga aparte (~10 kB comprimida).
- Los gráficos se ven igual que el resto de la app y cambian con el tema y el idioma sin más.
- Hay que mantener el código de los gráficos. Si algún día hacen falta muchos tipos distintos
  (barras apiladas, dispersión…), habrá que reconsiderar una librería.
- Pendiente: comparar con el año anterior (enero no tiene mes anterior con el que compararse) y
  elegir otro mes de referencia que no sea el último con movimientos.
