# Plan de implementación — Gestor financiero personal (100 % offline)

Stack: Angular 22 (standalone, zoneless, Signals) · TypeScript estricto · Angular Material · SQLite WASM oficial en Web Worker · OPFS · PWA · SheetJS · Vitest · Playwright.

---

## 0. Cómo usar este plan

Cada tarea sigue el ciclo **rojo → verde → refactor** y es lo bastante pequeña para un commit (o pocos).

- **Test primero**: qué prueba se escribe antes de la implementación (debe fallar).
- **Hecho cuando**: criterio verificable de finalización.
- Una tarea no se da por terminada si rompe lint, tipos o tests anteriores.

### Definition of Done global (aplica a todas las tareas)

- [ ] `tsc` en modo estricto sin errores; ESLint sin avisos.
- [ ] Tests unitarios verdes; cobertura de `domain/` ≥ 90 %.
- [ ] Ninguna petición de red en tiempo de ejecución (verificado en e2e, ver T9.4).
- [ ] Todo SQL parametrizado (nunca concatenar datos del usuario).
- [ ] Sin `any` implícito ni `innerHTML` con datos del usuario.
- [ ] Decisiones relevantes anotadas como ADR en `docs/adr/`.

### Supuestos (a revisar)

| Tema | Supuesto adoptado |
|---|---|
| Cifrado de datos | Decisión del usuario: v1 **sin cifrado en reposo** (todo local). La Fase 10 queda como opcional; reconsiderar antes de añadir Google Drive o si el `.db` exportado se va a compartir. |
| Moneda / cuentas | EUR única; varias cuentas corrientes y de ahorro (huchas), con traspasos entre ellas (ADR-0005). |
| Modelo de datos | Sacado del Excel mensual actual: gastos compartidos con reembolsos enlazados, mes de imputación, préstamos con cuotas, presupuestos y cargos previstos (ADR-0005). |
| Formato Sabadell | Confirmado con dos muestras reales (`.xls` de mayo de 2025 y de enero de 2026, 65 movimientos); ver ADR-0007. Pendiente: muestra en CSV si se va a usar ese formato. |
| Versiones | Verificar compatibilidad real de Angular 22, Material y SW en T0.1. |

---

## Fase 0 — Fundaciones del proyecto

- [ ] **T0.1 Crear workspace Angular**: standalone, zoneless, SCSS, strict, Node LTS fijado (`.nvmrc`), gestor de paquetes fijado con lockfile.
  - Test primero: test de humo del componente raíz.
  - Hecho cuando: `ng build` y `ng test` pasan en limpio.
- [ ] **T0.2 Lint, formato y fronteras de capas**: ESLint + Prettier + reglas de límites (`domain` no importa Angular ni `data`; `workers` solo importan `domain`; `features` no importan `workers`).
  - Test primero: fichero de prueba que viola la regla y debe fallar el lint.
  - Hecho cuando: el lint rompe ante imports prohibidos.
- [ ] **T0.3 Vitest**: configuración, umbrales de cobertura por carpeta.
  - Hecho cuando: `npm test` ejecuta y reporta cobertura.
- [ ] **T0.4 Playwright**: proyectos Chromium, Firefox, WebKit y un perfil móvil; servidor de e2e contra el build de producción.
  - Test primero: e2e “la app carga y muestra el título”.
- [ ] **T0.5 Pipeline local/CI**: lint → unit → build → e2e → `npm audit` (fallo en vulnerabilidades altas).
- [ ] **T0.6 SheetJS desde la fuente oficial**: instalar desde `cdn.sheetjs.com` (el paquete `xlsx` del registro npm está desactualizado y arrastra vulnerabilidades conocidas), versión fijada, tarball vendorizado en el repo.
  - Hecho cuando: build reproducible sin acceso a red al CDN.
- [ ] **T0.7 Política de seguridad base**: CSP estricta (`default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self'`, `connect-src 'none'`, `object-src 'none'`), cabeceras documentadas para el hosting estático.
  - Test primero: e2e que lee la CSP efectiva y falla si aparece `unsafe-inline`/`unsafe-eval`.

---

## Fase 1 — Dominio puro (TypeScript sin Angular)

