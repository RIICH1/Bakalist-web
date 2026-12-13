package __APP_ID__

import android.app.Application
import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import dalvik.system.DexClassLoader
import eu.kanade.tachiyomi.network.HttpException
import eu.kanade.tachiyomi.network.NetworkHelper
import eu.kanade.tachiyomi.source.CatalogueSource
import eu.kanade.tachiyomi.source.Source
import eu.kanade.tachiyomi.source.SourceFactory
import eu.kanade.tachiyomi.source.model.FilterList
import eu.kanade.tachiyomi.source.model.MangasPage
import eu.kanade.tachiyomi.source.model.Page
import eu.kanade.tachiyomi.source.model.SChapter
import eu.kanade.tachiyomi.source.model.SManga
import eu.kanade.tachiyomi.source.online.HttpSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.json.Json
import org.json.JSONArray
import org.json.JSONObject
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.InjektRegistrar
import uy.kohesive.injekt.api.addSingletonFactory
import java.io.File
import java.net.URI
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

object TachiyomiRuntimeBridge {
    private const val TAG = "TachiyomiRuntimeBridge"
    private val bootstrapped = AtomicBoolean(false)

    data class LoadedSourceEntry(
        val source: Source,
        val packageName: String,
        val apkPath: String,
        val className: String,
        val classLoader: ClassLoader,
    )

    private val sourcesById = ConcurrentHashMap<String, LoadedSourceEntry>()
    private val sourcesByPackage = ConcurrentHashMap<String, List<LoadedSourceEntry>>()

    @Synchronized
    fun ensureBootstrapped(context: Context) {
        if (bootstrapped.get()) return
        val appCtx = context.applicationContext
        val application = appCtx as? Application
        val networkHelper = NetworkHelper(appCtx)
        val jsonInstance = Json {
            ignoreUnknownKeys = true
            explicitNulls = false
            encodeDefaults = true
            isLenient = true
        }

        val registrar: InjektRegistrar = Injekt
        if (application != null) {
            try {
                registrar.addSingletonFactory<Application> { application }
            } catch (t: Throwable) {
                Log.w(TAG, "Application binding already registered: ${t.message}")
            }
        }
        try {
            registrar.addSingletonFactory<Context> { appCtx }
        } catch (t: Throwable) {
            Log.w(TAG, "Context binding already registered: ${t.message}")
        }
        try {
            registrar.addSingletonFactory<NetworkHelper> { networkHelper }
        } catch (t: Throwable) {
            Log.w(TAG, "NetworkHelper binding already registered: ${t.message}")
        }
        try {
            registrar.addSingletonFactory<Json> { jsonInstance }
        } catch (t: Throwable) {
            Log.w(TAG, "Json binding already registered: ${t.message}")
        }

        bootstrapped.set(true)
    }

    fun inspectExtension(context: Context, packageName: String?, apkPath: String?): JSONObject {
        ensureBootstrapped(context)
        val resolved = resolveApkAndClass(context, packageName, apkPath, null)
        val out = JSONObject()
        out.put("packageName", resolved.packageName)
        out.put("apkPath", resolved.apkPath)
        out.put("sourceClassName", resolved.classNames.firstOrNull() ?: "")
        out.put("sourceClassNames", JSONArray(resolved.classNames))
        out.put("appName", resolved.appName)
        out.put("versionName", resolved.versionName)
        out.put("versionCode", resolved.versionCode)
        return out
    }

