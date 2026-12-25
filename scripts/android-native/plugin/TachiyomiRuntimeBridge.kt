package __APP_ID__

import android.app.Application
import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import dalvik.system.DelegateLastClassLoader
import dalvik.system.DexClassLoader
import eu.kanade.tachiyomi.network.HttpException
import eu.kanade.tachiyomi.network.NetworkHelper
import eu.kanade.tachiyomi.network.NetworkPreferences
import eu.kanade.tachiyomi.source.CatalogueSource
import eu.kanade.tachiyomi.source.Source
import eu.kanade.tachiyomi.source.SourceFactory
import eu.kanade.tachiyomi.source.model.MangasPage
import eu.kanade.tachiyomi.source.model.Page
import eu.kanade.tachiyomi.source.model.SChapter
import eu.kanade.tachiyomi.source.model.SManga
import eu.kanade.tachiyomi.source.online.HttpSource
import eu.kanade.tachiyomi.util.system.WebViewUtil
import okhttp3.Request
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.json.Json
import kotlinx.serialization.protobuf.ProtoBuf
import org.json.JSONArray
import org.json.JSONObject
import tachiyomi.core.common.preference.AndroidPreferenceStore
import tachiyomi.core.common.preference.PreferenceStore
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.InjektRegistrar
import uy.kohesive.injekt.api.addSingletonFactory
import uy.kohesive.injekt.api.get
import java.io.File
import java.net.URI
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

object TachiyomiRuntimeBridge {
    private const val TAG = "TachiyomiHost"
    private val bootstrapped = AtomicBoolean(false)
    private val appCoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    data class LoadedSourceEntry(
        val source: Source,
        val packageName: String,
        val apkPath: String,
        val className: String,
        val classLoader: ClassLoader,
    )

    private val sourcesById = ConcurrentHashMap<String, LoadedSourceEntry>()
    private val sourcesByPackage = ConcurrentHashMap<String, List<LoadedSourceEntry>>()

    @OptIn(ExperimentalSerializationApi::class)
    @Synchronized
    fun ensureBootstrapped(context: Context) {
        if (bootstrapped.get()) return
        Log.d(TAG, "Bootstrapping real Mihon/Keiyoushi Injekt DI & NetworkHelper runtime...")
        val appCtx = context.applicationContext
        val application = appCtx as? Application
        val preferenceStore: PreferenceStore = AndroidPreferenceStore(appCtx)
        val networkPreferences = NetworkPreferences(preferenceStore, isDebugBuild = false)
        val realDefaultUa = runCatching { WebViewUtil.getDefaultUserAgent() }.getOrDefault("")
        if (realDefaultUa.isNotBlank()) {
            val storedUa = networkPreferences.defaultUserAgent.get().trim()
            val realMajor = Regex("Chrome/(\\d+)\\.").find(realDefaultUa)?.groupValues?.getOrNull(1)
            val storedMajor = Regex("Chrome/(\\d+)\\.").find(storedUa)?.groupValues?.getOrNull(1)
            // Repair stale hardcoded Chrome/149 (or blank) UA saved by older builds so OkHttp and WebView match
            if (storedUa.isBlank() || (storedMajor == "149" && realMajor != null && realMajor != "149")) {
                Log.w(TAG, "Updating stale persisted User-Agent ($storedMajor -> $realMajor) to match WebView")
                networkPreferences.defaultUserAgent.set(realDefaultUa)
            }
        }
        val networkHelper = NetworkHelper(appCoroutineScope, appCtx, networkPreferences)
        val jsonInstance = Json {
            ignoreUnknownKeys = true
            explicitNulls = false
            encodeDefaults = true
            isLenient = true
        }
        val protoInstance = ProtoBuf {
            encodeDefaults = false
        }

        val registrar: InjektRegistrar = Injekt
        if (application != null) {
            runCatching { registrar.addSingletonFactory<Application> { application } }
                .onFailure { Log.w(TAG, "Application binding already registered: ${it.message}") }
        } else {
            Log.w(TAG, "applicationContext is not an Application instance (${appCtx.javaClass.name})")
        }
        runCatching { registrar.addSingletonFactory<Context> { appCtx } }
            .onFailure { Log.w(TAG, "Context binding already registered: ${it.message}") }
        runCatching { registrar.addSingletonFactory<PreferenceStore> { preferenceStore } }
            .onFailure { Log.w(TAG, "PreferenceStore binding already registered: ${it.message}") }
        runCatching { registrar.addSingletonFactory<NetworkPreferences> { networkPreferences } }
            .onFailure { Log.w(TAG, "NetworkPreferences binding already registered: ${it.message}") }
        runCatching { registrar.addSingletonFactory<NetworkHelper> { networkHelper } }
            .onFailure { Log.w(TAG, "NetworkHelper binding already registered: ${it.message}") }
        runCatching { registrar.addSingletonFactory<Json> { jsonInstance } }
            .onFailure { Log.w(TAG, "Json binding already registered: ${it.message}") }
        runCatching { registrar.addSingletonFactory<ProtoBuf> { protoInstance } }
            .onFailure { Log.w(TAG, "ProtoBuf binding already registered: ${it.message}") }

        bootstrapped.set(true)
        Log.d(TAG, "✅ Native runtime bootstrap complete (Injekt + NetworkHelper + Json + ProtoBuf ready)")
    }

