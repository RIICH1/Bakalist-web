# Auditoría BakaList - Solo Manga - 100% Kotlin

- **Fecha:** 2026-12-04
- **Alcance:** Kotlin nativo Android (Jetpack Compose) · única fuente de datos MangaUpdates vía backend `bakalist.onrender.com`. Solo manga/manhwa/manhua. No se audita `mihon-main/` (fork de referencia, gitignored).
- **Archivos `.kt` auditados (reales, leídos del repo):**
  - `app/src/main/java/com/riich1/bakalist/presentation/components/CoverCard.kt`
  - `app/src/main/java/com/riich1/bakalist/core/data/mapper/Mappers.kt`
  - `app/src/main/java/com/riich1/bakalist/core/data/repository/ReleasesRepositoryImpl.kt`
  - `app/src/main/java/com/riich1/bakalist/core/data/repository/RankingRepositoryImpl.kt`
  - `app/src/main/java/com/riich1/bakalist/core/data/repository/SeriesRepositoryImpl.kt`
  - `app/src/main/java/com/riich1/bakalist/core/data/remote/NetworkModule.kt`
  - `app/src/main/java/com/riich1/bakalist/core/data/remote/api/MangaUpdatesApi.kt`
  - `app/src/main/java/com/riich1/bakalist/core/data/remote/dto/SeriesDto.kt`
  - `app/src/main/java/com/riich1/bakalist/core/data/remote/dto/ReleaseDto.kt`
  - `app/src/main/java/com/riich1/bakalist/presentation/releases/ReleasesViewModel.kt`
  - `app/src/main/java/com/riich1/bakalist/presentation/ranking/RankingViewModel.kt`
  - `app/src/main/java/com/riich1/bakalist/presentation/detail/SeriesDetailScreen.kt`
  - `app/src/main/java/com/riich1/bakalist/presentation/mylist/MyListItemRow.kt`
  - `app/src/main/java/com/riich1/bakalist/presentation/explore/ExploreItem.kt`
  - `app/src/main/java/com/riich1/bakalist/presentation/components/ReleaseRow.kt`
  - `app/src/main/java/com/riich1/bakalist/presentation/ranking/RankingItemRow.kt`
  - `app/build.gradle.kts`, `app/src/test/java/com/riich1/bakalist/BuildConfigTest.kt`

- **Resumen ejecutivo:**
  1. **Portadas rotas fuera de Releases**: la conversión de URL relativa→absoluta (`absoluteCover`) solo existe en `ReleasesRepositoryImpl`; Ranking, Búsqueda, Detalle y Mi Lista guardan la URL cruda → Coil no carga y queda hueco.
  2. **Banderas**: 5 copias de `originFlag()` con mapeos incompatibles; el Detalle espera nombres en minúscula pero el mapper devuelve códigos `JP/KR/CN` → la bandera del Detalle **nunca** aparece. Además son emojis que no renderizan en muchos Android.
  3. **Cacheo**: Ranking vive solo en memoria (`StateFlow`), sin OkHttp Cache, sin TTL ni deduplicación de peticiones en vuelo.
  4. **Escalabilidad**: no hay interfaz de fuente (`MangaSource`); URLs y heurísticas de origen están dispersas/hardcodeadas.

---

## 1. Portadas

### [CRÍTICA] La URL de portada relativa solo se vuelve absoluta en Releases; en el resto queda rota
- **Archivo(s):**
  - `core/data/repository/ReleasesRepositoryImpl.kt` (`absoluteCover`, línea 39-44)
  - `core/data/mapper/Mappers.kt` (`SeriesRecordDto.toEntity` línea 80 `coverUrl = image`; `RankingItemDto.toRankingItem` línea 117 `cover?.original ?: cover?.thumb`)
  - `core/data/repository/SeriesRepositoryImpl.kt` (`search`/`detail` usan `toEntity` sin normalizar)