    fun loadExtension(
        context: Context,
        packageName: String?,
        apkPath: String?,
        className: String?,
    ): JSONObject {
        ensureBootstrapped(context)
        val resolved = resolveApkAndClass(context, packageName, apkPath, className)
        if (resolved.apkPath.isBlank()) {
            throw IllegalArgumentException("No se encontró el APK de la extensión (${packageName ?: "sin paquete"}). Asegúrate de que esté instalada.")
        }
        if (resolved.classNames.isEmpty()) {
            throw IllegalArgumentException("La extensión ${resolved.packageName} no declara tachiyomi.extension.class en su manifiesto.")
        }

        val cached = sourcesByPackage[resolved.packageName]
        if (!cached.isNullOrEmpty() && cached.first().apkPath == resolved.apkPath) {
            return buildLoadResultJson(resolved, cached)
        }

        val apkFile = File(resolved.apkPath)
        if (!apkFile.exists()) {
            throw IllegalStateException("El archivo APK no existe en disco: ${resolved.apkPath}")
        }

        val safeDirName = resolved.packageName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val optimizedDir = File(context.codeCacheDir, "tachiyomi_odex/$safeDirName").apply {
            mkdirs()
        }

        val dexClassLoader = DexClassLoader(
            resolved.apkPath,
            optimizedDir.absolutePath,
            resolved.nativeLibDir,
            context.classLoader,
        )

        val loadedEntries = mutableListOf<LoadedSourceEntry>()
        val classErrors = mutableListOf<String>()

        for (rawCls in resolved.classNames) {
            try {
                val clazz = Class.forName(rawCls, false, dexClassLoader)
                val ctor = clazz.getDeclaredConstructor().apply { isAccessible = true }
                val instance = ctor.newInstance()
                val instances: List<Source> = when (instance) {
                    is SourceFactory -> instance.createSources()
                    is Source -> listOf(instance)
                    else -> {
                        classErrors.add("$rawCls no implementa Source ni SourceFactory")
                        emptyList()
                    }
                }
                for (src in instances) {
                    val entry = LoadedSourceEntry(
                        source = src,
                        packageName = resolved.packageName,
                        apkPath = resolved.apkPath,
                        className = rawCls,
                        classLoader = dexClassLoader,
                    )
                    loadedEntries.add(entry)
                    sourcesById[src.id.toString()] = entry
                }
            } catch (t: Throwable) {
                val rootMsg = rootCauseMessage(t)
                Log.e(TAG, "Error loading extension class $rawCls: $rootMsg", t)
                classErrors.add("$rawCls: $rootMsg")
            }
        }

        if (loadedEntries.isEmpty()) {
            val reason = if (classErrors.isNotEmpty()) classErrors.joinToString("; ") else "Sin fuentes válidas"
            throw IllegalStateException("No se pudo cargar la extensión ${resolved.packageName}: $reason")
        }

        sourcesByPackage[resolved.packageName] = loadedEntries
        return buildLoadResultJson(resolved, loadedEntries)
    }

    fun listLoadedExtensions(): JSONObject {
        val arr = JSONArray()
        for (entry in sourcesById.values) {
            arr.put(serializeSourceMeta(entry))
        }
        return JSONObject().apply {
            put("sources", arr)
        }
    }

    fun getSourceHeaders(sourceId: String): JSONObject {
        val entry = requireLoadedSource(sourceId)
        val headersObj = JSONObject()
        val src = entry.source
        if (src is HttpSource) {
            try {
                val headers = src.headers
                for (name in headers.names()) {
                    val value = headers[name]
                    if (!value.isNullOrBlank()) {
                        headersObj.put(name, value)
                    }
                }
            } catch (t: Throwable) {
                Log.w(TAG, "No se pudieron leer headers de ${src.name}: ${t.message}")
            }
        }
        return JSONObject().apply {
            put("sourceId", entry.source.id.toString())
            put("baseUrl", (entry.source as? HttpSource)?.baseUrl ?: "")
            put("headers", headersObj)
        }
    }

    fun search(sourceId: String, query: String, page: Int): JSONObject {
        val entry = requireLoadedSource(sourceId)
        val cat = entry.source as? CatalogueSource
            ?: throw IllegalStateException("La fuente ${entry.source.name} no soporta búsqueda de catálogo.")
        val result: MangasPage = executeBlocking(entry.source) {
            cat.getSearchManga(page.coerceAtLeast(1), query, cat.getFilterList())
        }
        return serializeMangasPage(entry, result)
    }

    fun getPopularManga(sourceId: String, page: Int): JSONObject {
        val entry = requireLoadedSource(sourceId)
        val cat = entry.source as? CatalogueSource
            ?: throw IllegalStateException("La fuente ${entry.source.name} no soporta populares.")
        val result: MangasPage = executeBlocking(entry.source) {
            cat.getPopularManga(page.coerceAtLeast(1))
        }
        return serializeMangasPage(entry, result)
    }

    fun getLatestUpdates(sourceId: String, page: Int): JSONObject {
        val entry = requireLoadedSource(sourceId)
        val cat = entry.source as? CatalogueSource
            ?: throw IllegalStateException("La fuente ${entry.source.name} no soporta últimos capítulos.")
        val result: MangasPage = executeBlocking(entry.source) {
            cat.getLatestUpdates(page.coerceAtLeast(1))
        }
        return serializeMangasPage(entry, result)
    }

