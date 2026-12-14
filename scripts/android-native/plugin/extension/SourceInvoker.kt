package __APP_ID__.extension

import android.util.Log
import __APP_ID__.extension.model.WrappedSource
import eu.kanade.tachiyomi.network.HttpException
import eu.kanade.tachiyomi.source.CatalogueSource
import eu.kanade.tachiyomi.source.Source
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
import kotlinx.coroutines.withTimeout
import java.lang.reflect.Method
import java.net.URI
import kotlin.coroutines.Continuation
import kotlin.coroutines.intrinsics.suspendCoroutineUninterceptedOrReturn

data class NativePagePayload(
    val baseUrl: String,
    val headers: Map<String, String>,
    val pages: List<Map<String, Any?>>,
)

object SourceInvoker {
    private const val TAG = "SourceInvoker"
    private const val CALL_TIMEOUT_MS = 30_000L

    fun searchManga(
        source: WrappedSource,
        query: String,
        page: Int = 1,
    ): Result<List<Map<String, Any?>>> {
        val delegate = source.delegate
        val safePage = page.coerceAtLeast(1)

        if (delegate is CatalogueSource) {
            return executeWithClassLoader(source) {
                val mangasPage = delegate.getSearchManga(safePage, query, delegate.getFilterList())
                val baseUrl = (delegate as? HttpSource)?.baseUrl?.trim().orEmpty()
                mangasPage.mangas.map { manga ->
                    val rawUrl = runCatching { manga.url }.getOrDefault("")
                    val genres = extractGenresFromSManga(manga)
                    mapOf(
                        "url" to rawUrl,
                        "fullUrl" to toFullUrl(baseUrl, rawUrl),
                        "title" to runCatching { manga.title }.getOrDefault(""),
                        "thumbnailUrl" to normalizeThumbUrl(baseUrl, manga.thumbnail_url),
                        "author" to manga.author,
                        "artist" to manga.artist,
                        "description" to manga.description,
                        "status" to manga.status,
                        "genre" to genres,
                    )
                }
            }
        }

        // Reflective fallback for non-standard classes
        return executeWithClassLoader(source) {
            val cl = source.classLoader
            val filterListClass = loadFirstClass(
                cl,
                listOf("eu.kanade.tachiyomi.source.model.FilterList", "keiyoushi.source.model.FilterList"),
            ) ?: throw IllegalStateException("FilterList not found")

            val filters = runCatching {
                findZeroArgMethod(delegate.javaClass, "getFilterList")?.invoke(delegate)
            }.getOrNull() ?: filterListClass.getDeclaredConstructor().newInstance()

            val mangasPage = invokeSuspendOrObservable(
                instance = delegate,
                suspendMethodName = "getSearchManga",
                rxMethodName = "fetchSearchManga",
                paramTypes = arrayOf(Int::class.javaPrimitiveType!!, String::class.java, filterListClass),
                args = arrayOf(safePage, query, filters),
            ) ?: throw IllegalStateException("Null search result")

            @Suppress("UNCHECKED_CAST")
            val mangas = mangasPage.javaClass.getMethod("getMangas").invoke(mangasPage) as? List<Any>
                ?: throw IllegalStateException("No mangas list")

            mangas.mapNotNull { manga ->
                runCatching {
                    val rawUrl = callStringGetter(manga, "getUrl").orEmpty()
                    mapOf(
                        "url" to rawUrl,
                        "fullUrl" to toFullUrl(source.baseUrl, rawUrl),
                        "title" to callStringGetter(manga, "getTitle").orEmpty(),
                        "thumbnailUrl" to normalizeThumbUrl(source.baseUrl, callStringGetter(manga, "getThumbnail_url")),
                        "author" to callStringGetter(manga, "getAuthor"),
                        "artist" to callStringGetter(manga, "getArtist"),
                        "description" to callStringGetter(manga, "getDescription"),
                        "status" to ((findZeroArgMethod(manga.javaClass, "getStatus")?.invoke(manga) as? Number)?.toInt() ?: 0),
                        "genre" to extractGenresReflectively(manga),
                    )
                }.onFailure { err ->
                    Log.w(TAG, "Failed extracting manga fields reflectively: ${err.message}")
                }.getOrNull()
            }
        }
    }