- **Evidencia (Kotlin real):**
  ```kotlin
  // ReleasesRepositoryImpl.kt:39
  // Convierte rutas relativas (/api/cover?...) en absolutas para Coil.
  private fun absoluteCover(path: String?): String? {
      if (path.isNullOrBlank()) return null
      if (path.startsWith("http://") || path.startsWith("https://")) return path
      return BuildConfig.API_BASE_URL.trimEnd('/') + path
  }
  ```
  ```kotlin
  // Mappers.kt:80  (búsqueda / detalle — SIN absoluteCover)
  coverUrl = image,
  // Mappers.kt:117 (ranking — SIN absoluteCover)
  coverUrl = cover?.original ?: cover?.thumb,
  ```
- **Causa raíz:** el backend devuelve portadas como rutas relativas (`/api/cover?...`), tal como reconoce el propio comentario de `ReleasesRepositoryImpl`. Solo Releases las normaliza; Búsqueda (`SeriesRecordDto.toEntity`), Ranking (`RankingItemDto.toRankingItem`) y Detalle (que reutiliza `Series.coverUrl` de Room) persisten la cadena relativa. Coil recibe `/api/cover?...` sin host → falla la carga y no hay placeholder.
- **Impacto:** **CRÍTICA** (UX). Portadas en blanco en Ranking, Búsqueda, Detalle y Mi Lista; solo Releases las ve.
- **Solución (Kotlin):** centralizar la resolución en un único helper y aplicarlo en el mapper (una sola vez), no en cada repositorio.
  ```kotlin
  // core/data/remote/MangaCoverUrl.kt
  object MangaCoverUrl {
      fun resolve(raw: String?): String? {
          if (raw.isNullOrBlank()) return null
          val absolute = when {
              raw.startsWith("http://") || raw.startsWith("https://") -> raw
              else -> BuildConfig.API_BASE_URL.trimEnd('/') + raw
          }
          val proxy = BuildConfig.IMAGE_PROXY_URL
          return if (proxy.isBlank()) absolute
          else proxy.trimEnd('/') + "?url=" + java.net.URLEncoder.encode(absolute, "UTF-8")
      }
  }
  ```
  ```kotlin
  // Mappers.kt (parche mínimo)
  coverUrl = MangaCoverUrl.resolve(image),                       // SeriesRecordDto.toEntity
  coverUrl = MangaCoverUrl.resolve(cover?.original ?: cover?.thumb) // RankingItemDto.toRankingItem
  ```
  `ReleasesRepositoryImpl.absoluteCover` se elimina y se llama `MangaCoverUrl.resolve(cover)`.
- **Riesgo si no se corrige:** el 80% de las pantallas se ven sin portada; el usuario percibe la app como “rota” aunque el backend esté sano.

### [ALTA] `CoverCard` no maneja estados Loading/Error/placeholder ni evita recargas
- **Archivo(s):** `presentation/components/CoverCard.kt` (único `AsyncImage` de portadas, usado por MyList, Explore, Release, Ranking, Agenda, Detalle, Search).
- **Evidencia (Kotlin real):**
  ```kotlin
  // CoverCard.kt:31
  AsyncImage(
      model = coverUrl,
      contentDescription = title,
      contentScale = ContentScale.Crop,
      modifier = Modifier.fillMaxSize(),
  )
  ```