> Todo con TDD estricto. Sin dependencias de navegador, SQLite ni Angular.

- [ ] **T1.1 `Money`**: importes en céntimos (enteros), suma/resta/negación, parseo de `"1.234,56"` y `"-12,3"`, formateo es-ES. *(Hechos el formateo, `domain/money/format-cents.ts`, y el parseo, `domain/money/parse-cents.ts`; falta la aritmética.)*
  - Test primero: casos de redondeo, negativos, separadores, entrada inválida, desbordamiento.
  - Hecho cuando: ninguna operación usa `number` decimal.
- [ ] **T1.2 Modelos y invariantes**: `Transaction` (con `period` de imputación), `Category`, `Account` (corriente/ahorro), `Rule`, `RecurringSeries`, `Transfer`, `Person`, `SharedExpense` + `Reimbursement`, `Loan` + `LoanInstallment`, `Budget` con constructores/validadores (ver ADR-0005). `Category` tiene tipo `ingreso | gasto | neutra`: las neutras (p. ej. transferencias entre cuentas propias) no cuentan como ingreso ni gasto. Un importe positivo en una categoría de gasto (devolución/anulación) se resta del gasto.
- [ ] **T1.3 Normalizador de descripciones**: mayúsculas, quitar tildes, colapsar espacios; eliminar la tarjeta enmascarada (`5402XXXXXXXX6019`), identificadores variables de operación (p. ej. `P36E5ECBA5`), teléfonos, asteriscos y fechas incrustadas; separar el prefijo de operación (`COMPRA TARJ.`, `ANUL COMPRA TARJ.`, `ADEUDO RECIBO`, `ABONO TRANSFERENCIA`…) del comercio.
  - Test primero: tabla de entradas reales anonimizadas → salida esperada.
- [x] **T1.4 Hash de deduplicación** (`domain/imports/imported-statement.ts`, ADR-0007): determinista sobre (cuenta, fecha operativa, importe, concepto **original**, saldo posterior al movimiento, contador de repetición dentro del lote). Se usa el concepto original (con sus identificadores) y no el normalizado, para no fusionar movimientos distintos.
  - Test primero: dos movimientos idénticos legítimos el mismo día no deben colapsar; la reimportación del mismo fichero sí.
- [ ] **T1.5 Árbol de categorías**: padre/hijo, detección de ciclos, borrado con reasignación, profundidad máxima configurable (2 en v1, modelo genérico).
- [x] **T1.6 Motor de reglas** (`domain/rules/rule.ts`, ADR-0011): operadores `contiene`, `exacto`, `empieza`, `termina`, `regex` (validada y con límite de longitud), rango de importe, signo (ingreso/gasto); prioridad; primera coincidencia gana; modo **dry-run** que devuelve un diff (`movimiento → categoría propuesta`) sin aplicar.
  - Test primero: conflictos de prioridad, regla deshabilitada, no pisar clasificaciones manuales, regex inválida/patológica rechazada.
- [ ] **T1.7 Agregaciones de referencia**: totales por mes, categoría y subcategoría en memoria (oráculo para contrastar el SQL de T2.6).
- [ ] **T1.8 Detector de recurrencias y suscripciones**: agrupa por comercio normalizado, intervalos ≈ semanal/mensual/trimestral/anual, tolerancia de importe, puntuación de confianza. Ignora los pares compra + anulación que suman 0 (la muestra real incluye cargos de 1 € anulados al momento).
  - Test primero: suscripción mensual con subida de precio, cobro anual, comercio frecuente no recurrente (supermercado) → no detectado, huecos por mes sin cobro.
- [ ] **T1.9 Proyección**: próximos vencimientos esperados a partir de una serie confirmada.

---

## Fase 2 — Capa de datos (SQLite WASM + OPFS en Web Worker)

- [ ] **T2.1 Spike de viabilidad** (documentar en ADR): SQLite WASM oficial en Worker con BD en memoria + lectura/escritura de bytes en OPFS con `createSyncAccessHandle`; comprobar que **no** se necesitan cabeceras COOP/COEP.
  - Test primero: Vitest en modo navegador (Playwright provider): crear tabla, serializar, escribir en OPFS, recargar y deserializar.
  - Hecho cuando: funciona en Chromium, Firefox y WebKit.
