# CLEANUP_REPORT_FULL.md — Auditoría COMPLETA de Bakalist (Fase 0)

> **Modo:** Solo lectura / diagnóstico. **No se borró ni modificó ningún archivo de código, configuración ni `package.json`.**
> Fecha: 2026-12-20
> Alcance: Frontend (`src/`), Modo Manga / scrapers / runtime nativo, Backend Express (`server.ts`, `server/`), Supabase (`supabase/`), PWA / Service Worker, Capacitor / Android (`scripts/`, `capacitor.config.json`), Build / CI (`.github/workflows/`, `package.json`) y Configuración (`tsconfig.json`, `vite.config.ts`, `.env.example`, `index.html`).
>
> *Nota metodológica:* `knip`, `ts-prune`, `depcheck` y `eslint` **no están instalados** en `package.json`; para respetar la regla de solo lectura, esta auditoría se ejecutó con `tsc --noEmit --noUnusedLocals --noUnusedParameters` + análisis estático de imports/exports/rutas/env/deps en Node y `grep`.

---

## Resumen rápido por área

| Área | Estado general | Hallazgo principal |
|---|---|---|
| **Frontend / Anime (`src/`)** | 5 archivos huérfanos | OAuth viejo AniList (`public/auth-callback.html`), `anilist-public.ts` y 3 tabs viejas |
| **Modo Manga / Scrapers** | **Gran duplicación** | `sourcesBackend.ts` (3.870L) y `sourcesClient.ts` (3.984L) comparten 19 funciones idénticas |
| **Backend (`server.ts`)** | Mayormente limpio | 31 rutas: 27 llamadas desde frontend, 3 sin caller directo (1 alias, 1 catálogo, 1 health) + SPA fallback |
| **Supabase** | **Sin integrar en código** | `supabase/user_settings.sql` existe, pero `SUPABASE_URL` / `SUPABASE_SERVICE_KEY` tienen **0 usos** |
| **PWA / Service Worker** | **No implementado aún** | Sin `vite-plugin-pwa`, sin SW, sin `manifest.webmanifest` (necesario en Fase 2) |
| **Capacitor / Nativo Android** | **Todo activo** | Los 5 plugins registrados en `configure-android.mjs` están referenciados desde `src/` |
| **Build / CI / deps npm** | Limpio | 0 dependencias npm sin usar (solo `@types/*`, `tsx`, `typescript`, `vite` están en `dependencies` en vez de `devDependencies`) |
| **Configuración (`.env.example`)** | 3 vars sin leer | `SESSION_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` sin referencias; falta documentar `NODE_ENV` y `VITE_MAL_CLIENT_ID` |

---

## A. Seguro de borrar (referencia 0 / reemplazado)

### A.1 Archivos completos huérfanos (5 archivos · **782 líneas**)

| Archivo | Líneas | Evidencia | Motivo |
|---|---:|---|---|
| `public/auth-callback.html` | 133 | 0 referencias en todo el repo | Callback HTML del viejo OAuth implicit grant de AniList. MAL usa la ruta Express `/auth/callback` en `server.ts`. |
| `src/services/anilist-public.ts` | 256 | 0 imports | Sync viejo por username público; reemplazado por token personal (`anilist-token.ts` + `anilist-personal.ts`). |
| `src/components/AnimeCalendarTab.tsx` | 142 | 0 imports | Reemplazado por `AnimeCalendar.tsx`. |
| `src/components/AnimeDataTab.tsx` | 171 | 0 imports | Reemplazado por `AnimeDiscover.tsx`. |
| `src/components/AnimeHistory.tsx` | 80 | 0 imports (no montado en `App.tsx`) | Vista huérfana sin ruta ni botón de acceso. |

### A.2 Imports / exports / props sin uso en `src/`

- **`tsc --noEmit --noUnusedLocals --noUnusedParameters`**:
  - `src/App.tsx:59` — `SourceMangaResult` (type import sin usar).
  - `src/App.tsx:60` — `TopDestination` (type import sin usar).
  - **30 archivos TSX** (`src/App.tsx` + 29 componentes) — `import React` sin usar (`TS6133`, innecesario con `jsx: "react-jsx"`).
- **Exports de anime sin uso**:
  - `src/services/ann-api.ts`: `getCurrentSeasonKey` (0 usos).
  - `src/services/anime-resolver.ts`: `makeFallbackRecord` (solo interno).
  - `src/services/anime-upcoming.ts`: `getSeasonLabel`, `getNextUpcomingSeasons` (solo internos).
  - `src/services/ann-calendar.ts`: `seasonCode`, `loadSeason`, `getReleasesForDate`, `findKitsuEpisodesForDate` (solo internos; quitar `export` si no se consumen fuera).
  - `src/services/user-settings-storage.ts`: `getStoredAnilistToken` (0 usos externos).