- **Causa raíz:** `AsyncImage` sin `ImageRequest` (sin `crossfade`, sin `size`, sin `referrer`/header), sin `placeholder`/`error` y sin `onState`. Si la URL es `null`/vacía o da 403/hotlink, queda un hueco blanco o un spinner que nunca termina; en `LazyColumn`/`LazyVerticalGrid` cada recomposición puede reintentar.
- **Impacto:** **ALTA** (UX/rendimiento). Huecos blancos, parpadeo, y posible loop de reintentos al hacer scroll.
- **Solución (Kotlin):** un único `MangaCover()` reutilizable en toda la app (reemplaza a `CoverCard`).
  ```kotlin
  // presentation/components/MangaCover.kt
  @Composable
  fun MangaCover(
      url: String?,
      title: String,
      modifier: Modifier = Modifier,
      contentScale: ContentScale = ContentScale.Crop,
      shape: Shape = RoundedCornerShape(10.dp),
  ) {
      val context = LocalContext.current
      val placeholder = painterResource(R.drawable.ic_cover_placeholder)
      var state by remember(url) { mutableStateOf<AsyncImagePainter.State>(AsyncImagePainter.State.Loading) }
      val resolved = remember(url) { MangaCoverUrl.resolve(url) }

      Card(modifier = modifier, shape = shape,
           colors = CardDefaults.cardColors(containerColor = Surface)) {
          Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
              if (resolved == null) {
                  Image(placeholder, contentDescription = title, contentScale = contentScale,
                        modifier = Modifier.fillMaxSize())
              } else {
                  val request = remember(resolved) {
                      ImageRequest.Builder(context)
                          .data(resolved)
                          .crossfade(true)
                          .size(coil3.size.Size(200, 280)) // decodifica a tamaño de tarjeta, no al original
                          .diskCacheKey(resolved)
                          .headers(coil3.network.Headers.Builder()
                              .add("Referer", "https://www.mangaupdates.com/").build())
                          .build()
                  }
                  AsyncImage(
                      model = request,
                      contentDescription = title,
                      contentScale = contentScale,
                      modifier = Modifier.fillMaxSize(),
                      onState = { state = it },
                  )
                  when (state) {
                      is AsyncImagePainter.State.Loading ->
                          CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                      is AsyncImagePainter.State.Error ->
                          Image(placeholder, contentDescription = "$title (portada no disponible)",
                                contentScale = contentScale, modifier = Modifier.fillMaxSize())
                      else -> Unit
                  }
              }
          }
      }
  }
  ```
  Reemplazo en `ReleasesScreen` (grid) y en `SeriesDetailScreen`:
  ```kotlin
  // ReleasesScreen.kt:393 (antes CoverCard(release.coverUrl, ...))
  gridItems(covers, key = { it.id }) { release ->
      MangaCover(
          url = release.coverUrl,
          title = release.seriesTitle ?: release.title,
          modifier = Modifier.size(width = 100.dp, height = 133.dp),
      )
  }
  ```
  ```kotlin
  // SeriesDetailScreen.kt:204 (antes CoverCard(...))
  MangaCover(
      url = series.coverUrl,
      title = series.title,
      modifier = Modifier.align(Alignment.CenterHorizontally).size(width = 140.dp, height = 190.dp),
  )
  ```
- **Riesgo si no se corrige:** huecos blancos permanentes, spinner infinito y recargas en loop al desplazarse; mala accesibilidad (sin fallback) y picos de memoria por decodificar 100 portadas a resolución completa.

> Nota de alcance: `AccountScreen.kt:195` y los lectores (`LongStripReader`, `PagedRtlReader`, `CombatScreen`) usan `AsyncImage` propio (avatar/páginas/monstruo). No son portadas de manga; se dejan fuera de `MangaCover` para no romper el lector.

---

## 2. Banderas

### [CRÍTICA] Cinco `originFlag()` duplicadas con mapeos incompatibles: la del Detalle nunca coincide
- **Archivo(s):**
  - `presentation/detail/SeriesDetailScreen.kt:501` (`originFlag`)
  - `presentation/mylist/MyListItemRow.kt:202`
  - `presentation/explore/ExploreItem.kt:111`
  - `presentation/components/ReleaseRow.kt:154`
  - `presentation/ranking/RankingItemRow.kt:148`
- **Evidencia (Kotlin real):**
  ```kotlin
  // SeriesDetailScreen.kt:501  (espera NOMBRES en minúscula)
  private fun originFlag(origin: String?): String? = when (origin?.lowercase()) {
      "corea", "korea", "south korea" -> "🇰🇷"
      "japón", "japon", "japan" -> "🇯🇵"
      "china" -> "🇨🇳"
      ...
  }
  ```
  ```kotlin
  // MyListItemRow.kt:202 / ExploreItem.kt:111 / ReleaseRow.kt:154 / RankingItemRow.kt:148
  private fun originFlag(origin: String?): String = when (origin) {
      "KR" -> "🇰🇷"; "JP" -> "🇯🇵"; "CN" -> "🇨🇳"; else -> ""
  }
  ```
  ```kotlin
  // Mappers.kt:189  (lo que realmente se persiste)
  private fun inferOrigin(...): String? = when {
      KR_PUBLISHERS.any { joined.contains(it) } -> "KR"
      JP_PUBLISHERS.any { joined.contains(it) } -> "JP"
      CN_PUBLISHERS.any { joined.contains(it) } -> "CN"
      else -> null
  }
  ```