- [x] **T2.2 RPC tipado main ↔ worker** (`worker/rpc/`, `services/rpc/rpc-client.ts`): IDs de petición, errores serializables, timeouts, cancelación; sin dependencias externas.
  - Test primero: con `MessageChannel` simulado (éxito, error, timeout, respuesta desordenada).
- [x] **T2.3 Ejecutor de migraciones** con `PRAGMA user_version` (`worker/db/migrate.ts`).
  - Test primero: BD vacía → última versión; idempotente; rechaza BD con versión **mayor** que la soportada; migración atómica (rollback si falla).
- [x] **T2.4 Esquema inicial (migración 001)** — modelo en **ADR-0005**, SQL en `worker/db/migrations/001-esquema-inicial.ts`: tablas `STRICT` `meta`, `settings`, `accounts` (corriente/ahorro, conjunta; solo últimos 4 dígitos del IBAN), `people`, `categories(parent_id)`, `rules`, `import_batches`, `transactions` (céntimos `INTEGER`, fecha ISO, fecha original `op_date` y fecha imputada `booked_date`, `period` generado a partir de la imputada, `category_source`, `dedupe_hash UNIQUE`), `transfers`, `shared_expenses`, `reimbursements` (+ vista `shared_expense_status`), `loans`, `loan_installments`, `recurring_series`, `recurring_occurrences`, `budgets`; triggers de signos y de no repartir de más; plantilla de categorías en `worker/db/seeds/category-template.ts`.
  - Test primero: violaciones de constraints deben fallar (importe no entero, FK rota, hash duplicado, fechas imposibles, reembolsos o traspasos incoherentes).
- [ ] **T2.5 Repositorios** (puertos en `domain/ports`, implementación en el worker): categorías, cuentas, movimientos, reglas, recurrentes, lotes.
  - Test primero: CRUD contra SQLite en memoria en Node; inyección SQL en campos de texto no tiene efecto.
- [ ] **T2.6 Consultas de agregación en SQL**: por mes, categoría, subcategoría y totales.
  - Test primero: mismo dataset que T1.7; resultados idénticos al oráculo.
- [ ] **T2.7 Copia de trabajo en memoria + contador de cambios**: cargar el último guardado válido desde OPFS; `dirty` derivado de cambios desde el último guardado.
- [ ] **T2.8 Guardado seguro**: doble ranura (A/B) con manifiesto (generación + checksum); escribir en la ranura inactiva, verificar y luego actualizar el manifiesto; `revision++` antes de serializar.
  - Test primero: fallo simulado a mitad de escritura → la carga siguiente recupera la generación anterior intacta; checksum corrupto → se descarta la ranura.
- [ ] **T2.9 Descartar cambios**: recarga desde el último guardado y limpia `dirty`.
- [ ] **T2.10 Instancia única por origen**: `navigator.locks` (Web Locks) para impedir dos pestañas con copias de trabajo divergentes.
  - Test primero (e2e): segunda pestaña muestra aviso y queda en solo lectura/bloqueada.
- [x] **T2.11 Importar `.db` externo** (`worker/db/backup.ts`, «Configuración › Copia de seguridad», ADR-0010): validar cabecera `SQLite format 3\0`, tamaño máximo, abrir en una BD **aislada**, `PRAGMA integrity_check`, `foreign_key_check`, tablas esperadas, `user_version` (migrar si es menor, rechazar si es mayor); reemplazar la copia de trabajo solo si todo pasa; comparar `db_uuid`/`revision` y avisar si el fichero es más antiguo o divergente. *(Hecho salvo la comparación de `db_uuid`/`revision`, que llegará con T2.8: hasta entonces `revision` no cambia. El esquema se exige idéntico al de la app, no solo las tablas.)*
  - Test primero: fichero no SQLite, truncado, con esquema ajeno, versión futura, versión antigua migrable, misma BD con `revision` menor.
- [x] **T2.12 Exportar `.db`**: descarga con nombre fechado; File System Access API con detección de características y *fallback* a descarga clásica (móvil/Safari/Firefox). *(Hecho: `services/files/file-saver.ts`.)*
- [ ] **T2.13 Persistencia de almacenamiento**: `navigator.storage.persist()` y estimación de cuota; estado expuesto a la UI.