- **Props sin callers en `UnifiedAnimeCard` (`src/components/AnimeCard.tsx`)**:
  - `confidence`, `conflict`, `daysUntil`, `showStreams`, `hasTmdbKey` (0 callers las pasan).
- **Exports sin uso en Modo Manga / utils / bridge** *(quitar `export` tras verificar que no los llame un script externo)*:
  - `src/services/bakalistBridge.ts`: `matchBridgeSourceInState`, `isBridgeDnsError`.
  - `src/services/manga-sources.ts`: `searchChaptersWithFavoriteFallback`.
  - `src/services/cover-fallback.ts`: `buildMangaDexTitleCoverUrl`, `clearCoverFallbackCache`.
  - `src/services/manga-info-cache.ts`: `clearMangaInfoCache`.
  - `src/services/search-cache.ts`: `buildSearchCacheKey`.
  - `src/services/search-diagnostics.ts`: `getSearchDiagnosticLogs`.
  - `src/services/search-orchestrator.ts`: `chunkArray`.
  - `src/services/chapter-downloader.ts`: `sanitizeStorageKey`, `inferImageExtension`, `bytesToBase64`.
  - `src/services/local-scraper.ts`: `recordDomainSpaStatus`, `getRecordedDomainSpaStatus`, `isSmartHtmlCandidate`, `clearLocalCookies`.
  - `src/services/source-reliability.ts`: `getSourceReliability`, `getAllSourceReliabilities`, `resetAllSourceReliabilities`, `subscribeSourceReliability`, `getSourceReliabilitySnapshot`, `getSourceReliabilityVersion`.
  - `src/services/extension-discovery.ts`: `discoverSourceClass`, `resolveInstalledNativeExtension`.
  - `src/services/extension-installer.ts`: `cleanupOldExtensionApks`.
  - `src/services/extension-runtime.ts`: `getNativeRuntimeStatus`, `clearLoadedExtensionRuntimeCache`, `getSourceHeadersFromNativeExtension`, `getPopularFromNativeExtension`, `getLatestFromNativeExtension`, `getMangaDetailsFromNativeExtension`, `isNativeRuntimeCloudflareError`, `isNativeRuntimeDnsError`.
  - `src/domainRequestQueue.ts`: `extractDomainKey`, `getSourceErrorLogs`, `clearSourceErrorLogs`, `parseRetryAfterMs`.
  - `src/keiyoushiClient.ts`: `parseKeiyoushiPayload`.
  - `src/muClient.ts`: `extractMuDirectCoverUrl`.
  - `src/rpg.ts`: `tagLevelFromChapters`, `calculateIncomingDamage`.
  - `src/sensitive.ts`: `isExplicitSeries`, `isSensitiveSeries`, `calculateAgeYears`.
  - `src/backup.ts`: `buildAppBackupPayload`, `triggerBackupJsonDownload`.
  - `src/cloudflareSolver.ts`: `saveCfSession`, `clearCfSession`.
  - `src/lib/queryClient.ts`: `isBakaUpdatesQueryKey`, `isPersistableBakaUpdatesQueryKey`, `hydrateBakaUpdatesCache`, `persistBakaUpdatesCacheNow`, `setupBakaUpdatesPersistence`.
  - `src/api.ts`: `isCapacitorNative`, `rememberCover`, `saveSession`, `getCachedExtensionIcon`, `hydrateCatalogIcons`, `searchGlobalInSources`.
  - `src/sourcesBackend.ts`: `getBackendCfSession`, `registerEphemeralHeaders`, `getEphemeralHeaders`, `getEnvSourceHeaders`, `makeProxyImageUrl`, `assertSafePublicUrl`, `clearBackendSourceCaches`.
  - `src/sourcesClient.ts`: `clearClientSourceCaches`.
  - `src/updater.ts`: `isNativeAutoUpdaterAvailable`, `normalizeVersionTuple`, `isTrustedGithubDownloadUrl`, `cleanupResidualApks`, `checkInstallUnknownAppsPermission`, `getInstalledSigningFingerprint`, `inspectApkBeforeInstall`.
  - *(Nota: muchas de estas son funciones **internas** del mismo archivo que solo tienen `export` de más, no código muerto completo.)*

### A.3 Dependencias npm no usadas