- **Causa raíz:** `inferOrigin` guarda **códigos** `"JP"/"KR"/"CN"`, pero `SeriesDetailScreen.originFlag` compara contra **nombres completos** (`"japón"`, `"korea"`, `"china"`). Como `"jp" != "japón"`, el `when` del Detalle cae a `null` → **la bandera del Detalle no aparece nunca**. Las otras 4 copias usan códigos y sí funcionan, pero están duplicadas (5 fuentes de verdad).
- **Impacto:** **CRÍTICA** (UX). Bandera ausente en Detalle; inconsistencia entre pantallas; mantenimiento frágil (cada cambio se hace en 5 lugares).
- **Solución (Kotlin):** un único enum + mapeo normalizado + composable de bandera.
  ```kotlin
  // core/domain/model/MangaOrigin.kt
  enum class MangaOrigin(val code: String, val label: String, val typeLabel: String) {
      JAPAN("JP", "Japón", "Manga"),
      KOREA("KR", "Corea del Sur", "Manhwa"),
      CHINA("CN", "China", "Manhua"),
      UNKNOWN("UNKNOWN", "Desconocido", "Manga")
  }

  fun String?.toMangaOrigin(): MangaOrigin = when (this?.trim()?.lowercase()) {
      "jp", "jpn", "japan", "japón", "japon" -> MangaOrigin.JAPAN
      "kr", "kor", "korea", "south korea", "corea", "corea del sur" -> MangaOrigin.KOREA
      "cn", "chn", "china" -> MangaOrigin.CHINA
      else -> MangaOrigin.UNKNOWN
  }
  ```
  ```kotlin
  // presentation/components/OriginFlag.kt  (Canvas puro, sin PNG ni dependencias)
  @Composable
  fun OriginFlag(origin: MangaOrigin, modifier: Modifier = Modifier) {
      val desc = origin.label
      Canvas(modifier = modifier.size(20.dp, 14.dp).clip(RoundedCornerShape(2.dp))
          .semantics { contentDescription = desc }) {
          when (origin) {
              MangaOrigin.JAPAN -> { drawRect(Color.White); drawCircle(Color(0xFFBC002D), radius = size.minDimension * 0.30f) }
              MangaOrigin.CHINA -> { drawRect(Color(0xFFDE2910)); drawCircle(Color(0xFFFFDE00), radius = size.minDimension * 0.12f, center = center.translate(-size.width*0.28f, -size.height*0.22f)) }
              MangaOrigin.KOREA -> { drawRect(Color.White); drawCircle(Color(0xFFCD2E3A), radius = size.minDimension*0.26f, center = center.translate(-size.width*0.18f,0f)); drawCircle(Color(0xFF0047A0), radius = size.minDimension*0.26f, center = center.translate(size.width*0.18f,0f)) }
              MangaOrigin.UNKNOWN -> drawRect(Color(0xFF9E9E9E))
          }
      }
  }
  ```
  Reemplazo (ejemplo en `ReleaseRow.kt`, y análogo en los otros 4):
  ```kotlin
  // antes: val flag = originFlag(release.origin); buildString { if (flag.isNotEmpty()) append("$flag ") ... }
  Row(verticalAlignment = Alignment.CenterVertically) {
      OriginFlag(release.origin.toMangaOrigin())
      Spacer(Modifier.width(6.dp))
      Text(release.seriesTitle ?: release.title, /* ... */)
  }
  ```
  Tabla de mapeo resultante (`toMangaOrigin`): `jp/jpn/japan/japón/japon→JAPAN`, `kr/kor/korea/south korea/corea/corea del sur→KOREA`, `cn/chn/china→CHINA`, resto→`UNKNOWN`.
- **Riesgo si no se corrige:** bandera ausente en Detalle y, en dispositivos sin emoji de bandera (muchos Android/AOSP), las demás se ven como `JP`/`KR`/`CN` o cuadrado vacío.