---

## Fase 3 — Shell de la aplicación y estado

- [ ] **T3.1 Rutas lazy y layout Material** responsive (navegación lateral en escritorio, inferior en móvil), tema claro/oscuro, textos en español centralizados.
- [ ] **T3.2 `DbService` (fachada)**: signals de solo lectura `status`, `dirty`, `lastSavedAt`, `dataVersion`, `error`. *(Hechos `status`, `mode` (`demo` o `local`), `dataVersion` y `ready`; faltan `dirty`, `lastSavedAt` y `error`.)*
  - Test primero: transiciones de estado con un worker falso.
- [ ] **T3.3 Barra de persistencia global**: botones **Guardar** y **Descartar**, indicador de cambios sin guardar, `beforeunload` y *guard* de navegación cuando `dirty`. *(Hecho el `beforeunload` con cambios sin descargar y la salida con aviso, ADR-0031.)*
  - Test primero: componente + e2e (editar → recargar sin guardar → aviso).
- [ ] **T3.4 Primer arranque**: crear BD nueva (con plantilla opcional de categorías, `worker/db/seeds/category-template.ts`), cargar un `.db` existente o **probar la demo** (`/demo`, ADR-0006, ya disponible).
- [ ] **T3.5 Errores y notificaciones**: manejador global, `MatSnackBar`, sin volcar datos financieros a la consola.
- [ ] **T3.6 Patrón de lectura**: consultas con `resource()`/equivalente dependientes de `dataVersion`; escrituras mediante *use-cases* que incrementan `dataVersion` y marcan `dirty`.
- [x] **T3.7 Interfaz en varios idiomas** (ADR-0027): español (predeterminado), inglés y catalán, con un menú junto al modo oscuro que cambia todos los textos al momento, sin recargar, y se recuerda. Diccionarios en `ui/i18n/`; importes y fechas siguen a la española.

- [x] **T3.8 Landing de entrada** (ADR-0029): sin BD abierta se ve una landing (`pages/shell/landing-page`) con dos entradas, abrir el fichero `.db` del usuario o la demo, y un enlace para empezar sin datos. Al lado, el último mes de la demo dentro de la órbita del logo. La demo solo se abre desde ahí: se quitan la ruta `/demo` y su botón del menú; al salir de ella se vuelve a la landing.

---

## Fase 4 — Categorías y reglas

- [ ] **T4.1 CRUD de categorías y subcategorías** (árbol, color, tipo ingreso/gasto); al borrar, sus movimientos quedan sin categoría previa confirmación (ADR-0008). El tipo es de las subcategorías; las principales solo agrupan y tienen color (ADR-0009). *(Hecho en «Configuración › Categorías», `pages/categories`: alta, edición (nombre y color de las principales; nombre y tipo de las subcategorías), recuento de movimientos y borrado; reordenar las principales entre sí y las subcategorías dentro de su principal, arrastrando o con las flechas, y los resúmenes siguen ese orden (ADR-0014); falta mover una subcategoría a otra principal.)*
- [ ] **T4.2 CRUD de reglas**: ordenar por prioridad (arrastrar), activar/desactivar, **probar en vivo** con recuento y ejemplos de coincidencias. *(Hecho en «Configuración › Reglas de categoría», `pages/rules/category-rules-page`: alta, edición en la fila y borrado, con el recuento de movimientos que ha clasificado cada regla (ADR-0011); falta ordenar, activar/desactivar y probar en vivo.)*
- [x] **T4.3 Acción “Autoclasificar”**: dry-run → diálogo con diff agrupado por categoría → **confirmar** → aplicar en una única transacción; por defecto no sobrescribe clasificaciones manuales. *(Hecho como «Aplicar a movimientos existentes»: los cambios se enseñan en una tabla en la propia página, uno por movimiento, y nunca se pisan las clasificaciones manuales.)*
  - Test primero (e2e): crear regla → autoclasificar → cancelar (sin cambios) → repetir y confirmar.