    fun getMangaDetails(
        source: WrappedSource,
        mangaUrl: String,
        mangaTitle: String,
    ): Result<Map<String, Any?>> {
        val delegate = source.delegate
        val normalizedUrl = normalizeRelativeUrl(source.baseUrl, mangaUrl)

        if (delegate is Source) {
            return executeWithClassLoader(source) {
                val manga = SManga.create().apply {
                    this.url = normalizedUrl
                    this.title = mangaTitle.trim()
                }
                val details = delegate.getMangaDetails(manga)
                val baseUrl = (delegate as? HttpSource)?.baseUrl?.trim().orEmpty()
                val rawUrl = runCatching { details.url }.getOrDefault(normalizedUrl)
                mapOf(
                    "url" to rawUrl,
                    "fullUrl" to toFullUrl(baseUrl, rawUrl),
                    "title" to (runCatching { details.title }.getOrNull()?.takeIf { it.isNotBlank() } ?: mangaTitle),
                    "author" to details.author,
                    "artist" to details.artist,
                    "description" to details.description,
                    "thumbnailUrl" to normalizeThumbUrl(baseUrl, details.thumbnail_url),
                    "status" to details.status,
                    "genre" to extractGenresFromSManga(details),
                    "initialized" to details.initialized,
                )
            }
        }

        return executeWithClassLoader(source) {
            val smangaClass = loadFirstClass(
                source.classLoader,
                listOf("eu.kanade.tachiyomi.source.model.SManga", "keiyoushi.source.model.SManga"),
            ) ?: throw IllegalStateException("SManga not found")
            val manga = createSMangaReflective(smangaClass, normalizedUrl, mangaTitle)

            val details = invokeSuspendOrObservable(
                instance = delegate,
                suspendMethodName = "getMangaDetails",
                rxMethodName = "fetchMangaDetails",
                paramTypes = arrayOf(smangaClass),
                args = arrayOf(manga),
            ) ?: throw IllegalStateException("Null details result")

            val rawUrl = callStringGetter(details, "getUrl") ?: normalizedUrl
            mapOf(
                "url" to rawUrl,
                "fullUrl" to toFullUrl(source.baseUrl, rawUrl),
                "title" to (callStringGetter(details, "getTitle")?.takeIf { it.isNotBlank() } ?: mangaTitle),
                "author" to callStringGetter(details, "getAuthor"),
                "artist" to callStringGetter(details, "getArtist"),
                "description" to callStringGetter(details, "getDescription"),
                "thumbnailUrl" to normalizeThumbUrl(source.baseUrl, callStringGetter(details, "getThumbnail_url")),
                "status" to ((findZeroArgMethod(details.javaClass, "getStatus")?.invoke(details) as? Number)?.toInt() ?: 0),
                "genre" to extractGenresReflectively(details),
                "initialized" to true,
            )
        }
    }