    fun getNetworkHelper(context: Context): NetworkHelper {
        ensureBootstrapped(context)
        return Injekt.get()
    }

    @JvmStatic
    fun getDefaultUserAgent(context: Context): String {
        return getNetworkHelper(context).defaultUserAgentProvider()
    }

    fun verifyRuntime(context: Context): JSONObject {
        val startedAt = System.currentTimeMillis()
        ensureBootstrapped(context)

        val checks = listOf(
            "hasSourceClass" to "eu.kanade.tachiyomi.source.Source",
            "hasCatalogueSourceClass" to "eu.kanade.tachiyomi.source.CatalogueSource",
            "hasHttpSourceClass" to "eu.kanade.tachiyomi.source.online.HttpSource",
            "hasParsedHttpSourceClass" to "eu.kanade.tachiyomi.source.online.ParsedHttpSource",
            "hasKeiSourceClass" to "keiyoushi.source.KeiSource",
            "hasNetworkHelperClass" to "eu.kanade.tachiyomi.network.NetworkHelper",
            "hasCloudflareInterceptorClass" to "eu.kanade.tachiyomi.network.interceptor.CloudflareInterceptor",
            "hasUncaughtExceptionInterceptorClass" to "eu.kanade.tachiyomi.network.interceptor.UncaughtExceptionInterceptor",
            "hasInjektClass" to "uy.kohesive.injekt.Injekt",
            "hasProtoBufClass" to "kotlinx.serialization.protobuf.ProtoBuf",
            "hasRxJavaClass" to "rx.Observable",
            "hasOkHttpClass" to "okhttp3.OkHttpClient",
            "hasJsoupClass" to "org.jsoup.Jsoup",
        )

        val out = JSONObject()
        val missing = JSONArray()
        var allOk = true

        for ((key, fqcn) in checks) {
            val present = try {
                Class.forName(fqcn, false, context.classLoader)
                true
            } catch (t: Throwable) {
                Log.e(TAG, "❌ Runtime missing class $fqcn: ${t.message}")
                missing.put("$fqcn (${t.javaClass.simpleName})")
                false
            }
            out.put(key, present)
            if (!present) allOk = false
        }

        val injektReady = try {
            val net = Injekt.get<NetworkHelper>()
            Injekt.get<Json>()
            Injekt.get<ProtoBuf>()
            Injekt.get<Context>()
            net.defaultUserAgentProvider().isNotBlank() &&
                net.client.interceptors.any { it.javaClass.simpleName == "UncaughtExceptionInterceptor" } &&
                net.client.interceptors.any { it.javaClass.simpleName == "CloudflareInterceptor" }
        } catch (t: Throwable) {
            Log.e(TAG, "❌ Injekt lookup failed: ${t.message}", t)
            missing.put("Injekt (${t.message})")
            false
        }

        if (!injektReady) allOk = false

        val elapsed = System.currentTimeMillis() - startedAt
        out.put("ok", allOk)
        out.put("injektReady", injektReady)
        out.put("loadedPackagesCount", sourcesByPackage.size)
        out.put("loadedSourcesCount", sourcesById.size)
        out.put("missing", missing)
        out.put("durationMs", elapsed)
        out.put("runtime", "native")

        Log.d(
            TAG,
            if (allOk) {
                "✅ verifyRuntime OK (${elapsed}ms) · packages=${sourcesByPackage.size}, sources=${sourcesById.size}"
            } else {
                "❌ verifyRuntime FAILED (${elapsed}ms) · missing=$missing"
            },
        )
        return out
    }