- [ ] **T4.4 Atajo “crear regla desde este movimiento”**.
- [ ] **T4.6 Reglas de concepto** (ADR-0024): cambian el concepto visible (nunca el del banco) de los movimientos cuyo concepto del banco contiene un texto, es exactamente ese texto o cumple una expresión regular; sustituyen solo lo que coincide o el concepto entero, y se encadenan en orden. *(Hecho en «Configuración › Reglas de concepto», `pages/rules/concept-rules-page`: alta, edición en la fila, borrado y «Aplicar a movimientos existentes» con vista previa; la revisión de la importación propone ya el concepto de las reglas. Lo escrito a mano (`description_source = 'manual'`, migración 008) no se toca. Falta ordenar, activar/desactivar y probar en vivo.)*
- [x] **T4.5 Autocategorización por el historial** (ADR-0018): clasificador TF-IDF de vecinos más cercanos en `domain/suggestions`, sin modelos ni red; propone la categoría en la revisión de la importación cuando ninguna regla encaja y se guarda como `category_source = 'sugerencia'` (migración 006), que las reglas pueden cambiar después. Pendiente: proponer también al editar un movimiento y una opción para desactivarlo. Fase 2 (búsqueda semántica con un modelo local opcional) en su propio ADR.
- [x] **T4.7 Nombres de categoría en varios idiomas** (ADR-0028): cada categoría y subcategoría puede tener su nombre en cada idioma de la interfaz (tabla `category_translations`, migración 009), y se ve el del idioma elegido o, si no lo tiene, el nombre por defecto; cambia en vivo con el idioma. Se escriben en el mismo campo del nombre, eligiendo el idioma con el botón de su izquierda (`ui/translatable-input`). La plantilla y la demo traen sus categorías en inglés y catalán.

---

## Fase 5 — Movimientos

- [ ] **T5.1 Listado** con búsqueda, filtros (fecha, categoría, importe, sin categorizar), ordenación y *virtual scroll*. *(Hechos la búsqueda, la ordenación y los filtros —año, fechas, etiqueta, categoría, subcategoría, cuenta e importe—, sobre todos los movimientos y no por meses (ADR-0012); en lugar de virtual scroll, la tabla se pinta por tandas de 200.)*
- [x] **T5.2 Alta/edición/borrado manual** con validación (`Money`, fecha). *(Hecha la edición, en un diálogo desde cada movimiento (ADR-0016); el alta a mano, con la categoría propuesta, y el borrado con confirmación (ADR-0045).)*
- [ ] **T5.3 Edición masiva** (asignar categoría a una selección).
- [ ] **T5.4 E2E del flujo manual**: crear → categorizar → guardar → recargar → los datos persisten.
- [ ] **T5.5 Gastos compartidos y reembolsos** (ADR-0013): marcar un gasto como compartido (persona + parte esperada, en % o importe), repartir un ingreso entre uno o varios gastos y subcategorías de gasto, ver lo pendiente de cobrar por persona; cada reembolso aparece bajo su gasto y los resúmenes enseñan aparte lo devuelto. *(Hechos el modelo —migración 005— y los informes: cada parte cuenta en la categoría y el mes de su destino y `reimbursedCents` separa lo devuelto. Hecho también vincular devoluciones a un gasto desde Movimientos, sin tener que compartirlo (ADR-0021): el Bizum de cada amigo de una cena, cada uno con su importe, y lo que el gasto cuesta de verdad. Faltan compartir con personas y lo pendiente por persona, y repartir un ingreso entre subcategorías desde la interfaz; servirá también para los submovimientos, T5.7.)*
  - Test primero: un Bizum que cubre dos gastos; reembolso parcial; borrar el Bizum deja el gasto pendiente.
