# CLEANUP_REPORT.md — Auditoría de código muerto (Fase 0)

> **Modo:** Solo lectura / diagnóstico. **No se modificó ni borró ningún archivo de código.**
> Fecha: 2026-12-20
> Verificación ejecutada sobre: `src/`, `public/`, `server.ts`, `index.html`, `vite.config.ts`, `package.json`, `.env.example`.

---

## 1. Resumen ejecutivo

| Categoría | Cantidad | Líneas aprox. |
|---|---:|---:|
| **Seguro de borrar** (0 referencias / reemplazado) | 5 archivos + 1 export + 2 imports tipo + 30 `React` imports | ~815 líneas |
| **Revisar manual** (uso parcial, nativo, o reservado para Fase 3) | 6 elementos | ~1.000 líneas (NO borrar sin revisar) |
| **Ya limpio** (OAuth AniList en `src/`, `MAL_CLIENT_SECRET`, `Viewer.animeList`) | — | 0 ocurrencias en código |

---

## 2. Seguro de borrar

### 2.1 Archivos con 0 referencias (huérfanos)

| Archivo | Líneas | Evidencia | Motivo |
|---|---:|---|---|
| `public/auth-callback.html` | 133 | 0 referencias en `src/`, `server.ts`, `index.html`, `vite.config.ts`, `.github/`, `scripts/` | Callback HTML del viejo OAuth implicit grant de AniList (`ANILIST_AUTH_SUCCESS` / `ANILIST_AUTH_ERROR`). MAL usa la ruta de servidor `/auth/callback` en `server.ts` (`renderOAuthCallbackHtml`), **no** este archivo estático. |
| `src/services/anilist-public.ts` | 256 | 0 imports (`getPublicAnimeList`, `getPublicAnimeProfile`, `AniListEntry`, `AniListPublicListGroup`, `AniListPublicProfile`) | Flujo descartado por username público; reemplazado por token personal (`anilist-token.ts` + `anilist-personal.ts`). |
| `src/components/AnimeCalendarTab.tsx` | 142 | 0 imports | Pestaña antigua de calendario ANN; reemplazada por `AnimeCalendar.tsx`. |
| `src/components/AnimeDataTab.tsx` | 171 | 0 imports | Pestaña antigua de búsqueda ANN; reemplazada por `AnimeDiscover.tsx`. |
| `src/components/AnimeHistory.tsx` | 80 | 0 imports (no montada en `App.tsx`) | Vista de historial no conectada a ninguna ruta/navegación actual. |

**Subtotal archivos seguros de borrar:** 5 archivos · **782 líneas**.

### 2.2 Exports, props e imports sin uso (`tsc --noEmit --noUnusedLocals --noUnusedParameters`)

| Ubicación | Símbolo | Detalle |
|---|---|---|
| `src/services/ann-api.ts` | `getCurrentSeasonKey` | 0 referencias en todo `src/`. |
| `src/App.tsx:59` | `SourceMangaResult` (type import) | `error TS6196: 'SourceMangaResult' is declared but never used.` |
| `src/App.tsx:60` | `TopDestination` (type import) | `error TS6196: 'TopDestination' is declared but never used.` |
| 30 archivos TSX (`src/App.tsx` + 29 en `src/components/`) | `import React` | `error TS6133: 'React' is declared but its value is never read.` (React 19 JSX transform no requiere `React` en scope). |
| `src/components/AnimeCard.tsx` (`UnifiedAnimeCardProps`) | `confidence`, `conflict`, `daysUntil`, `showStreams`, `hasTmdbKey` | **0 callers** pasan estas 5 props a `<UnifiedAnimeCard>`. |

### 2.3 Claves huérfanas de `localStorage` (para purgar con migrador en Fase 1)

En el código **ya no se escriben** claves `v1`/`v2`/`v3` de calendario semanal ni `bakalist-past-day-v1`, pero usuarios antiguos pueden tenerlas guardadas:
- `bakalist-global-week-v1-*`, `bakalist-global-week-v2-*`, `bakalist-global-week-v3-*`
- `bakalist-past-day-v1-*`
- `bakalist-season-v2-*`, `bakalist-season-v3-*`
- `bakalist-ann-eps-cache` (la clave actual en `ann-api.ts` es `bakalist_ann_eps_v1_`)

*(Ya existe `src/utils/safeStorage.ts` con `DISPOSABLE_CACHE_KEYS`; conviene reutilizarlo o ampliarlo en vez de crear un segundo migrador.)*

---