    fun inspectExtension(context: Context, packageName: String?, apkPath: String?): JSONObject {
        ensureBootstrapped(context)
        val resolved = resolveApkAndClass(context, packageName, apkPath, null)
        val out = JSONObject()
        out.put("packageName", resolved.packageName)
        out.put("apkPath", resolved.apkPath)
        out.put("sourceClassName", resolved.classNames.joinToString(";"))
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
        val startedAt = System.currentTimeMillis()
        ensureBootstrapped(context)
        val resolved = resolveApkAndClass(context, packageName, apkPath, className)
        if (resolved.apkPath.isBlank()) {
            val msg = "No se encontró el APK de la extensión (${packageName ?: "sin paquete"}). Asegúrate de que esté instalada."
            Log.e(TAG, "❌ $msg")
            throw IllegalArgumentException(msg)
        }
        if (resolved.classNames.isEmpty()) {
            val msg = "La extensión ${resolved.packageName} no declara tachiyomi.extension.class en su manifiesto."
            Log.e(TAG, "❌ $msg")
            throw IllegalArgumentException(msg)
        }

        val cached = sourcesByPackage[resolved.packageName]
        if (!cached.isNullOrEmpty() && cached.first().apkPath == resolved.apkPath) {
            val elapsed = System.currentTimeMillis() - startedAt
            Log.d(TAG, "✅ Extension already loaded (cache): ${resolved.packageName} (${cached.size} sources, ${elapsed}ms)")
            return buildLoadResultJson(resolved, cached, elapsed, cached = true)
        }

        val apkFile = File(resolved.apkPath)
        if (!apkFile.exists()) {
            val msg = "El archivo APK no existe en disco: ${resolved.apkPath}"
            Log.e(TAG, "❌ $msg")
            throw IllegalStateException(msg)
        }

        Log.d(TAG, "Loading extension: ${resolved.packageName} from ${resolved.apkPath} (classes=${resolved.classNames.joinToString(",")})")

        val safeDirName = resolved.packageName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val optimizedDir = File(context.codeCacheDir, "tachiyomi_odex/$safeDirName").apply {
            mkdirs()
        }

        val dexClassLoader: ClassLoader = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            DelegateLastClassLoader(
                resolved.apkPath,
                resolved.nativeLibDir,
                context.classLoader,
            )
        } else {
            DexClassLoader(
                resolved.apkPath,
                optimizedDir.absolutePath,
                resolved.nativeLibDir,
                context.classLoader,
            )
        }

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
                        Log.e(TAG, "❌ Not a Tachiyomi Source: $rawCls (${instance?.javaClass?.name})")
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
                    Log.d(TAG, "✅ Extension loaded: ${src.name} (id=${src.id}, lang=${src.lang}, pkg=${resolved.packageName})")
                }
            } catch (t: Throwable) {
                val rootMsg = rootCauseMessage(t)
                Log.e(TAG, "❌ Error loading extension class $rawCls: $rootMsg", t)
                classErrors.add("$rawCls: $rootMsg")
            }
        }

        if (loadedEntries.isEmpty()) {
            val reason = if (classErrors.isNotEmpty()) classErrors.joinToString("; ") else "Sin fuentes válidas"
            val msg = "No se pudo cargar la extensión ${resolved.packageName}: $reason"
            Log.e(TAG, "❌ $msg")
            throw IllegalStateException(msg)
        }

        sourcesByPackage[resolved.packageName] = loadedEntries
        val elapsed = System.currentTimeMillis() - startedAt
        Log.d(TAG, "✅ Extension ready: ${resolved.packageName} -> ${loadedEntries.size} source(s) in ${elapsed}ms")
        return buildLoadResultJson(resolved, loadedEntries, elapsed, cached = false)
    }

    fun listLoadedExtensions(): JSONObject {
        val arr = JSONArray()
        for (entry in sourcesById.values) {
            arr.put(serializeSourceMeta(entry))
        }
        return JSONObject().apply {
            put("sources", arr)
            put("loadedPackagesCount", sourcesByPackage.size)
            put("loadedSourcesCount", sourcesById.size)
        }
    }

    @JvmOverloads
    fun getSourceHeaders(
        sourceId: String,
        context: Context? = null,
        packageName: String? = null,
        apkPath: String? = null,
        className: String? = null,
    ): JSONObject {
        val entry = resolveOrLoadSource(context, sourceId, packageName, apkPath, className)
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
            put("sourceName", entry.source.name)
            put("baseUrl", (entry.source as? HttpSource)?.baseUrl ?: "")
            put("headers", headersObj)
            put("runtime", "native")
        }
    }

    @JvmOverloads
    fun search(
        sourceId: String,
        query: String,
        page: Int,
        context: Context? = null,
        packageName: String? = null,
        apkPath: String? = null,
        className: String? = null,
    ): JSONObject {
        val startedAt = System.currentTimeMillis()
        val entry = resolveOrLoadSource(context, sourceId, packageName, apkPath, className)
        val cat = entry.source as? CatalogueSource
            ?: throw IllegalStateException("La fuente ${entry.source.name} no soporta búsqueda de catálogo.")
        Log.d(TAG, "🔍 Searching with NATIVE runtime: ${entry.source.name} (id=${entry.source.id}, pkg=${entry.packageName}) query='$query' page=$page")
        return try {
            val result: MangasPage = executeBlocking(entry.source) {
                cat.getSearchManga(page.coerceAtLeast(1), query, cat.getFilterList())
            }
            val elapsed = System.currentTimeMillis() - startedAt
            Log.d(TAG, "✅ Found ${result.mangas.size} results in ${entry.source.name} (${elapsed}ms)")
            serializeMangasPage(entry, result, elapsed)
        } catch (t: Throwable) {
            val elapsed = System.currentTimeMillis() - startedAt
            Log.e(TAG, "❌ Search failed in ${entry.source.name} (${elapsed}ms): ${t.message}", t)
            throw t
        }
    }

    @JvmOverloads
    fun getPopularManga(
        sourceId: String,
        page: Int,
        context: Context? = null,
        packageName: String? = null,
        apkPath: String? = null,
        className: String? = null,
    ): JSONObject {
        val startedAt = System.currentTimeMillis()
        val entry = resolveOrLoadSource(context, sourceId, packageName, apkPath, className)
        val cat = entry.source as? CatalogueSource
            ?: throw IllegalStateException("La fuente ${entry.source.name} no soporta populares.")
        val result: MangasPage = executeBlocking(entry.source) {
            cat.getPopularManga(page.coerceAtLeast(1))
        }
        val elapsed = System.currentTimeMillis() - startedAt
        Log.d(TAG, "✅ Popular fetched from ${entry.source.name}: ${result.mangas.size} items (${elapsed}ms)")
        return serializeMangasPage(entry, result, elapsed)
    }

    @JvmOverloads
    fun getLatestUpdates(
        sourceId: String,
        page: Int,
        context: Context? = null,
        packageName: String? = null,
        apkPath: String? = null,
        className: String? = null,
    ): JSONObject {
        val startedAt = System.currentTimeMillis()
        val entry = resolveOrLoadSource(context, sourceId, packageName, apkPath, className)
        val cat = entry.source as? CatalogueSource
            ?: throw IllegalStateException("La fuente ${entry.source.name} no soporta últimos capítulos.")
        val result: MangasPage = executeBlocking(entry.source) {
            cat.getLatestUpdates(page.coerceAtLeast(1))
        }
        val elapsed = System.currentTimeMillis() - startedAt
        Log.d(TAG, "✅ Latest fetched from ${entry.source.name}: ${result.mangas.size} items (${elapsed}ms)")
        return serializeMangasPage(entry, result, elapsed)
    }

    @JvmOverloads
    fun getMangaDetails(
        sourceId: String,
        mangaUrl: String,
        title: String?,
        context: Context? = null,
        packageName: String? = null,
        apkPath: String? = null,
        className: String? = null,
    ): JSONObject {
        val startedAt = System.currentTimeMillis()
        val entry = resolveOrLoadSource(context, sourceId, packageName, apkPath, className)
        val manga = SManga.create().apply {
            this.url = normalizeExtensionRelativeUrl(entry.source, mangaUrl)
            this.title = title?.trim().orEmpty()
        }
        val details = executeBlocking(entry.source) {
            val update = entry.source.getMangaUpdate(
                manga = manga,
                chapters = emptyList(),
                fetchDetails = true,
                fetchChapters = false,
            )
            update.manga()
        }
        if (runCatching { details.url }.getOrNull().isNullOrBlank()) {
            details.url = manga.url
        }
        val elapsed = System.currentTimeMillis() - startedAt
        Log.d(TAG, "✅ Manga details fetched from ${entry.source.name} (${elapsed}ms)")
        return serializeManga(entry, details).apply {
            put("durationMs", elapsed)
            put("runtime", "native")
        }
    }

    @JvmOverloads
    fun getChapters(
        sourceId: String,
        mangaUrl: String,
        title: String?,
        context: Context? = null,
        packageName: String? = null,
        apkPath: String? = null,
        className: String? = null,
    ): JSONObject {
        val startedAt = System.currentTimeMillis()
        val entry = resolveOrLoadSource(context, sourceId, packageName, apkPath, className)
        val manga = SManga.create().apply {
            this.url = normalizeExtensionRelativeUrl(entry.source, mangaUrl)
            this.title = title?.trim().orEmpty()
        }
        Log.d(TAG, "🔍 Fetching chapters with NATIVE runtime: ${entry.source.name} url='${manga.url}'")
        return try {
            val chapters = executeBlocking(entry.source) {
                val update = entry.source.getMangaUpdate(
                    manga = manga,
                    chapters = emptyList(),
                    fetchDetails = false,
                    fetchChapters = true,
                )
                update.chapters()
            }
            val arr = JSONArray()
            for (ch in chapters) {
                arr.put(serializeChapter(entry, ch))
            }
            val elapsed = System.currentTimeMillis() - startedAt
            Log.d(TAG, "✅ Found ${chapters.size} chapters in ${entry.source.name} (${elapsed}ms)")
            JSONObject().apply {
                put("sourceId", entry.source.id.toString())
                put("sourceName", entry.source.name)
                put("chapters", arr)
                put("durationMs", elapsed)
                put("runtime", "native")
            }
        } catch (t: Throwable) {
            val elapsed = System.currentTimeMillis() - startedAt
            Log.e(TAG, "❌ Chapter fetch failed in ${entry.source.name} (${elapsed}ms): ${t.message}", t)
            throw t
        }
    }

    @JvmOverloads
    fun getPages(
        sourceId: String,
        chapterUrl: String,
        chapterName: String?,
        context: Context? = null,
        packageName: String? = null,
        apkPath: String? = null,
        className: String? = null,
    ): JSONObject {
        val startedAt = System.currentTimeMillis()
        val entry = resolveOrLoadSource(context, sourceId, packageName, apkPath, className)
        val chapter = SChapter.create().apply {
            this.url = normalizeExtensionRelativeUrl(entry.source, chapterUrl)
            this.name = chapterName?.trim().orEmpty()
        }
        Log.d(TAG, "🔍 Fetching pages with NATIVE runtime: ${entry.source.name} chapter='${chapter.url}'")
        val pages = try {
            executeBlocking(entry.source) {
                entry.source.getPageList(chapter)
            }
        } catch (t: Throwable) {
            val elapsed = System.currentTimeMillis() - startedAt
            Log.e(TAG, "❌ Page fetch failed in ${entry.source.name} (${elapsed}ms): ${t.message}", t)
            throw t
        }

        val httpSource = entry.source as? HttpSource
        val resolvedUrls: List<String?> = if (httpSource != null && pages.any { it.imageUrl.isNullOrBlank() && it.url.isNotBlank() }) {
            val sem = Semaphore(2)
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

        val prevCl = Thread.currentThread().contextClassLoader
        val resolvedRequests: List<Request?> = if (httpSource != null) {
            try {
                Thread.currentThread().contextClassLoader = entry.source::class.java.classLoader
                runBlocking(Dispatchers.IO) {
                    pages.mapIndexed { idx, page ->
                        val rawImg = (resolvedUrls.getOrNull(idx) ?: page.imageUrl)?.trim().orEmpty()
                        if (rawImg.isEmpty()) {
                            null
                        } else {
                            val resolvedPage = if (page.imageUrl == rawImg) {
                                page
                            } else {
                                Page(index = idx, url = page.url, imageUrl = rawImg, musicKey = page.musicKey)
                            }
                            resolveImageRequest(httpSource, resolvedPage)
                        }
                    }
                }
            } finally {
                Thread.currentThread().contextClassLoader = prevCl
            }
        } else {
            emptyList()
        }

        val pagesArr = JSONArray()
        var capturedRequestHeaders = false
        for ((idx, page) in pages.withIndex()) {
            val rawImg = (resolvedUrls.getOrNull(idx) ?: page.imageUrl)?.trim().orEmpty()
            val pageUrl = page.url.trim()
            val imageRequest: Request? = resolvedRequests.getOrNull(idx)
            if (imageRequest != null) {
                if (!capturedRequestHeaders) {
                    capturedRequestHeaders = true
                    for (name in imageRequest.headers.names()) {
                        val value = imageRequest.headers[name]?.trim().orEmpty()
                        if (value.isNotEmpty()) {
                            headersObj.put(name, value)
                        }
                    }
                }
                val reqUrl = imageRequest.url.toString().trim()
                if (reqUrl.isNotEmpty()) {
                    val obj = JSONObject().apply {
                        put("index", idx)
                        put("pageUrl", pageUrl)
                        put("imageUrl", reqUrl)
                    }
                    pagesArr.put(obj)
                    continue
                }
            }
            if (rawImg.isEmpty() && (pageUrl.isEmpty() || pageUrl.contains("api.mangadex.org/at-home/", ignoreCase = true))) continue
            val fallbackImg = if (rawImg.startsWith("/data/") || rawImg.startsWith("/data-saver/")) {
                val commaHost = pageUrl.substringBefore(',').trim().trimEnd('/')
                if (commaHost.startsWith("http://") || commaHost.startsWith("https://")) {
                    "$commaHost$rawImg"
                } else {
                    continue
                }
            } else {
                rawImg.ifEmpty { pageUrl }
            }
            val obj = JSONObject().apply {
                put("index", idx)
                put("pageUrl", pageUrl)
                put("imageUrl", fallbackImg)
            }
            pagesArr.put(obj)
        }

        val elapsed = System.currentTimeMillis() - startedAt
        Log.d(TAG, "✅ Found ${pagesArr.length()} pages in ${entry.source.name} (${elapsed}ms)")
        return JSONObject().apply {
            put("sourceId", entry.source.id.toString())
            put("sourceName", entry.source.name)
            put("baseUrl", httpSource?.baseUrl ?: "")
            put("headers", headersObj)
            put("pages", pagesArr)
            put("durationMs", elapsed)
            put("runtime", "native")
        }
    }

    private fun resolveImageRequest(httpSource: HttpSource, page: Page): Request? {
        return runCatching {
            var cls: Class<*>? = httpSource.javaClass
            while (cls != null && cls != Any::class.java) {
                val method = cls.declaredMethods.firstOrNull {
                    it.name == "imageRequest" &&
                        it.parameterTypes.size == 1 &&
                        it.parameterTypes[0] == Page::class.java
                }
                if (method != null) {
                    method.isAccessible = true
                    return@runCatching method.invoke(httpSource, page) as? Request
                }
                cls = cls.superclass
            }
            null
        }.onFailure { err ->
            Log.w(TAG, "imageRequest failed for ${httpSource.name}: ${err.message}")
        }.getOrNull()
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

    private fun resolveOrLoadSource(
        context: Context?,
        sourceId: String?,
        packageName: String?,
        apkPath: String?,
        className: String?,
    ): LoadedSourceEntry {
        val key = sourceId?.trim().orEmpty()
        if (key.isNotEmpty()) {
            sourcesById[key]?.let { return it }
        }

        val pkgTrim = packageName?.trim().orEmpty()
        val apkTrim = apkPath?.trim().orEmpty()
        if (pkgTrim.isNotEmpty()) {
            sourcesByPackage[pkgTrim]?.let { pkgEntries ->
                val exact = pkgEntries.firstOrNull { it.source.id.toString() == key }
                if (exact != null) return exact
                if (pkgEntries.isNotEmpty()) return pkgEntries.first()
            }
        }

        if (context != null && (pkgTrim.isNotEmpty() || apkTrim.isNotEmpty())) {
            loadExtension(context, pkgTrim.ifEmpty { null }, apkTrim.ifEmpty { null }, className)
            if (key.isNotEmpty()) {
                sourcesById[key]?.let { return it }
            }
            if (pkgTrim.isNotEmpty()) {
                sourcesByPackage[pkgTrim]?.firstOrNull()?.let { return it }
            }
        }

        throw IllegalStateException("Extensión no cargada en runtime (sourceId=$key, pkg=$pkgTrim). Llama loadExtension primero.")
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
        durationMs: Long,
        cached: Boolean,
    ): JSONObject {
        val arr = JSONArray()
        for (entry in entries) {
            arr.put(serializeSourceMeta(entry))
        }
        val first = entries.first()
        return JSONObject().apply {
            put("loaded", true)
            put("cached", cached)
            put("durationMs", durationMs)
            put("runtime", "native")
            put("packageName", resolved.packageName)
            put("apkPath", resolved.apkPath)
            put("sourceClassName", resolved.classNames.joinToString(";"))
            put("className", first.className)
            put("sourceName", first.source.name)
            put("primarySourceId", first.source.id.toString())
            put("sources", arr)
        }
    }

    private fun serializeMangasPage(entry: LoadedSourceEntry, page: MangasPage, durationMs: Long): JSONObject {
        val arr = JSONArray()
        for (manga in page.mangas) {
            arr.put(serializeManga(entry, manga))
        }
        return JSONObject().apply {
            put("sourceId", entry.source.id.toString())
            put("sourceName", entry.source.name)
            put("hasNextPage", page.hasNextPage)
            put("durationMs", durationMs)
            put("runtime", "native")
            put("mangas", arr)
        }
    }

    @Suppress("DEPRECATION")
    private fun serializeManga(entry: LoadedSourceEntry, manga: SManga): JSONObject {
        val http = entry.source as? HttpSource
        val rawUrl = runCatching { manga.url }.getOrDefault("")
        val fullUrl = if (http != null && rawUrl.isNotBlank() && !rawUrl.startsWith("http")) {
            "${http.baseUrl.trimEnd('/')}/${rawUrl.trimStart('/')}"
        } else {
            rawUrl
        }
        val genresText = manga.genres.takeIf { it.isNotEmpty() }?.joinToString(", ")
            ?: manga.genre.orEmpty()
        return JSONObject().apply {
            put("url", rawUrl)
            put("fullUrl", fullUrl)
            put("title", runCatching { manga.title }.getOrDefault(""))
            put("author", manga.author ?: "")
            put("artist", manga.artist ?: "")
            put("description", manga.description ?: "")
            put("genre", genresText)
            put("status", manga.status)
            put("thumbnailUrl", manga.thumbnail_url ?: "")
            put("initialized", manga.initialized)
        }
    }

    @Suppress("DEPRECATION")
    private fun serializeChapter(entry: LoadedSourceEntry, ch: SChapter): JSONObject {
        val http = entry.source as? HttpSource
        val rawUrl = runCatching { ch.url }.getOrDefault("")
        val fullUrl = if (http != null && rawUrl.isNotBlank() && !rawUrl.startsWith("http")) {
            "${http.baseUrl.trimEnd('/')}/${rawUrl.trimStart('/')}"
        } else {
            rawUrl
        }
        val scanlatorText = ch.scanlators.takeIf { it.isNotEmpty() }?.joinToString(", ")
            ?: ch.scanlator.orEmpty()
        return JSONObject().apply {
            put("url", rawUrl)
            put("fullUrl", fullUrl)
            put("name", runCatching { ch.name }.getOrDefault(""))
            put("chapterNumber", ch.chapter_number.toDouble())
            put("dateUpload", ch.date_upload)
            put("scanlator", scanlatorText)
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
        val metaClass = appInfo?.metaData?.getString("tachiyomi.extension.class")?.trim().orEmpty()
        val metaFactory = appInfo?.metaData?.getString("tachiyomi.extension.factory")?.trim().orEmpty()
        val rawMetaClass = listOf(metaClass, metaFactory)
            .filter { it.isNotEmpty() }
            .joinToString(";")
        val reqClassTrim = requestedClassName?.trim().orEmpty()
        val rawClassInput = if (rawMetaClass.contains(';') && !reqClassTrim.contains(';')) {
            rawMetaClass
        } else {
            reqClassTrim.ifEmpty { rawMetaClass }
        }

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
            .distinct()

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