- [ ] **T5.6 Traspasos entre cuentas**: crear o emparejar las dos patas de un traspaso; saldo por cuenta (incluidas las huchas de ahorro).
- [x] **T5.7 Submovimientos** (ADR-0019): dividir un movimiento en tantas partes como haga falta, cada una con concepto obligatorio (en mayúsculas), subcategoría e importe del mismo signo, sin pasar del total; lo que no se divide se queda en el movimiento. Cada parte cuenta en su subcategoría y en el mes del movimiento (resumen, hoja anual y enlaces del resumen a Movimientos). Una parte de gasto se puede compartir y recibir Bizums (migración 007: `transaction_splits`, `reimbursements.expense_split_id`, vista `shared_split_status`); lo que falta por devolver suma en lo pendiente. Se divide cualquier movimiento (un gasto compartido entero, cuyo Bizum se reparte en proporción; las dos patas de un traspaso, aunque los submovimientos de la entrada no cuentan, como ella; un ingreso que ya devuelve gastos, en lo que le queda libre). Un submovimiento de un ingreso puede devolver un gasto: el Bizum general de suministros dividido en luz, agua y gas devuelve cada factura con su parte (ADR-0021). En Movimientos, diálogo «Dividir en submovimientos» y los submovimientos bajo su movimiento, con la etiqueta «Dividido» y los filtros y la búsqueda también por sus partes.

---

## Fase 6 — Importación bancaria (Banc Sabadell)

- [x] **T6.0 *Fixtures***: *(hecho con datos ficticios: `src/testing/sabadell-sheet.ts` y `e2e/fixtures/sabadell-enero-2026.xls`, generado por `tools/make-sabadell-fixture.mjs`; el extracto real no entra en el repo.)* Plan original: la muestra `.xls` de mayo de 2025 (16 movimientos) pasa a `e2e/fixtures/`, **tras anonimizar IBAN, titular y tarjeta** (el fichero original los contiene en claro). Documentar columnas, formatos y quirks. Pendiente: muestra en CSV (si se usa) y un mes más largo con otros tipos de operación.
- [x] **T6.1 Lectura segura de ficheros** en worker dedicado (`worker/import.worker.ts`): soporta `.xls` (BIFF antiguo, formato real del banco), `.xlsx` y CSV; límite de tamaño y filas, tipo detectado por contenido (no por extensión), sin evaluar fórmulas, errores controlados.
  - Test primero: fichero vacío, enorme, binario disfrazado, con fórmulas, con celdas combinadas (el preámbulo del `.xls` real las tiene), codificación errónea.
- [x] **T6.2 `BankProfile` + perfil Sabadell** (puro, en `domain/imports`; registro `BANK_PROFILES` para añadir más bancos): mapea filas crudas a movimientos. *(Añadidos BBVA, Bankinter, CaixaBank, ING, N26, Revolut y Banco Santander sobre piezas comunes en `profiles/table.ts`, ADR-0026; sus formatos están sin verificar con extractos reales.)*
  - Formato observado: un preámbulo de ~8 filas (título, fecha de consulta, cuenta, divisa, titular, periodo) y una tabla con cabecera `F. Operativa | Concepto | F. Valor | Importe | Saldo | Referencia 1 | Referencia 2`; orden descendente por fecha; importes con signo (gastos negativos); `Saldo` = saldo tras el movimiento.
  - Reglas del perfil: localizar la fila de cabecera **buscando los nombres de columna** (no por posición fija); aceptar fechas como texto `dd/mm/aaaa` o como serial de Excel, e importes numéricos o en texto es-ES; leer del preámbulo solo la divisa (debe ser EUR) y el periodo (validar que las filas caen dentro); del IBAN conservar solo los últimos 4 dígitos y **descartar titular e IBAN completo**.
  - Test primero: contra el *fixture* real; cabecera movida de fila; columnas ausentes; filas con datos faltantes producen errores por fila y no abortan el lote; test explícito de que ni el titular ni el IBAN completo llegan al resultado.
- [ ] **T6.3 Deduplicación, integridad y resumen del lote**: nuevos / duplicados (en BD y dentro del lote) / con error. *(Hechos la deduplicación, el resumen y la comprobación de saldos dentro del fichero; falta la continuidad entre importaciones.)*
  - **Comprobación de saldos**: ordenados cronológicamente, cada `Saldo` debe ser el anterior + `Importe` (la muestra real cuadra al céntimo). Si no cuadra, avisar con la fila afectada (señal de fila mal leída o movimiento ausente).
  - **Continuidad entre importaciones**: el saldo inicial implícito del fichero debe coincidir con el último saldo guardado de la cuenta; si no, avisar de posible hueco entre exportaciones.
  - Test primero: reimportar el mismo fichero (0 nuevos), ficheros con periodos solapados, fila alterada que rompe la cadena de saldos, hueco entre dos meses.