### [ALTA] Emojis de bandera como único indicador (no renderizan en Android)
- **Archivo(s):** las 5 funciones `originFlag` citadas; se renderizan dentro de `Text(buildString { ... append("$flag ") ... })`.
- **Evidencia (Kotlin real):** `MyListItemRow.kt:75`, `ExploreItem.kt:64`, `ReleaseRow.kt:77`, `RankingItemRow.kt:77`, `SeriesDetailScreen.kt:117` — todos concatenan el emoji en un `Text`.
- **Causa raíz:** la fuente del sistema no siempre incluye glifos de banderas (Regional Indicator Symbols); en AOSP/emuladores se muestran como letras o tofu.
- **Impacto:** **ALTA** (UX). Indicador de origen no visible o ilegible en parte del parque de dispositivos.
- **Solución (Kotlin):** `OriginFlag()` en Canvas (arriba) + `contentDescription` accesible. Prohibido emoji como único indicador.
- **Riesgo si no se corrige:** el usuario no distingue manga/manhwa/manhua en muchos teléfonos reales.

### [MEDIA] `inferOrigin` es heurística por editorial y devuelve `null` con frecuencia
- **Archivo(s):** `core/data/mapper/Mappers.kt:185-201`.
- **Evidencia (Kotlin real):** listas `KR_PUBLISHERS/JP_PUBLISHERS/CN_PUBLISHERS` y `else -> null`.
- **Causa raíz:** si la editorial no está en la lista (o MangaUpdates no la trae), el origen queda `null` → sin bandera.
- **Impacto:** **MEDIA** (datos). Cobertura parcial del origen.
- **Solución (Kotlin):** `toMangaOrigin()` ya devuelve `UNKNOWN` (bandera neutra) en vez de vacío; ampliar las listas de editoriales en un solo lugar (`Mappers.kt`).
- **Riesgo si no se corrige:** muchas series sin origen visible; el usuario asume que falta dato.

---

## 3. Cacheo

### [ALTA] Ranking no persistido: vive en un `StateFlow` en memoria
- **Archivo(s):** `core/data/repository/RankingRepositoryImpl.kt`.
- **Evidencia (Kotlin real):**
  ```kotlin
  // RankingRepositoryImpl.kt:19
  private val _items = MutableStateFlow<List<RankingItem>>(emptyList())
  ...
  override fun rankingFlow(mode: String): Flow<List<RankingItem>> = _items.asStateFlow()
  ```
- **Causa raíz:** `RankingItem` no se persiste en Room; el `StateFlow` se pierde al destruir el ViewModel (rotación, cambio de pestaña, salir y volver). Rompe el SSOT offline que sí tienen Releases/MyList.
- **Impacto:** **ALTA** (datos/UX). Ranking vacío o recarga completa cada vez; inconsistente con el resto.
- **Solución (Kotlin):** persistir `RankingItem` en Room (tabla + DAO) y exponer `Flow` desde Room; `refresh()` hace upsert. Fragmento mínimo:
  ```kotlin
  // entity/Ranking.kt (nueva)
  @Entity(tableName = "ranking")
  data class RankingEntity(
      @PrimaryKey val seriesId: Long,
      val mode: String, val rank: Int, val title: String,
      val coverUrl: String?, val origin: String?, val type: String?,
      val genresJson: String, val rating: Double?, val cachedAt: Long,
  )
  // RankingRepositoryImpl
  override fun rankingFlow(mode: String): Flow<List<RankingItem>> =
      rankingDao.observe(mode).map { it.toDomain() }
  override suspend fun refresh(mode: String) = runCatching {
      val items = api.ranking(mode).results.mapNotNull { it.toRankingItem() }
      rankingDao.upsert(items.map { it.toEntity(mode, now()) }); Unit
  }
  ```
- **Riesgo si no se corrige:** el ranking “desaparece” al navegar; el usuario lo ve como bug de datos.

### [ALTA] No hay caché HTTP (OkHttp `Cache`), `Cache-Control` ni `ETag`
- **Archivo(s):** `core/data/remote/NetworkModule.kt` (`createApi`).
- **Evidencia (Kotlin real):**
  ```kotlin
  // NetworkModule.kt:77
  val clientBuilder = OkHttpClient.Builder()
      .addInterceptor(logging)
      .connectTimeout(30, TimeUnit.SECONDS)
      .readTimeout(60, TimeUnit.SECONDS)
      .writeTimeout(60, TimeUnit.SECONDS)
  // ... no hay .cache(...) ni interceptor de caché
  ```
