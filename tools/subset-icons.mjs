// Recorta la fuente de Material Symbols del build de producción a los iconos que usa la app.
//
// Se ejecuta después de `ng build` (script `build`); en desarrollo se sirve la fuente completa.
// Toca solo `dist/`: deja el fichero con el mismo nombre, así el CSS que lo enlaza no cambia.
//
// 1. Junta los textos entre comillas de los .js, .css y .html del build: así encuentra tanto los
//    iconos de las plantillas como los que se eligen en TypeScript (`icon: 'delete'`). Puede
//    quedar alguno de más; un nombre armado por partes (`'arrow_' + dir`) no se encontraría, y
//    los e2e lo verían como texto.
// 2. Se queda con las palabras que la fuente convierte en un icono (ligadura de un solo glifo).
// 3. Recorta la fuente sin cierre de ligaduras: solo sobreviven las de esos iconos.
// 4. Comprueba en la fuente recortada que cada icono sigue saliendo y que el resto ya no.
//
// Los ejes FILL y GRAD se fijan en su valor por defecto mientras ningún estilo use
// `font-variation-settings`; wght y opsz se conservan.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';
import fontverter from 'fontverter';
import * as hb from 'harfbuzzjs';
import subsetFont from 'subset-font';

const ROOT = resolve('dist/astrofinance/browser');
const FONT_FILE = /^material-symbols-outlined-[\w-]+\.woff2$/;
const SCANNED = new Set(['.js', '.mjs', '.css', '.html']);
/** Zona de uso privado: ahí tiene la fuente un carácter por icono. */
const PUA_START = 0xe000;

async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
}

/** Fuente de HarfBuzz para dar forma al texto, y el carácter de cada glifo de icono. */
async function openFont(woff2) {
  const ttf = await fontverter.convert(woff2, 'truetype');
  const face = new hb.Face(new hb.Blob(ttf));
  const font = new hb.Font(face);
  const iconChar = new Map();
  for (const unicode of face.collectUnicodes()) {
    if (unicode < PUA_START) continue;
    const glyph = font.nominalGlyph(unicode);
    if (glyph !== undefined && !iconChar.has(glyph)) iconChar.set(glyph, unicode);
  }
  return { face, font, iconChar };
}

/** El glifo de icono en el que se convierte `word`, o `undefined` si no es un icono. */
function iconGlyph(font, iconChar, word) {
  const buffer = new hb.Buffer();
  buffer.addText(word);
  buffer.guessSegmentProperties();
  hb.shape(font, buffer);
  const glyphs = buffer.getGlyphInfos();
  const glyph = glyphs.length === 1 ? glyphs[0]?.codepoint : undefined;
  return glyph !== undefined && iconChar.has(glyph) ? glyph : undefined;
}

const files = await listFiles(ROOT).catch(() => []);
const fontPaths = files.filter((f) => FONT_FILE.test(f.split(/[\\/]/).pop() ?? ''));
if (fontPaths.length !== 1) {
  console.error(
    `subset-icons: se esperaba una fuente de Material Symbols en ${relative('.', ROOT)} y hay ` +
      `${fontPaths.length}. ¿Se ha hecho el build?`,
  );
  process.exit(1);
}
const fontPath = fontPaths[0];

let code = '';
for (const file of files) {
  if (SCANNED.has(extname(file))) code += (await readFile(file, 'utf8')) + '\n';
}
// Solo los textos entre comillas que son una palabra: así acaban en el JS compilado los nombres de
// icono, tanto los de las plantillas (`ɵɵtext(1, " delete ")`, `["fontIcon", "add"]`) como los de
// TypeScript. Los identificadores del código minificado (`filter`, `map`…) quedan fuera.
const words = new Set(
  [...code.matchAll(/["'`]\s*([a-z0-9_]{2,})\s*["'`]/g)].map((match) => match[1]),
);

const original = await readFile(fontPath);
const full = await openFont(original);
const icons = [...words].filter((w) => iconGlyph(full.font, full.iconChar, w) !== undefined);
if (icons.length === 0) {
  console.error('subset-icons: no se ha encontrado ningún icono en el build.');
  process.exit(1);
}

// Las letras para escribir los nombres (entrada de la ligadura) y el carácter de cada icono.
const chars = new Set(icons.join(''));
for (const name of icons) {
  chars.add(String.fromCodePoint(full.iconChar.get(iconGlyph(full.font, full.iconChar, name))));
}

const axes = full.face.getAxisInfos();
const usesVariations = /font-variation-settings|fontVariationSettings/.test(code);
const variationAxes = usesVariations
  ? undefined
  : Object.fromEntries(
      ['FILL', 'GRAD'].filter((tag) => axes[tag]).map((tag) => [tag, axes[tag].default]),
    );

const subset = await subsetFont(original, [...chars].join(''), {
  targetFormat: 'woff2',
  noLayoutClosure: true,
  variationAxes,
});

// Cada icono sigue saliendo y uno que no se usa ya no.
const check = await openFont(subset);
const missing = icons.filter((name) => iconGlyph(check.font, check.iconChar, name) === undefined);
const unused = ['bug_report', 'rocket_launch', 'pets'].filter((n) => !icons.includes(n));
const leaked = unused.filter((name) => iconGlyph(check.font, check.iconChar, name) !== undefined);
if (missing.length > 0 || leaked.length > 0) {
  console.error(
    `subset-icons: la fuente recortada no es correcta. Faltan: ${missing.join(', ') || '—'}. ` +
      `Sobran: ${leaked.join(', ') || '—'}.`,
  );
  process.exit(1);
}

await writeFile(fontPath, subset);
const kb = (bytes) => `${Math.round(bytes / 1024)} kB`;
console.log(
  `subset-icons: ${relative('.', fontPath)} ${kb(original.length)} → ${kb(subset.length)} ` +
    `(${icons.length} iconos${variationAxes ? ', FILL y GRAD fijos' : ''}).`,
);