- [x] **T6.4 Pantalla de revisión (staging)** (`pages/import`): tabla previa con edición manual (concepto, importe, categoría, observaciones) y exclusión de filas; **no se escribe nada hasta confirmar**. *(La categoría viene propuesta por las reglas o, si ninguna encaja, por los movimientos parecidos ya clasificados, y se guarda con su origen: ADR-0018.)*
- [x] **T6.5 Confirmar lote**: inserción en una transacción única vinculada a `import_batch`; opción de **revertir el lote completo**. *(Hecho: «Importaciones anteriores», en «Importar extracto», deshace una importación entera (ADR-0045). Al revisar se avisa de los que se parecen a uno añadido a mano (ADR-0046).)*
- [ ] **T6.6 E2E**: importar fixture → revisar → confirmar → guardar → recargar → datos presentes; reimportar el mismo fichero → 0 nuevos. *(Hecho `e2e/import.spec.ts` salvo «recargar → datos presentes», que depende de T2.7–T2.8.)*
- [ ] **T6.7 Exportación a Excel/CSV** (SheetJS) con **neutralización de inyección de fórmulas** (celdas que empiezan por `=`, `+`, `-`, `@`). *(Hecha la exportación al libro de gastos en `.xlsx` desde el Resumen anual, con la forma del libro que se importa; los textos van como celdas de texto, que Excel no evalúa (ADR-0043). Falta CSV.)*

---

## Fase 7 — Recurrentes y suscripciones

- [ ] **T7.1 Persistencia de series recurrentes** y vínculo movimiento ↔ serie.
- [ ] **T7.2 Pantalla de sugerencias**: detección con puntuación de confianza → confirmar / descartar (los descartes se recuerdan).
- [ ] **T7.3 Vista de suscripciones**: coste mensual y anual equivalente, próximo cobro, aviso de subida de importe.
  - Hecha la vista de solo lectura en «Pagos fijos» (`/suscripciones`, ADR-0040): cambios de precio, historial, sugerencias aceptar/descartar, suscripciones y recibos (`kind`, migración 011).
- [ ] **T7.4 Movimientos previstos** integrados en el dashboard, claramente diferenciados de los reales.
- [ ] **T7.5 Cargos previstos manuales**: alta de previstos con importe opcional (IBI, seguros); marcar como cumplido u omitido.
- [ ] **T7.6 Préstamos y financiaciones**: alta con cuadro de cuotas, enlace pago ↔ cuota `n/N`, cuotas pendientes y fecha de fin, parte compartida.
  - Hecha la vista (pestaña Financiaciones, ADR-0040): cuadro deducido, pagadas/pendientes, fecha de fin, línea de tiempo de la cuota.
  - Hecha el alta y la edición (ADR-0041): diálogo en dos pasos con resumen, búsqueda automática del movimiento de cada cuota vencida y búsqueda a mano por cuota, cuotas pagadas sin movimiento (migración 012), terminar antes y borrar. Falta enlazar las cuotas al importar y desde un movimiento.
  - Test primero: generación del cuadro (dominio), pago enlazado, cuota impagada.

---

## Fase 8 — Dashboard

> Gráficos 100 % locales: componentes SVG propios en `ui/charts/`, sin librería (ADR-0038).