- **0 dependencias npm sin usar.** Todos los paquetes de runtime en `package.json` están importados al menos 1 vez.
- **Observación menor (reubicación, NO borrado):** `@types/cookie-parser`, `@types/express`, `@types/node`, `@types/react`, `@types/react-dom`, `tsx`, `typescript`, `vite`, `@vitejs/plugin-react` y `@tailwindcss/vite` están en `dependencies` en lugar de `devDependencies`.

### A.4 Variables de entorno en `.env.example` sin leer en el código

| Variable | Estado | Evidencia |
|---|---|---|
| `SESSION_SECRET` | **0 usos** | Ni `server.ts`, ni `server/`, ni `src/` la leen. |
| `SUPABASE_URL` | **0 usos** | No hay cliente Supabase en `src/` ni `server.ts`. |
| `SUPABASE_SERVICE_KEY` | **0 usos** | No hay cliente Supabase en `src/` ni `server.ts`. |

*(Aclaración importante: `VITE_API_BASE_URL` **sí** se usa en `src/api.ts:107` vía `ENV_META.VITE_API_BASE_URL`. `NODE_ENV` en `server.ts` y `VITE_MAL_CLIENT_ID` en `src/services/mal-auth.ts:93` se leen en código pero no están documentadas en `.env.example`.)*

---

## B. Revisar manual (referencia ambigua / runtime nativo / externo)

### B.1 Frontend y Anime

| Elemento | Líneas | Nota |
|---|---:|---|
| `src/services/day-releases.ts` | 180 | 0 imports, pero contiene la cascada `getDayReleases` + `fetchOptionalAniDbEpisodesForDate`. Decidir si se borra o se reutiliza en Fase 3 (`episode-source.ts`). |
| `src/services/ann-api.ts` | 549 | **NO borrar entero.** `searchAnime` / `getAnimeDetails` siguen activos en `AnimeDiscover.tsx`; `getAnimeEpisodes` + `computeAiringState` siguen activos en *Tracker local* (`AnimeAdded.tsx`) y `AnimeRecent.tsx`. |
| `AnimeCard` legacy (`AnimeCard.tsx:305–465`) | ~160 | Usado en `AnimeAdded.tsx:694` (*Tracker local*). |
| `src/services/ann-auth.ts` | 13 | Nota honesta y link a MyAnime de ANN usado en `SettingsTab.tsx`. |
| `src/services/mal-auth.ts`: `exchangeMalCode`, `getEffectiveMalClientId` | — | Verificar si son helpers internos / planeados para callback nativo. |

### B.2 Modo Manga / Runtime Nativo Android / Capacitor

| Elemento | Líneas | Estado / Motivo |
|---|---:|---|
| `src/services/bakalist-bridge.ts` | 238 | Wrapper activo usado por `ExtensionsScreen.tsx` sobre `bakalistBridge.ts` (663L). **NO tocar.** |
| `scripts/android-native/plugin/*` (10 archivos `.kt`/`.java`) | — | Código nativo Android de `BakalistBridge`, `TachiyomiExtensionHost`, `NativeReaderActivity`, `BakalistApplication`, `ExtensionLoader`, `ExtensionManager`, `SourceInvoker`. **NO tocar.** |
| `scripts/configure-android.mjs` | 1.748 | Genera `ExtensionDetectorPlugin.java`, `CloudflareSolverPlugin.java`, `AutoUpdaterPlugin.java`, parchea Gradle/Manifest/`bakalist://callback`. **NO tocar.** |
| `vendor/keiyoushi-extensions-source` y `vendor/mihon` | — | Módulos Gradle vendoreados para runtime nativo (24 ext / 153 fuentes). **NO tocar.** |
| 5 plugins Capacitor (`ExtensionDetector`, `CloudflareSolver`, `AutoUpdater`, `TachiyomiExtensionHost`, `BakalistBridge`) | — | **Todos** tienen `registerPlugin(...)` activo en `src/` y registro en `configure-android.mjs`. |
| `src/services/local-scraper.ts` + `src/cloudflareSolver.ts` + `src/cmsExtractors.ts` | — | Parte del pipeline de scrapers JS / Cloudflare. **NO borrar.** |
| Proxy MangaDex (`src/services/cover-fallback.ts`, `Common.tsx`, `ProxyImage.tsx`, `sourcesBackend.ts`) | — | **Todo activo** para búsqueda/portadas/páginas de MangaDex y fallback de carátulas en modo Manga. |
| `capacitor.config.json` | 19 | Único archivo de config Capacitor (no existe `capacitor.config.ts`). Todo limpio (`CapacitorHttp.enabled: true`). |

### B.3 Backend Express (`server.ts`, 2.256 líneas · 31 rutas)