- **Causa raíz:** el `OkHttpClient` no instancia `Cache` ni añade interceptor que respete `Cache-Control`/`ETag`; cada llamada va a red.
- **Impacto:** **ALTA** (rendimiento/datos). Re-fetcheo constante, latencia en cold-start de Render, y riesgo de datos “stale” sin control.
- **Solución (Kotlin):**
  ```kotlin
  import okhttp3.Cache
  // en createApi(...)
  .cache(Cache(java.io.File(context.cacheDir, "http_cache"), 50L * 1024 * 1024))
  .addInterceptor { chain ->
      val req = chain.request().newBuilder()
          .header("Cache-Control", "max-age=300, stale-while-revalidate=600") // TTL por endpoint
          .build()
      chain.proceed(req)
  }
  ```
- **Riesgo si no se corrige:** consumo de datos y latencia innecesarios; sin revalidación controlada.

### [ALTA] Sin TTL, sin deduplicación de peticiones en vuelo, `refresh()` en cada `init`
- **Archivo(s):** `presentation/releases/ReleasesViewModel.kt:53-78`, `presentation/ranking/RankingViewModel.kt:42-62`.
- **Evidencia (Kotlin real):**
  ```kotlin
  // ReleasesViewModel.kt:53
  init {
      refresh()               // dispara red cada vez que se entra a la pestaña
      ...
  }
  ```
  ```kotlin
  // RankingViewModel.kt:53
  private fun load(category: RankingCategory) {
      _loading.value = true
      getRankingUseCase(category.wire)          // refresh (red)
      runCatching { _raw.value = getRankingUseCase.flow(category.wire).first() } // + lectura
  }
  ```
- **Causa raíz:** no hay `CacheManager` con TTL ni mapa de in-flight; al volver a una pestaña se relanza la petición aunque haya dato fresco; `RankingViewModel` hace doble trabajo (refresh + `first()`).
- **Impacto:** **ALTA** (rendimiento/escalabilidad). Peticiones duplicadas, parpadeos, y “vie, 27 nov” con datos del 26 si no se revalida.
- **Solución (Kotlin):** `CacheManager` con TTL + deduplicación por `Mutex`/in-flight, y stale-while-revalidate.
  ```kotlin
  // core/data/cache/CacheManager.kt
  class CacheManager {
      private data class Entry(val value: Any?, val expiresAt: Long)
      private val store = java.util.concurrent.ConcurrentHashMap<String, Entry>()
      private val inflight = java.util.concurrent.ConcurrentHashMap<String, kotlinx.coroutines.CompletableDeferred<Any?>>()
      private val mutex = kotlinx.coroutines.sync.Mutex()

      suspend fun <T> get(key: String, ttlMs: Long, fetch: suspend () -> T): T {
          store[key]?.let { if (System.currentTimeMillis() < it.expiresAt) return@get it.value as T }
          mutex.lock()
          try {
              val existing = inflight[key]
              if (existing != null) return existing.await() as T
              val def = kotlinx.coroutines.CompletableDeferred<Any?>()
              inflight[key] = def
              val v = fetch()
              store[key] = Entry(v, System.currentTimeMillis() + ttlMs)
              def.complete(v)
              return v
          } finally { mutex.unlock(); inflight.remove(key) }
      }
      fun invalidate(prefix: String) { store.keys.filter { it.startsWith(prefix) }.forEach { store.remove(it) } }
  }
  ```
  Uso en `ReleasesViewModel` (TTL 5–10 min) y `RankingViewModel` (TTL medio, invalidar al cambiar filtros):
  ```kotlin
  // ReleasesViewModel.init
  viewModelScope.launch {
      val cached = cache.get("releases:0", 5 * 60_000L) { getReleasesUseCase(page = 0) }
      // mostrar cached y revalidar en background sin bloquear UI
  }
  ```
- **Riesgo si no se corrige:** peticiones redundantes, datos stale sin indicador, y peor percepción de velocidad.