    fun getMangaDetails(sourceId: String, mangaUrl: String, title: String?): JSONObject {
        val entry = requireLoadedSource(sourceId)
        val manga = SManga.create().apply {
            this.url = normalizeExtensionRelativeUrl(entry.source, mangaUrl)
            this.title = title?.trim().orEmpty()
        }
        val details = executeBlocking(entry.source) {
            entry.source.getMangaDetails(manga)
        }
        if (!safeInitialized(details)) {
            details.url = manga.url
        } else if (runCatching { details.url }.getOrNull().isNullOrBlank()) {
            details.url = manga.url
        }
        return serializeManga(entry, details)
    }

    fun getChapters(sourceId: String, mangaUrl: String, title: String?): JSONObject {
        val entry = requireLoadedSource(sourceId)
        val manga = SManga.create().apply {
            this.url = normalizeExtensionRelativeUrl(entry.source, mangaUrl)
            this.title = title?.trim().orEmpty()
        }
        val chapters = executeBlocking(entry.source) {
            entry.source.getChapterList(manga)
        }
        val arr = JSONArray()
        for (ch in chapters) {
            arr.put(serializeChapter(entry, ch))
        }
        return JSONObject().apply {
            put("sourceId", entry.source.id.toString())
            put("chapters", arr)
        }
    }

    fun getPages(sourceId: String, chapterUrl: String, chapterName: String?): JSONObject {
        val entry = requireLoadedSource(sourceId)
        val chapter = SChapter.create().apply {
            this.url = normalizeExtensionRelativeUrl(entry.source, chapterUrl)
            this.name = chapterName?.trim().orEmpty()
        }
        val pages = executeBlocking(entry.source) {
            entry.source.getPageList(chapter)
        }

        val httpSource = entry.source as? HttpSource
        val resolvedUrls: List<String?> = if (httpSource != null && pages.any { it.imageUrl.isNullOrBlank() && it.url.isNotBlank() }) {
            val sem = Semaphore(4)
            runBlocking(Dispatchers.IO) {
                pages.map { page ->
                    async {
                        if (!page.imageUrl.isNullOrBlank()) {
                            page.imageUrl
                        } else if (page.url.isBlank()) {
                            null
                        } else {
                            sem.withPermit {
                                runCatching { httpSource.getImageUrl(page) }.getOrNull()
                            }
                        }
                    }
                }.awaitAll()
            }
        } else {
            pages.map { it.imageUrl }
        }

        val pagesArr = JSONArray()
        for ((idx, page) in pages.withIndex()) {
            val resolvedImg = resolvedUrls.getOrNull(idx) ?: page.imageUrl
            if (resolvedImg.isNullOrBlank() && page.url.isBlank()) continue
            val obj = JSONObject().apply {
                put("index", page.index)
                put("pageUrl", page.url)
                put("imageUrl", resolvedImg ?: page.url)
            }
            pagesArr.put(obj)
        }

        val headersObj = JSONObject()
        if (httpSource != null) {
            try {
                val headers = httpSource.headers
                for (name in headers.names()) {
                    val value = headers[name]
                    if (!value.isNullOrBlank()) {
                        headersObj.put(name, value)
                    }
                }
            } catch (_: Throwable) {
            }
        }

        return JSONObject().apply {
            put("sourceId", entry.source.id.toString())
            put("baseUrl", httpSource?.baseUrl ?: "")
            put("headers", headersObj)
            put("pages", pagesArr)
        }
    }

    private fun <T> executeBlocking(source: Source, block: suspend () -> T): T {
        val prevCl = Thread.currentThread().contextClassLoader
        return try {
            Thread.currentThread().contextClassLoader = source::class.java.classLoader
            runBlocking(Dispatchers.IO) {
                block()
            }
        } catch (t: Throwable) {
            throw RuntimeException(formatExecutionError(source, t), t)
        } finally {
            Thread.currentThread().contextClassLoader = prevCl
        }
    }

    private fun formatExecutionError(source: Source, t: Throwable): String {
        val root = unwrapCause(t)
        if (root is HttpException) {
            return "HTTP_${root.code}: ${source.name} devolvió código ${root.code}"
        }
        val msg = root.message?.trim().orEmpty()
        if (msg.contains("403") || msg.contains("503") || msg.contains("cloudflare", ignoreCase = true)) {
            return "HTTP_403: ${msg.ifEmpty { "Protección Cloudflare activa en ${source.name}" }}"
        }
        return msg.ifEmpty { root::class.java.simpleName }
    }