## 3. Revisar manual (NO borrar en automático)

| Elemento | Líneas | Por qué requiere revisión manual |
|---|---:|---|
| `src/services/day-releases.ts` | 180 | Tiene **0 imports**, pero implementa la cascada unificada `getDayReleases` + `fetchOptionalAniDbEpisodesForDate`. **Decisión:** o borrarlo si se descarta, o reutilizarlo en Fase 3 (`episode-source.ts`). |
| `src/services/ann-api.ts` (cliente ANN) | 549 | **NO borrar el archivo entero.** `searchAnime` y `getAnimeDetails` los usa `AnimeDiscover.tsx`; `getAnimeDetailsBatch` lo usan `AnimeAdded.tsx` y `ann-calendar.ts`; `normalizeAnimeType` y `animeTypeBadgeClass` los usa `AnimeCard.tsx`; `getCurrentSeasonLabel` lo usa `AnimeDiscover.tsx`; `formatEpisodeKey` lo usa `AnimeRecent.tsx`. |
| `getAnimeEpisodes` + `computeAiringState` (`ann-api.ts:431–549`) | ~118 | No usan `list=episodes` (usan `?anime=<id>`), **pero siguen importándose** en `AnimeAdded.tsx` (sección *Tracker local*) y `AnimeRecent.tsx` (*Tus series seguidas*). Si se migra el *Tracker local* a `aniListId` + Kitsu/Jikan, recién ahí podrán eliminarse. |
| `AnimeCard` legacy (`src/components/AnimeCard.tsx:305–465`) | ~160 | Se sigue renderizando en `AnimeAdded.tsx:694` para el *Tracker local*. No borrar hasta unificar esa sección en `UnifiedAnimeCard`. |
| `src/services/bakalist-bridge.ts` | 238 | Wrapper importado por `ExtensionsScreen.tsx` sobre `bakalistBridge.ts` (663L). **Pertenece al runtime nativo Android/extensiones — NO tocar.** |
| `src/services/ann-auth.ts` | 13 | Nota honesta + link a `MyAnime` de ANN usado en `SettingsTab.tsx`. No es OAuth real, es referencia local. |
| `AnimeRecord` (`src/types/anime.ts`) | — | Todos los campos están referenciados en al menos 1 archivo. Solo `kitsuId` (1 archivo) y `titleEnglish` (1 archivo) tienen uso mínimo; mantenerlos si se planea usarlos en modal/cascada. |

---

## 4. Verificación explícita de los puntos pedidos

1. **OAuth AniList viejo (`client_id`, `redirect_uri`, `auth-callback`, `oauth/authorize`):**
   - `src/` NO contiene ningún OAuth de AniList ni `ANILIST_CLIENT_ID`.
   - `client_id` / `redirect_uri` aparecen **únicamente** en `src/services/mal-auth.ts` (PKCE nativo) y `server.ts:258–297` (MAL OAuth web `/auth/callback`).
   - El único resto del OAuth viejo de AniList es `public/auth-callback.html`.
2. **`MAL_CLIENT_SECRET` / `client_secret`:**
   - **0 ocurrencias** en backend (`server.ts`), `.env.example` y `src/`.
   - Solo aparece la palabra `client_secret` en un texto informativo de UI en `src/components/SettingsTab.tsx:301` explicando que PKCE no usa `client_secret`.
3. **`Viewer.animeList`:**
   - **0 ocurrencias** en todo el proyecto.
4. **Código de episodios de ANN (`list=episodes`, `resolveAnnId`, `getAnnEpisodes`):**
   - `list=episodes`, `resolveAnnId` y `getAnnEpisodes`: **0 ocurrencias**.
   - Existe `getAnimeEpisodes` en `ann-api.ts:431` (vía `?anime=<id>`), todavía en uso por *Tracker local* en `AnimeAdded.tsx` y `AnimeRecent.tsx`.
5. **Queries `airingSchedules`:**
   - Solo existe **1 query real** en `src/services/ann-calendar.ts:194`. No hay queries `airingSchedules` duplicadas (el resto son comentarios/logs).