Rutas sin llamada directa desde `src/` (revisar si las usa monitor externo o deep-link):
- `GET /api/health` (`server.ts:130`) — estándar para healthcheck de Render/hosting. **Mantener.**
- `GET /api/sources/catalog` (`server.ts:500`) — sin llamada directa en `src/`; revisar si lo usa consumidor externo o legacy.
- `GET /api/series/:id` (`server.ts:2006`) — alias paralelo de `GET /api/web/series/:id` (`api.ts` llama `/api/web/series/:id`). Revisar antes de eliminar.
- `GET /*splat` (`server.ts:2242`) — SPA fallback. **Mantener.**

*(Todas las otras 27 rutas tienen caller real en `src/`.)*

### B.4 Supabase (`supabase/user_settings.sql`, 23 líneas)

- Define tabla `user_settings` con RLS (`SELECT`/`INSERT`/`UPDATE` por `auth.uid() = user_id`).
- **0 queries, 0 RPCs, 0 llamadas Supabase** en `src/` y `server.ts`.
- El motor RPG (`src/rpg.ts`) y los ajustes (`user-settings-storage.ts`) persisten actualmente en local (`localStorage`).
- **NO borrar** `supabase/user_settings.sql` si se planea activar cloud sync en el futuro; solo tener claro que hoy está inactivo.

### B.5 PWA / Service Worker

- **No existe** Service Worker (`sw.js` / `vite-plugin-pwa`) ni `manifest.webmanifest` / `manifest.json` en `public/`, `index.html` ni `vite.config.ts`.
- No hay código muerto de PWA que borrar: es un módulo pendiente para **Fase 2** (cache-first de portadas + offline).

### B.6 Build / CI (`.github/workflows/release-apk.yml`) y Docs

- `release-apk.yml` (264L) está **activo y coherente** con Capacitor 7, `scripts/configure-android.mjs`, firma keystore y GitHub Releases.
- `package.json` scripts (`dev`, `build`, `start`, `lint`) todos activos.
- `tsconfig.json` no define `paths` muertos. `vite.config.ts` solo usa `react()` y `tailwindcss()` (ambos activos). No existe `tailwind.config.ts` (Tailwind v4 usa `@tailwindcss/vite` + `@import "tailwindcss"`).
- `docs/audit.md` (28K) y `docs/treeview.md` (31K): documentación previa; revisar si conviene actualizar o archivar.

---

## C. Duplicaciones detectadas (oportunidades de unificación)

1. **`src/sourcesBackend.ts` (3.870L) vs `src/sourcesClient.ts` (3.984L) — 7.854 líneas combinadas:**
   - Comparten **19 funciones con el mismo nombre**: `sanitizeHeaderValue`, `buildRequestHeaders`, `isDnsError`, `looksLikeChallenge`, `classifyNetworkOrParseError`, `buildBlockedHttpOutcome`, `decodeHtmlEntities`, `stripTags`, `toAbsoluteUrl`, `extractImageAttr`, `decodeObfuscatedImageUrl`, `evpBytesToKey`, `buildQueryVariants`, `buildTitleBatch`, `parseChapterNumber`, `resolveAdapterContext`, `parseJsonSearchArray`, `runSingleTitleSearch`, `withHardTimeout`.
   - Es con diferencia la **mayor oportunidad de reducción de tamaño y mantenimiento** de todo el proyecto (extraer un módulo compartido `src/sourcesCore.ts` sin tocar la lógica de scrapers).
2. **`src/services/bakalist-bridge.ts` (238L) vs `src/services/bakalistBridge.ts` (663L):**
   - Dos nombres casi iguales; `bakalist-bridge.ts` adapta tipos para `ExtensionsScreen.tsx`. Unificar a largo plazo con cuidado.
3. **`getUpcomingAnime` (ANN) vs `loadUpcomingSeasons` (AniList):**
   - `AnimeUpcoming.tsx` usa AniList; `AnimeRecent.tsx`, `AnimeDiscover.tsx` y `ann-calendar.ts` siguen llamando a `getUpcomingAnime` de ANN.
4. **Rutas de proxy de imagen en `server.ts`:**
   - `/api/cover`, `/api/proxy/cover`, `/api/image-proxy` y `/api/proxy/image` coexisten con usos repartidos en `api.ts`, `Common.tsx`, `ProxyImage.tsx` y `sourcesBackend.ts`.
5. **Helpers de fecha y texto (`stripHtml`, `formatDateInt`):**
   - `stripHtml` está copiada en `ann-calendar.ts`, `anime-resolver.ts` y `anime-upcoming.ts`.
   - `formatDateInt` está copiada en `ann-calendar.ts` y `season-index.ts`.