    private fun unwrapCause(t: Throwable): Throwable {
        var cur: Throwable = t
        val visited = HashSet<Throwable>()
        while (cur.cause != null && visited.add(cur)) {
            cur = cur.cause!!
        }
        return cur
    }

    private fun rootCauseMessage(t: Throwable): String {
        val root = unwrapCause(t)
        return root.message?.takeIf { it.isNotBlank() } ?: root::class.java.simpleName
    }

    private fun requireLoadedSource(sourceId: String): LoadedSourceEntry {
        val key = sourceId.trim()
        return sourcesById[key]
            ?: throw IllegalStateException("Extensión no cargada en runtime (sourceId=$key). Llama loadExtension primero.")
    }

    private fun normalizeExtensionRelativeUrl(source: Source, rawUrl: String): String {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return trimmed
        if (!trimmed.startsWith("http://", ignoreCase = true) && !trimmed.startsWith("https://", ignoreCase = true)) {
            return trimmed
        }
        val baseUrl = (source as? HttpSource)?.baseUrl?.trim()?.trimEnd('/') ?: return trimmed
        if (trimmed.startsWith(baseUrl, ignoreCase = true)) {
            val rest = trimmed.substring(baseUrl.length)
            return if (rest.startsWith("/")) rest else "/$rest"
        }
        return try {
            val targetUri = URI(trimmed)
            val baseUri = URI(baseUrl)
            if (targetUri.host != null && targetUri.host.equals(baseUri.host, ignoreCase = true)) {
                buildString {
                    append(targetUri.rawPath ?: "/")
                    if (!targetUri.rawQuery.isNullOrEmpty()) {
                        append('?').append(targetUri.rawQuery)
                    }
                    if (!targetUri.rawFragment.isNullOrEmpty()) {
                        append('#').append(targetUri.rawFragment)
                    }
                }
            } else {
                trimmed
            }
        } catch (_: Throwable) {
            trimmed
        }
    }

    private fun safeInitialized(manga: SManga): Boolean {
        return try {
            val field = manga.javaClass.getDeclaredField("url")
            field.isAccessible = true
            field.get(manga) != null
        } catch (_: Throwable) {
            true
        }
    }

    private fun serializeSourceMeta(entry: LoadedSourceEntry): JSONObject {
        val src = entry.source
        val cat = src as? CatalogueSource
        val http = src as? HttpSource
        return JSONObject().apply {
            put("sourceId", src.id.toString())
            put("name", src.name)
            put("lang", src.lang)
            put("baseUrl", http?.baseUrl ?: "")
            put("supportsLatest", cat?.supportsLatest ?: false)
            put("packageName", entry.packageName)
            put("apkPath", entry.apkPath)
            put("className", entry.className)
        }
    }

    private fun buildLoadResultJson(
        resolved: ResolvedApkMetadata,
        entries: List<LoadedSourceEntry>,
    ): JSONObject {
        val arr = JSONArray()
        for (entry in entries) {
            arr.put(serializeSourceMeta(entry))
        }
        val first = entries.first()
        return JSONObject().apply {
            put("packageName", resolved.packageName)
            put("apkPath", resolved.apkPath)
            put("sourceClassName", resolved.classNames.firstOrNull() ?: "")
            put("primarySourceId", first.source.id.toString())
            put("sources", arr)
        }
    }

    private fun serializeMangasPage(entry: LoadedSourceEntry, page: MangasPage): JSONObject {
        val arr = JSONArray()
        for (manga in page.mangas) {
            arr.put(serializeManga(entry, manga))
        }
        return JSONObject().apply {
            put("sourceId", entry.source.id.toString())
            put("hasNextPage", page.hasNextPage)
            put("mangas", arr)
        }
    }

    private fun serializeManga(entry: LoadedSourceEntry, manga: SManga): JSONObject {
        val http = entry.source as? HttpSource
        val rawUrl = runCatching { manga.url }.getOrDefault("")
        val fullUrl = if (http != null && rawUrl.isNotBlank() && !rawUrl.startsWith("http")) {
            "${http.baseUrl.trimEnd('/')}/${rawUrl.trimStart('/')}"
        } else {
            rawUrl
        }
        return JSONObject().apply {
            put("url", rawUrl)
            put("fullUrl", fullUrl)
            put("title", runCatching { manga.title }.getOrDefault(""))
            put("author", manga.author ?: "")
            put("artist", manga.artist ?: "")
            put("description", manga.description ?: "")
            put("genre", manga.genre ?: "")
            put("status", manga.status)
            put("thumbnailUrl", manga.thumbnail_url ?: "")
            put("initialized", manga.initialized)
        }
    }