    fun getChapterList(
        source: WrappedSource,
        mangaUrl: String,
        mangaTitle: String,
    ): Result<List<Map<String, Any?>>> {
        val delegate = source.delegate
        val normalizedUrl = normalizeRelativeUrl(source.baseUrl, mangaUrl)

        if (delegate is Source) {
            return executeWithClassLoader(source) {
                val manga = SManga.create().apply {
                    this.url = normalizedUrl
                    this.title = mangaTitle.trim()
                }
                val chapters = delegate.getChapterList(manga)
                val baseUrl = (delegate as? HttpSource)?.baseUrl?.trim().orEmpty()
                chapters.map { ch ->
                    val rawUrl = runCatching { ch.url }.getOrDefault("")
                    mapOf(
                        "url" to rawUrl,
                        "fullUrl" to toFullUrl(baseUrl, rawUrl),
                        "name" to runCatching { ch.name }.getOrDefault(""),
                        "chapterNumber" to ch.chapter_number.toDouble(),
                        "dateUpload" to ch.date_upload,
                        "scanlator" to ch.scanlator,
                    )
                }
            }
        }

        return executeWithClassLoader(source) {
            val smangaClass = loadFirstClass(
                source.classLoader,
                listOf("eu.kanade.tachiyomi.source.model.SManga", "keiyoushi.source.model.SManga"),
            ) ?: throw IllegalStateException("SManga not found")
            val manga = createSMangaReflective(smangaClass, normalizedUrl, mangaTitle)

            @Suppress("UNCHECKED_CAST")
            val chapters = invokeSuspendOrObservable(
                instance = delegate,
                suspendMethodName = "getChapterList",
                rxMethodName = "fetchChapterList",
                paramTypes = arrayOf(smangaClass),
                args = arrayOf(manga),
            ) as? List<Any> ?: throw IllegalStateException("No chapters list")

            chapters.mapNotNull { ch ->
                runCatching {
                    val rawUrl = callStringGetter(ch, "getUrl").orEmpty()
                    val num = (findZeroArgMethod(ch.javaClass, "getChapter_number")?.invoke(ch) as? Number)?.toDouble() ?: -1.0
                    val dateUpload = (findZeroArgMethod(ch.javaClass, "getDate_upload")?.invoke(ch) as? Number)?.toLong() ?: 0L
                    mapOf(
                        "url" to rawUrl,
                        "fullUrl" to toFullUrl(source.baseUrl, rawUrl),
                        "name" to callStringGetter(ch, "getName").orEmpty(),
                        "chapterNumber" to num,
                        "dateUpload" to dateUpload,
                        "scanlator" to callStringGetter(ch, "getScanlator"),
                    )
                }.getOrNull()
            }
        }
    }

