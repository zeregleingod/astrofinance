# ADR-0033: `minimatch` 11 forzado con `overrides`

- **Estado:** superado (2026-12-09): override retirado
- **Fecha:** 2026-11-02

## Contexto

`npm audit` avisaba de 19 vulnerabilidades moderadas que salían todas de una sola:
`minimatch < 11.0.1` (denegación de servicio por amplificación de patrones,
[GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249)). Solo lo usan ESLint
(`eslint`, `@eslint/config-array`) y `@typescript-eslint/typescript-estree`: herramientas de
desarrollo que no llegan al build. Ninguna versión publicada acepta aún `minimatch` 11 (piden
`^10`), y `npm audit fix --force` proponía bajar `typescript-eslint` a la 8.14.

## Decisión

Forzar `"minimatch": "11.0.4"` en `overrides` de `package.json`, como ya se hace con `vite`. La 11
exporta lo mismo que la 10 (CommonJS y ESM con `minimatch`); solo deja de soportar Node 18, y el
proyecto usa Node 24.

## Consecuencias

- `npm audit` queda limpio y `npm run ci` pasa entero (lint y `lint:boundaries` incluidos, que
  son los que usan `minimatch` para casar los ficheros con la configuración).
- Quitar el override cuando ESLint y `typescript-eslint` acepten `minimatch` 11 por sí mismos
  (`npm ls minimatch` sin `overridden`).

## Retirada (2026-12-09)

`npm audit` volvió a avisar de `minimatch` ≤ 11.0.7 (GHSA-cf2h-pxjq-68xw, GHSA-c859-jr93-m5j4,
GHSA-hqmv-qgp3-jx75), justo la versión que fijaba este override. Para entonces `eslint` 10.16.0 y
`typescript-eslint` 8.75.0 ya piden `minimatch` `^11.0.5` y `^11.0.1`, así que se actualizan
ambos y se quita el override: `npm ls minimatch` resuelve 11.0.12 sin `overridden`. En la misma
revisión, el lockfile sube `cross-spawn` (dependencia de ESLint) de 7.0.6 a 7.1.2 por
GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh y GHSA-w3gc-668g-rf8f, dentro del rango `^7.0.6`
que ya pide. `npm audit` vuelve a quedar en 0.