6. **Filtros de tipo en anime:**
   - `AnimeCalendar.tsx` tiene `normalizeGroupKey` / `matchesTypeFilter` locales frente a `formatTypeLabel` (`anime-resolver.ts`) y `normalizeAnimeType` (`ann-api.ts`).
7. **Consultas `Viewer` de AniList:**
   - `anilist-personal.ts` y `anilist-token.ts` duplican interfaces y queries `Viewer`.
8. **Cascada de episodios por fecha:**
   - `ann-calendar.ts`, `mal-episodes.ts`, `episode-airdate.ts` y `day-releases.ts` comparten partes de la lógica Kitsu → Jikan → AniDB (ideal para `episode-source.ts` en Fase 3).
9. **Purga de cachés en `localStorage`:**
   - Ya existe `cleanupDisposableCaches` en `src/utils/safeStorage.ts`; extender esa lista evita crear un segundo migrador.

---

## D. Código / cachés obsoletas (reemplazado por versión nueva)

- **OAuth viejo AniList:** `public/auth-callback.html` (ya no existe en `src/`).
- **MAL `client_secret`:** **0 ocurrencias** (ya migrado a PKCE puro; solo se menciona la palabra en texto explicativo de `SettingsTab.tsx:301`).
- **Sync AniList por username público:** `src/services/anilist-public.ts`.
- **`Viewer.animeList` / `list=episodes` / `resolveAnnId` / `getAnnEpisodes`:** **0 ocurrencias** en el código.
- **Claves de caché de versiones viejas que pueden seguir en `localStorage` de usuarios:**
  - Anime: `bakalist-global-week-v1-*` / `v2-*` / `v3-*`, `bakalist-past-day-v1-*`, `bakalist-season-v2-*` / `v3-*`, `bakalist-ann-eps-cache` (actuales: `bakalist-global-week-v4-`, `bakalist-past-day-v2-`, `bakalist-season-v1-`, `bakalist_ann_eps_v1_`).
  - Manga: `bakalist_keiyoushi_catalog_v1`, `bakalist_cover_cache_v1`, `bakalist_mu_meta_v1`, `bakalist_ext_icon_cache_v1`, `bakalist_bu_query_cache_v1`, `bakalist_search_cache_v1`, `bakalist_bg_search_cache_v1`, `bakalist_cache_releases_v1` (ya listadas en `src/utils/safeStorage.ts`; actual de catálogo: `bakalist_keiyoushi_catalog_v3`).
  - *(Nota: NO purgar `bakalist-app-store-v1`, `bakalist-anime-tracker`, `bakalist-settings`, `bakalist-mal-*`, `bakalist_offline_chapters_index_v1`, `bakalist_source_reliability_v1`, `bakalist_search_diagnostics_v1`, `bakalist_ext_updates_cache_v1`, ni `bakalist-anime-index` IDB).*

---

## E. Tamaño estimado de reducción

Bundle actual (`dist/`): **2,2 MB** total (`index-*.js`: **2,1 MB**, `index-*.css`: **67 KB**, 3 chunks lazy `web-*.js`: ~25 KB).

| Escenario | Archivos eliminados | Líneas aprox. reducidas | Impacto en bundle JS (`dist/`) |
|---|---:|---:|---|
| **Fase 1 segura** (solo Sección A.1 + A.2 + purga cachés) | **5 archivos** (+ 3 `env` en `.env.example` opcional) | **~830–860 líneas** | Bajo (~15–25 KB menos; la mayoría de lo eliminado ya no se importaba en el bundle) |
| **Fase 1 extendida** (si además se decide migrar *Tracker local* y retirar `day-releases.ts` + `AnimeCard` legacy + `getAnimeEpisodes`) | +2 archivos / bloques | +~460 líneas | Medio (~20–35 KB menos) |
| **Refactor opcional de duplicaciones** (unificar `sourcesBackend.ts` + `sourcesClient.ts` en `sourcesCore.ts`, y `stripHtml`/`formatDateInt`) | 0 (1 módulo compartido nuevo) | **~1.200–1.800 líneas** menos de mantenimiento | Sin gran cambio en APK/web (misma lógica compilada), pero reduce errores divergentes entre servidor y cliente |
| **Dependencias npm a remover** | **0 paquetes** | — | 0 KB (conviene mover `@types/*`, `tsx`, `typescript`, `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite` a `devDependencies`) |

---

*Siguiente paso sugerido:* revisar las secciones **A** y **B** de este informe y confirmar qué se elimina en **Fase 1** antes de tocar código.