    private fun serializeChapter(entry: LoadedSourceEntry, ch: SChapter): JSONObject {
        val http = entry.source as? HttpSource
        val rawUrl = runCatching { ch.url }.getOrDefault("")
        val fullUrl = if (http != null && rawUrl.isNotBlank() && !rawUrl.startsWith("http")) {
            "${http.baseUrl.trimEnd('/')}/${rawUrl.trimStart('/')}"
        } else {
            rawUrl
        }
        return JSONObject().apply {
            put("url", rawUrl)
            put("fullUrl", fullUrl)
            put("name", runCatching { ch.name }.getOrDefault(""))
            put("chapterNumber", ch.chapter_number.toDouble())
            put("dateUpload", ch.date_upload)
            put("scanlator", ch.scanlator ?: "")
        }
    }

    private data class ResolvedApkMetadata(
        val packageName: String,
        val apkPath: String,
        val nativeLibDir: String?,
        val classNames: List<String>,
        val appName: String,
        val versionName: String,
        val versionCode: Long,
    )

    @Suppress("DEPRECATION")
    private fun resolveApkAndClass(
        context: Context,
        requestedPkg: String?,
        requestedApkPath: String?,
        requestedClassName: String?,
    ): ResolvedApkMetadata {
        val pm = context.packageManager
        val pkgTrim = requestedPkg?.trim().orEmpty()
        val apkTrim = requestedApkPath?.trim().orEmpty()

        var appInfo: ApplicationInfo? = null
        var pkgInfo: PackageInfo? = null

        if (pkgTrim.isNotEmpty()) {
            pkgInfo = runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    pm.getPackageInfo(pkgTrim, PackageManager.PackageInfoFlags.of(PackageManager.GET_META_DATA.toLong()))
                } else {
                    pm.getPackageInfo(pkgTrim, PackageManager.GET_META_DATA)
                }
            }.getOrNull()
            appInfo = pkgInfo?.applicationInfo
        }

        if (appInfo == null && apkTrim.isNotEmpty() && File(apkTrim).exists()) {
            pkgInfo = runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    pm.getPackageArchiveInfo(apkTrim, PackageManager.PackageInfoFlags.of(PackageManager.GET_META_DATA.toLong()))
                } else {
                    pm.getPackageArchiveInfo(apkTrim, PackageManager.GET_META_DATA)
                }
            }.getOrNull()
            appInfo = pkgInfo?.applicationInfo?.apply {
                sourceDir = apkTrim
                publicSourceDir = apkTrim
            }
        }

        val resolvedPkg = pkgInfo?.packageName ?: appInfo?.packageName ?: pkgTrim
        val resolvedApk = apkTrim.ifEmpty { appInfo?.sourceDir.orEmpty() }
        val nativeLibDir = appInfo?.nativeLibraryDir
        val rawMetaClass = appInfo?.metaData?.getString("tachiyomi.extension.class")?.trim().orEmpty()
        val rawClassInput = requestedClassName?.trim().orEmpty().ifEmpty { rawMetaClass }

        val classNames = rawClassInput
            .split(';')
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .map { cls ->
                if (cls.startsWith(".") && resolvedPkg.isNotEmpty()) {
                    "$resolvedPkg$cls"
                } else {
                    cls
                }
            }

        val appName = runCatching {
            appInfo?.loadLabel(pm)?.toString()?.trim()
        }.getOrNull().orEmpty().ifEmpty { resolvedPkg }

        val versionName = pkgInfo?.versionName.orEmpty()
        val versionCode = if (pkgInfo != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) pkgInfo.longVersionCode else pkgInfo.versionCode.toLong()
        } else {
            0L
        }

        return ResolvedApkMetadata(
            packageName = resolvedPkg,
            apkPath = resolvedApk,
            nativeLibDir = nativeLibDir,
            classNames = classNames,
            appName = appName,
            versionName = versionName,
            versionCode = versionCode,
        )
    }
}
