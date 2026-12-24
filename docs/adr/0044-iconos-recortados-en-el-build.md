# ADR-0044: Fuente de iconos recortada en el build de producción

- **Estado:** aceptado
- **Fecha:** 2026-12-11

## Contexto

`material-symbols` trae la fuente Outlined completa: unos 3 900 kB con más de 3 000 iconos, de
los que la app usa menos de doscientos. Era, con diferencia, el fichero más pesado del build, y lo
será más con la PWA (T9.1), que tiene que guardarlo entero para funcionar sin conexión en cada
instalación y en cada actualización. En desarrollo el tamaño no molesta, y recortar a mano
obligaría a mantener una lista cada vez que se añade un icono.

## Decisión

El script `build` ejecuta `tools/subset-icons.mjs` después de `ng build`, y el script recorta la
fuente **solo en `dist/`**. `ng serve` sigue usando la fuente completa.

- Busca en los `.js`, `.css` y `.html` del build los textos entre comillas que son una sola
  palabra. Así acaban en el JS compilado tanto los iconos de las plantillas como los que se eligen
  en TypeScript. HarfBuzz (`harfbuzzjs`) decide cuáles forman una ligadura de icono.
- Recorta la fuente con `subset-font` sin cierre de ligaduras: conserva las letras y el carácter
  de cada icono usado, y solo sobreviven las ligaduras de esos iconos.
- Fija los ejes FILL y GRAD en su valor por defecto mientras ningún estilo use
  `font-variation-settings`, y conserva `wght` y `opsz`.
- Comprueba la fuente recortada: cada icono encontrado sigue saliendo y los que no se usan, no. Si
  algo no cuadra, el build falla.
- El fichero conserva el nombre con el hash, así que el CSS que lo enlaza no cambia.

Resultado: de 3 909 kB a 63 kB (188 iconos).

## Consecuencias

- Las tres herramientas (`subset-font`, `harfbuzzjs` y `fontverter`) son dependencias de
  desarrollo y se ejecutan sin red durante el build: no cambian nada en tiempo de ejecución.
- Un nombre de icono armado por partes (`'arrow_' + direction`) no se encontraría. El e2e
  `e2e/icons.spec.ts` recorre la landing y todas las pantallas del menú con la demo, y falla si
  algún icono se ve como texto. Los nombres de icono se escriben siempre completos.
- Si algún día el usuario puede elegir cualquier icono (por ejemplo, para una categoría), habrá que
  dejar de recortar o limitar la elección a una lista fija.