### [MEDIA] Zona horaria hardcodeada a Argentina en dos capas
- **Archivo(s):** `core/data/mapper/Mappers.kt:173` (`ARG_TZ`), `presentation/releases/ReleasesViewModel.kt:102` (`TZ`).
- **Evidencia (Kotlin real):** `private val ARG_TZ = ZoneId.of("America/Argentina/Buenos_Aires")` y `private val TZ = ZoneId.of("America/Argentina/Buenos_Aires")`.
- **Causa raíz:** TZ fija; el manejo de `Instant`/`OffsetDateTime` es correcto, pero no usa la TZ del dispositivo.
- **Impacto:** **MEDIA** (datos). Agrupación por día puede correr fechas para usuarios en otra zona.
- **Solución (Kotlin):** inyectar `ZoneId.systemDefault()` (o configurable) en un único `TimeProvider`.
- **Riesgo si no se corrige:** “Hoy/Ayer” incorrecto para usuarios fuera de Argentina.

---

## 4. Flexibilidad / Escalabilidad

### [ALTA] No existe interfaz de fuente; los repos están atados a `MangaUpdatesApi`
- **Archivo(s):** `core/data/repository/*RepositoryImpl.kt`, `core/domain/repository/*`.
- **Evidencia (Kotlin real):** `class RankingRepositoryImpl(private val api: MangaUpdatesApi, ...)`, `class ReleasesRepositoryImpl(private val api: MangaUpdatesApi, ...)`, `class SeriesRepositoryImpl(private val api: MangaUpdatesApi, ...)`.
- **Causa raíz:** no hay `interface MangaSource`; agregar otra fuente mañana obliga a tocar cada repositorio.
- **Impacto:** **ALTA** (escalabilidad/mantenibilidad).
- **Solución (Kotlin):**
  ```kotlin
  interface MangaSource {
      val id: String // "mangaupdates"
      suspend fun getReleases(page: Int): Result<List<Release>>
      suspend fun getRanking(filters: RankingFilters): Result<List<Manga>>
      suspend fun getDetail(id: Long): Result<MangaDetail>
  }
  ```
  `MangaUpdatesSource : MangaSource` encapsula `MangaUpdatesApi` + mappers; los repos dependen de `MangaSource`, no del DTO/API.
- **Riesgo si no se corrige:** cada nueva fuente es un refactor transversal; deuda que crece con el producto.

### [MEDIA] URLs hardcodeadas fuera de `BuildConfig`
- **Archivo(s):** `core/data/repository/SourceRepositoryImpl.kt:35` (`"https://mangadex.org"`), `presentation/detail/SeriesDetailScreen.kt:140-141` (`"https://mangadex.org"` / `"https://www.mangaupdates.com"`).
- **Evidencia (Kotlin real):**
  ```kotlin
  // SourceRepositoryImpl.kt:35
  baseUrl = "https://mangadex.org",
  ```
  ```kotlin
  // SeriesDetailScreen.kt:140
  if (it.sourceId?.startsWith("ext:") == true) "https://mangadex.org"
  else "https://www.mangaupdates.com"
  ```
- **Causa raíz:** URLs base dispersas; `API_BASE_URL` sí está en `BuildConfig` (bien), pero no hay `IMAGE_PROXY_URL` ni constantes para el resto.
- **Impacto:** **MEDIA** (mantenibilidad). Cambiar de host obliga a buscar en varios `.kt`.
- **Solución (Kotlin):** añadir `buildConfigField("String","IMAGE_PROXY_URL","\"\"")` y constantes en `core/` (`RemoteConfig`). Nunca hardcodear proxy en el Composable.
- **Riesgo si no se corrige:** configuración fragmentada; errores al apuntar a otro entorno.

### [MEDIA] Tipado débil con `JsonObject`/`buildJsonObject` en payloads
- **Archivo(s):** `core/data/repository/ListsRepositoryImpl.kt:88-148` (`buildJsonObject { ... }`), `core/domain/backup/BackupSchema.kt` (`JsonObject?`).
- **Evidencia (Kotlin real):** `payloadJson = buildJsonObject { ... }` repetido en 4 ramas.
- **Causa raíz:** payloads construidos a mano en vez de DTOs `@Serializable`; `BackupSchema` usa `JsonObject?` para estado RPG.
- **Impacto:** **MEDIA** (mantenibilidad). Errores de serialización no detectados en compilación.
- **Solución (Kotlin):** crear `data class ListSeriesUpdateDto(...)` `@Serializable` y reemplazar `buildJsonObject`; tipar el backup con modelos concretos.
- **Riesgo si no se corrige:** bugs de JSON silenciosos y difíciles de testear.