6. **Claves de caché `bakalist-*` activas actualmente:**
   - `bakalist-global-week-v4-` (`ann-calendar.ts`) — activa
   - `bakalist-season-v1-` (`ann-calendar.ts`) — activa
   - `bakalist-past-day-v2-` (`ann-calendar.ts`) — activa
   - `bakalist-kitsu-id-v1` (`ann-calendar.ts`) — activa
   - `bakalist-kitsu-eps-v1` (`ann-calendar.ts`) — activa
   - `bakalist-jikan-eps-v1` (`mal-episodes.ts`) — activa
   - `bakalist_ann_eps_v1_` (`ann-api.ts`) — activa (por *Tracker local*)
   - `bakalist-anime-tracker`, `bakalist-settings`, `bakalist-app-mode`, `bakalist-app-store-v1` — datos del usuario (NO borrar)
   - `bakalist-mal-token`, `bakalist-mal-verifier`, `bakalist-mal-state` — auth MAL (NO borrar)
   - `bakalist-anime-index` — nombre de IndexedDB (NO borrar)
   - `bakalist_search_diagnostics_v1`, `bakalist_offline_chapters_index_v1`, `bakalist_source_reliability_v1`, `bakalist_ext_updates_cache_v1`, `bakalist_cache_detail_` — modo Manga/extensiones (NO borrar)
7. **Servicios en `src/services/` (41 archivos):**
   - Con **0 imports**: `anilist-public.ts` (seguro de borrar) y `day-releases.ts` (revisar manual).
   - Todos los demás 39 servicios tienen ≥1 import real (algunos vía hooks o servicios intermedios como `episode-airdate.ts` → `useEpisodeDate.ts` → `AnimeAdded.tsx`, `mal-list.ts` → `tracker-sync.ts` → `AnimeAdded.tsx`, `anilist-personal.ts` → `anilist-token.ts`, `search-cache.ts` → `background-search.ts`, `local-scraper.ts` → `sourcesClient.ts`).
8. **Componentes en `src/components/` (41 archivos):**
   - Con **0 imports**: `AnimeCalendarTab.tsx`, `AnimeDataTab.tsx`, `AnimeHistory.tsx` (seguro de borrar).
   - Los otros 38 componentes están todos referenciados desde `App.tsx`, `main.tsx` o un componente padre montado.
9. **Hooks en `src/hooks/` (7 archivos):**
   - Los 7 hooks tienen ≥1 uso real.
10. **Herramientas / PWA (info para Fase 2 y dev):**
    - `package.json` no incluye todavía `knip`, `ts-prune`, `eslint` ni `vite-plugin-pwa`.
    - `vite.config.ts` no tiene plugin de Service Worker aún.

---

## 5. Duplicaciones detectadas (oportunidades de unificación)

1. **`getUpcomingAnime` (ANN) vs `loadUpcomingSeasons` (AniList):** `AnimeUpcoming.tsx` ya usa `anime-upcoming.ts`, mientras `AnimeRecent.tsx`, `AnimeDiscover.tsx` y `ann-calendar.ts` siguen llamando a `getUpcomingAnime` de `ann-api.ts`.
2. **Helpers de tipo/filtro de anime:** `AnimeCalendar.tsx` define `normalizeGroupKey` y `matchesTypeFilter` localmente, mientras `anime-resolver.ts` expone `formatTypeLabel` y `ann-api.ts` expone `normalizeAnimeType`.
3. **Consultas `Viewer` de AniList:** `anilist-personal.ts` y `anilist-token.ts` definen interfaces y queries similares para `Viewer`.
4. **Cascada de episodios por fecha:** `ann-calendar.ts`, `mal-episodes.ts`, `episode-airdate.ts` y el huérfano `day-releases.ts` implementan partes de la misma lógica Kitsu → Jikan → AniDB (buen candidato para `episode-source.ts` en Fase 3).
5. **Purga de cachés en `localStorage`:** Ya existe `cleanupDisposableCaches` en `src/utils/safeStorage.ts`; extender esa lista evita crear un segundo migrador duplicado.
6. **`bakalist-season-v1-` en `localStorage` vs `season-index.ts` en IndexedDB:** Evaluar si `SEASON_CACHE_PREFIX` de `ann-calendar.ts` sigue haciendo falta una vez consolidado `season-index.ts`.

---

## 6. Tamaño estimado de reducción (solo Fase 1 "Seguro de borrar")

- **Archivos eliminables:** 5 (`public/auth-callback.html`, `src/services/anilist-public.ts`, `src/components/AnimeCalendarTab.tsx`, `src/components/AnimeDataTab.tsx`, `src/components/AnimeHistory.tsx`)
- **Líneas eliminables (archivos):** ~782 líneas
- **Líneas eliminables (imports/exports/props sin uso):** ~40–60 líneas
- **Total estimado Fase 1:** **~820–840 líneas menos**, sin tocar modo Manga, scrapers JS, runtime nativo ni `supabase/`.