- [ ] **T8.1 Selector de mes/rango y KPIs**: ingresos, gastos, balance, tasa de ahorro. *(Hecho en Métricas, `/metricas?anio=AAAA`: tarjetas de ingresos, gastos, ahorro y balance del último mes con movimientos frente al anterior, con minigráfico del año (ADR-0038). Tasa de ahorro del año (ADR-0039). Falta elegir otro mes.)*
- [ ] **T8.2 Desglose por categoría y subcategoría** (*drill-down*) con gráfico y tabla accesible. *(Hecho el desglose en tarjetas del Resumen: cada subcategoría lista sus movimientos del mes —fecha, concepto e importe— con lo devuelto resaltado bajo su gasto. Falta el gráfico.)*
- [x] **T8.3 Tendencia de 12 meses** y comparación con el mes anterior. *(Métricas: línea de ingresos y gastos del año y, por categoría principal de gasto, tarjetas y un gráfico con varias categorías a la vez que se quitan y se ponen; todas al entrar (ADR-0038). Cada gráfico se ve también en columnas, balance, apiladas con el desglose del mes o mapa de calor, y la elección se recuerda (ADR-0039). Bajo él, el mismo bloque por subcategoría, de una categoría cada vez (ADR-0042).)*
- [ ] **T8.4 Vista mensual individual** con movimientos y navegación mes a mes. *(Base hecha para la demo: Resumen por bloques y Movimientos con `?mes=AAAA-MM`.)*
- [ ] **T8.5 Rendimiento**: *benchmark* con ≥ 50 000 movimientos; las consultas del dashboard no bloquean la UI (todo en el worker).
- [ ] **T8.6 Accesibilidad**: resumen textual de gráficos, no depender solo del color, contraste AA, navegación por teclado.
- [ ] **T8.7 Presupuesto frente a real** por categoría y mes, con copia del presupuesto al mes siguiente.
- [x] **T8.8 Resumen anual** (`/anual?anio=AAAA`): la hoja anual de la hoja de cálculo, con una fila por subcategoría agrupada bajo su categoría, una columna por mes y el total del año; pie con los gastos totales y el balance sin el ahorro apartado (ingresos menos gastos); compacta, para verse entera en una pantalla de 1080 px. Cada mes cuadra con su Resumen mensual (mismas reglas de signo y de traspasos).

---

## Fase 9 — PWA, offline y robustez

- [ ] **T9.1 Service Worker y manifest**: precarga completa (incluido el `.wasm`), iconos *maskable*, instalable.
- [ ] **T9.2 Actualización controlada**: aviso de nueva versión; solo se aplica si no hay cambios sin guardar.
- [ ] **T9.3 E2E offline**: instalar, cortar red, recargar y operar (importar, categorizar, guardar).
- [ ] **T9.4 Garantía “cero red”**: e2e que aborta cualquier petición externa y falla si la app intenta alguna.
- [ ] **T9.5 Recordatorio de copia de seguridad**: fecha de última exportación; aviso si el almacenamiento no es persistente.
- [ ] **T9.6 Matriz de navegadores**: Chromium, Firefox, WebKit en Playwright + verificación manual en un Android y un iOS reales (OPFS y Web Locks).

---

## Fase 10 — Cifrado opcional (fuera de la v1; reconsiderar antes de Google Drive)

- [ ] **T10.1 Formato de fichero cifrado**: cabecera con *magic* y versión, sal, iteraciones, *nonce*, AES-GCM; PBKDF2-SHA256 con iteraciones acordes a OWASP, vía Web Crypto.
  - Test primero: vectores conocidos, detección de manipulación, contraseña incorrecta.
- [ ] **T10.2 Exportar/importar cifrado** y bloqueo por inactividad; la clave vive solo en memoria.
- [ ] **T10.3 ADR**: cifrar o no la copia local en OPFS (coste: sin contraseña no se abre la app).

---

## Fase 11 — Extensiones previstas (no implementar aún)

- Adaptador de **Google Drive** detrás del puerto `StoragePort` (rompe el “100 % offline”: requerirá relajar `connect-src` solo en ese módulo y un ADR específico).
- Multi-moneda, nuevos `BankProfile`.

---

## Riesgos principales

| Riesgo | Mitigación |
|---|---|
| Pérdida de cambios no guardados si la pestaña se cierra o falla | Indicador `dirty`, `beforeunload`, guard de navegación; valorar borrador opcional en el futuro |
| El navegador borra el almacenamiento OPFS | `storage.persist()`, recordatorio de exportación, doble ranura |
| Dos pestañas sobrescriben datos | Web Locks (T2.10) |
| Divergencia entre dispositivos al mover el `.db` | `db_uuid` + `revision` y aviso al importar (T2.11) |
| Formato del banco cambia | Perfiles aislados y *fixtures* versionados |
| Dependencias vulnerables (SheetJS, etc.) | Fuente oficial fijada, auditoría en CI, ficheros tratados como no confiables |