### [BAJA] Composables/ViewModel largos
- **Archivo(s):** `presentation/detail/SeriesDetailScreen.kt` (556 líneas), `presentation/releases/ReleasesViewModel.kt` (171), `presentation/ranking/RankingViewModel.kt` (104).
- **Causa raíz:** UI + maquetado + lógica en un archivo; difícil de testear y reusar.
- **Impacto:** **BAJA** (mantenibilidad).
- **Solución (Kotlin):** extraer secciones (`DetailHeader`, `StatsRow`, `MetadataLine`) y `RankingFilters.kt` centralizado. Refactor por fases, sin romper.
- **Riesgo si no se corrige:** fricción al evolucionar; merges conflictivos.

> Nota: `versionName`/`versionCode` ya están alineados (`10.5.9` / `10509`, ver `BuildConfigTest.kt`), no es un hallazgo abierto.

---

## Checklist Priorizada

- [ ] **P0** — Normalizar URL de portada en el mapper (`MangaCoverUrl.resolve`) para Ranking/Búsqueda/Detalle/Mi Lista. `Mappers.kt` (+`MangaCoverUrl.kt`). **S** · sin romper (aditivo).
- [ ] **P0** — Reemplazar `CoverCard` por `MangaCover` con placeholder/error/crossfade/referrer. `CoverCard.kt`→`MangaCover.kt` + callers. **M** · sin romper (mismo contrato).
- [ ] **P0** — Unificar banderas: `MangaOrigin.kt` + `OriginFlag.kt` + `toMangaOrigin()`; eliminar las 5 `originFlag`. **M** · sin romper.
- [ ] **P1** — Persistir Ranking en Room (SSOT offline). `RankingRepositoryImpl.kt` + entity/DAO. **L** · sin romper (Room aditivo).
- [ ] **P1** — Añadir `OkHttp Cache` + interceptor `Cache-Control`/`ETag`. `NetworkModule.kt`. **S** · sin romper.
- [ ] **P1** — `CacheManager` con TTL + deduplicación in-flight; stale-while-revalidate en Releases/Ranking. **M** · sin romper.
- [ ] **P1** — `TimeProvider` con `ZoneId.systemDefault()` en `Mappers.kt` y `ReleasesViewModel.kt`. **S** · sin romper.
- [ ] **P2** — `interface MangaSource` + `MangaUpdatesSource`; repos dependen de la interfaz. **L** · gradual.
- [ ] **P2** — `IMAGE_PROXY_URL` en `BuildConfig` + `RemoteConfig`; sacar URLs hardcodeadas. **S** · sin romper.
- [ ] **P2** — DTOs `@Serializable` para payloads de listas (reemplazar `buildJsonObject`). **M** · sin romper.
- [ ] **P3** — Extraer composables de `SeriesDetailScreen` y centralizar `RankingFilters.kt`. **M** · gradual.
- [ ] **P3** — Tests instrumentados de portadas/banderas (Robolectric + Compose). **S** · aditivo.

## Qué NO hacer
- No proponer soluciones en otro lenguaje (JS/TS/React/Python): todo en Kotlin.
- No cambiar el alcance a anime/novela/donghua: solo manga/manhwa/manhua.
- No usar emojis de bandera como único indicador.
- No hardcodear el proxy de imágenes dentro de `MangaCover`/`CoverCard`: debe salir de `BuildConfig.IMAGE_PROXY_URL`.
- No reescribir la app ni refactor “big bang”: parches mínimos, modulares y reversibles.
- No borrar Room ni el token al fallar la sesión (ya hay banner + caché): mantener ese comportamiento.
- No tocar el lector (`LongStripReader`/`PagedRtlReader`) ni el avatar con `MangaCover`: tienen `AsyncImage` propio.
- No añadir features nuevas (comentarios, alertas, deep links) en este ciclo de auditoría.