    fun getPageList(
        source: WrappedSource,
        chapterUrl: String,
        chapterName: String = "",
    ): Result<NativePagePayload> {
        val delegate = source.delegate
        val normalizedUrl = normalizeRelativeUrl(source.baseUrl, chapterUrl)

        if (delegate is Source) {
            return executeWithClassLoader(source) {
                val chapter = SChapter.create().apply {
                    this.url = normalizedUrl
                    this.name = chapterName.trim()
                }
                val pages: List<Page> = delegate.getPageList(chapter)
                val httpSource = delegate as? HttpSource
                val resolvedImageUrls: List<String?> =
                    if (httpSource != null && pages.any { it.imageUrl.isNullOrBlank() && it.url.isNotBlank() }) {
                        val sem = Semaphore(4)
                        pages.map { page ->
                            async(Dispatchers.IO) {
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
                    } else {
                        pages.map { it.imageUrl }
                    }

                val baseUrl = httpSource?.baseUrl?.trim().orEmpty()
                val mappedPages = pages.mapIndexedNotNull { idx, page ->
                    val img = (resolvedImageUrls.getOrNull(idx) ?: page.imageUrl)?.trim().orEmpty()
                    val pageUrl = page.url.trim()
                    if (img.isEmpty() && pageUrl.isEmpty()) return@mapIndexedNotNull null
                    val finalImg = toFullUrl(baseUrl, img.ifEmpty { pageUrl })
                    mapOf(
                        "index" to page.index,
                        "pageUrl" to pageUrl,
                        "url" to pageUrl,
                        "imageUrl" to finalImg,
                    )
                }

                val headersMap = extractHttpHeaders(httpSource)
                NativePagePayload(
                    baseUrl = baseUrl,
                    headers = headersMap,
                    pages = mappedPages,
                )
            }
        }

        return executeWithClassLoader(source) {
            val schapterClass = loadFirstClass(
                source.classLoader,
                listOf("eu.kanade.tachiyomi.source.model.SChapter", "keiyoushi.source.model.SChapter"),
            ) ?: throw IllegalStateException("SChapter not found")

            val chapter = schapterClass.getMethod("create").invoke(null)
            runCatching {
                schapterClass.getMethod("setUrlWithoutDomain", String::class.java).invoke(chapter, normalizedUrl)
            }.onFailure {
                runCatching { schapterClass.getMethod("setUrl", String::class.java).invoke(chapter, normalizedUrl) }
            }
            if (chapterName.isNotBlank()) {
                runCatching { schapterClass.getMethod("setName", String::class.java).invoke(chapter, chapterName) }
            }

            @Suppress("UNCHECKED_CAST")
            val pages = invokeSuspendOrObservable(
                instance = delegate,
                suspendMethodName = "getPageList",
                rxMethodName = "fetchPageList",
                paramTypes = arrayOf(schapterClass),
                args = arrayOf(chapter),
            ) as? List<Any> ?: throw IllegalStateException("No pages list")

            val mappedPages = pages.mapNotNull { page ->
                runCatching {
                    val idx = (findZeroArgMethod(page.javaClass, "getIndex")?.invoke(page) as? Number)?.toInt() ?: 0
                    val pageUrl = callStringGetter(page, "getUrl").orEmpty().trim()
                    var img = callStringGetter(page, "getImageUrl").orEmpty().trim()
                    if (img.isEmpty() && pageUrl.isNotEmpty()) {
                        val resolved = runCatching {
                            invokeSuspendOrObservable(
                                instance = delegate,
                                suspendMethodName = "getImageUrl",
                                rxMethodName = "fetchImageUrl",
                                paramTypes = arrayOf(page.javaClass),
                                args = arrayOf(page),
                            ) as? String
                        }.getOrNull()
                        if (!resolved.isNullOrBlank()) {
                            img = resolved.trim()
                        }
                    }
                    if (img.isEmpty() && pageUrl.isEmpty()) return@mapNotNull null
                    mapOf(
                        "index" to idx,
                        "pageUrl" to pageUrl,
                        "url" to pageUrl,
                        "imageUrl" to toFullUrl(source.baseUrl, img.ifEmpty { pageUrl }),
                    )
                }.getOrNull()
            }

            NativePagePayload(
                baseUrl = source.baseUrl,
                headers = extractHeadersReflectively(delegate),
                pages = mappedPages,
            )
        }
    }

    private fun <T> executeWithClassLoader(
        source: WrappedSource,
        block: suspend kotlinx.coroutines.CoroutineScope.() -> T,
    ): Result<T> {
        val prevCl = Thread.currentThread().contextClassLoader
        return try {
            Thread.currentThread().contextClassLoader = source.classLoader
            val value = runBlocking(Dispatchers.IO) {
                withTimeout(CALL_TIMEOUT_MS) {
                    block()
                }
            }
            Result.success(value)
        } catch (t: Throwable) {
            val formatted = formatErrorMessage(source, t)
            Log.e(TAG, "Invocation error on ${source.name}: $formatted", t)
            Result.failure(RuntimeException(formatted, t))
        } finally {
            Thread.currentThread().contextClassLoader = prevCl
        }
    }

    private suspend fun invokeSuspendOrObservable(
        instance: Any,
        suspendMethodName: String,
        rxMethodName: String,
        paramTypes: Array<Class<*>>,
        args: Array<Any?>,
    ): Any? {
        // 1. Try Kotlin suspend method (has trailing Continuation parameter)
        val suspendParamTypes = paramTypes + Continuation::class.java
        val suspendMethod = findMethodWithBoxingFallback(instance.javaClass, suspendMethodName, suspendParamTypes)
        if (suspendMethod != null) {
            return suspendCoroutineUninterceptedOrReturn<Any?> { cont ->
                val fullArgs = args + cont
                suspendMethod.invoke(instance, *fullArgs)
            }
        }

        // 2. Try RxJava fetch* method returning rx.Observable
        val rxMethod = findMethodWithBoxingFallback(instance.javaClass, rxMethodName, paramTypes)
        if (rxMethod != null) {
            val observable = rxMethod.invoke(instance, *args)
                ?: throw IllegalStateException("$rxMethodName returned null Observable")
            val toBlocking = observable.javaClass.getMethod("toBlocking")
            val blocking = toBlocking.invoke(observable)
            return blocking.javaClass.getMethod("first").invoke(blocking)
        }

        // 3. Fallback: try direct synchronous method without Continuation
        val syncMethod = findMethodWithBoxingFallback(instance.javaClass, suspendMethodName, paramTypes)
            ?: throw NoSuchMethodException("Neither $suspendMethodName nor $rxMethodName found on ${instance.javaClass.name}")
        return syncMethod.invoke(instance, *args)
    }

    private fun findMethodWithBoxingFallback(
        clazz: Class<*>,
        name: String,
        paramTypes: Array<Class<*>>,
    ): Method? {
        runCatching {
            return clazz.getMethod(name, *paramTypes).apply { isAccessible = true }
        }
        return clazz.methods.firstOrNull { m ->
            m.name == name &&
                m.parameterTypes.size == paramTypes.size &&
                m.parameterTypes.indices.all { i ->
                    val expected = paramTypes[i]
                    val actual = m.parameterTypes[i]
                    actual == expected || actual.isAssignableFrom(expected) ||
                        (expected == Int::class.javaPrimitiveType && actual == java.lang.Integer::class.java)
                }
        }?.apply { isAccessible = true }
    }

    private fun loadFirstClass(classLoader: ClassLoader, names: List<String>): Class<*>? {
        for (name in names) {
            val cls = runCatching { classLoader.loadClass(name) }.getOrNull()
            if (cls != null) return cls
        }
        return null
    }

    private fun createSMangaReflective(smangaClass: Class<*>, mangaUrl: String, mangaTitle: String): Any {
        val manga = smangaClass.getMethod("create").invoke(null)
        runCatching {
            smangaClass.getMethod("setUrlWithoutDomain", String::class.java).invoke(manga, mangaUrl)
        }.onFailure {
            runCatching { smangaClass.getMethod("setUrl", String::class.java).invoke(manga, mangaUrl) }
        }
        runCatching {
            smangaClass.getMethod("setTitle", String::class.java).invoke(manga, mangaTitle.trim())
        }
        return manga
    }

    private fun extractGenresFromSManga(manga: SManga): List<String> {
        val fromHelper = runCatching { manga.getGenres() }.getOrNull()
        if (!fromHelper.isNullOrEmpty()) return fromHelper
        val raw = runCatching { manga.genre }.getOrNull().orEmpty()
        return raw.split(",").map { it.trim() }.filter { it.isNotEmpty() }
    }

    private fun extractGenresReflectively(manga: Any): List<String> {
        val listRes = runCatching {
            findZeroArgMethod(manga.javaClass, "getGenres")?.invoke(manga) as? List<*>
        }.getOrNull()
        if (listRes != null) {
            return listRes.mapNotNull { it?.toString()?.trim()?.takeIf(String::isNotEmpty) }
        }
        val raw = runCatching { findZeroArgMethod(manga.javaClass, "getGenre")?.invoke(manga) }.getOrNull()
        return when (raw) {
            is List<*> -> raw.mapNotNull { it?.toString()?.trim()?.takeIf(String::isNotEmpty) }
            is String -> raw.split(",").map { it.trim() }.filter { it.isNotEmpty() }
            else -> emptyList()
        }
    }

    private fun extractHttpHeaders(httpSource: HttpSource?): Map<String, String> {
        if (httpSource == null) return emptyMap()
        val out = LinkedHashMap<String, String>()
        runCatching {
            val headers = httpSource.headers
            for (name in headers.names()) {
                val value = headers[name]
                if (!value.isNullOrBlank()) {
                    out[name] = value
                }
            }
        }
        return out
    }

    private fun extractHeadersReflectively(delegate: Any): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        runCatching {
            val headersObj = findZeroArgMethod(delegate.javaClass, "getHeaders")?.invoke(delegate) ?: return out
            val namesMethod = headersObj.javaClass.getMethod("names")
            @Suppress("UNCHECKED_CAST")
            val names = namesMethod.invoke(headersObj) as? Set<String> ?: return out
            val getMethod = headersObj.javaClass.getMethod("get", String::class.java)
            for (name in names) {
                val value = getMethod.invoke(headersObj, name) as? String
                if (!value.isNullOrBlank()) {
                    out[name] = value
                }
            }
        }
        return out
    }

    private fun findZeroArgMethod(clazz: Class<*>, name: String): Method? {
        return runCatching { clazz.getMethod(name).apply { isAccessible = true } }.getOrNull()
    }

    private fun callStringGetter(target: Any, methodName: String): String? {
        return runCatching { findZeroArgMethod(target.javaClass, methodName)?.invoke(target) as? String }.getOrNull()
    }

    private fun normalizeRelativeUrl(baseUrl: String, rawUrl: String): String {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return trimmed
        if (!trimmed.startsWith("http://", ignoreCase = true) && !trimmed.startsWith("https://", ignoreCase = true)) {
            return trimmed
        }
        val cleanBase = baseUrl.trim().trimEnd('/')
        if (cleanBase.isEmpty()) return trimmed
        if (trimmed.startsWith(cleanBase, ignoreCase = true)) {
            val rest = trimmed.substring(cleanBase.length)
            return if (rest.startsWith("/")) rest else "/$rest"
        }
        return runCatching {
            val targetUri = URI(trimmed)
            val baseUri = URI(cleanBase)
            if (targetUri.host != null && targetUri.host.equals(baseUri.host, ignoreCase = true)) {
                buildString {
                    append(targetUri.rawPath ?: "/")
                    if (!targetUri.rawQuery.isNullOrEmpty()) append('?').append(targetUri.rawQuery)
                    if (!targetUri.rawFragment.isNullOrEmpty()) append('#').append(targetUri.rawFragment)
                }
            } else {
                trimmed
            }
        }.getOrDefault(trimmed)
    }

    private fun toFullUrl(baseUrl: String, rawUrl: String): String {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return ""
        if (trimmed.startsWith("http://", ignoreCase = true) || trimmed.startsWith("https://", ignoreCase = true)) {
            return trimmed
        }
        if (trimmed.startsWith("//")) return "https:$trimmed"
        val cleanBase = baseUrl.trim().trimEnd('/')
        if (cleanBase.isEmpty()) return trimmed
        return "$cleanBase/${trimmed.trimStart('/')}"
    }

    private fun normalizeThumbUrl(baseUrl: String, rawThumb: String?): String? {
        val trimmed = rawThumb?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        return toFullUrl(baseUrl, trimmed)
    }

    private fun formatErrorMessage(source: WrappedSource, t: Throwable): String {
        var cur: Throwable = t
        val visited = HashSet<Throwable>()
        while (cur.cause != null && visited.add(cur)) {
            cur = cur.cause!!
        }
        if (cur is HttpException) {
            return "HTTP_${cur.code}: ${source.name} devolvió código ${cur.code}"
        }
        val msg = cur.message?.trim().orEmpty()
        if (msg.contains("403") || msg.contains("503") || msg.contains("cloudflare", ignoreCase = true)) {
            return "HTTP_403: ${msg.ifEmpty { "Protección Cloudflare activa en ${source.name}" }}"
        }
        return msg.ifEmpty { "${cur.javaClass.simpleName} en ${source.name}" }
    }
}
