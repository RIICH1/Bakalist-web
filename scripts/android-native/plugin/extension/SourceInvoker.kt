package __APP_ID__.extension

import android.util.Log
import __APP_ID__.extension.model.WrappedSource
import eu.kanade.tachiyomi.network.HttpException
import eu.kanade.tachiyomi.network.interceptor.CloudflareRequiredException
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
import okhttp3.Request
import java.net.URI

data class NativePagePayload(
    val baseUrl: String,
    val headers: Map<String, String>,
    val pages: List<Map<String, Any?>>,
)

object SourceInvoker {
    private const val TAG = "SourceInvoker"
    private const val DEFAULT_SEARCH_TIMEOUT_MS = 20_000L
    private const val CALL_TIMEOUT_MS = 25_000L

    fun searchManga(
        source: WrappedSource,
        query: String,
        page: Int = 1,
        timeoutMs: Long = DEFAULT_SEARCH_TIMEOUT_MS,
    ): Result<List<Map<String, Any?>>> {
        val safePage = page.coerceAtLeast(1)
        val effectiveTimeoutMs = timeoutMs.coerceIn(3_000L, CALL_TIMEOUT_MS)
        val delegate: Source = source.delegate

        @Suppress("DEPRECATION")
        val catalogue = delegate as? CatalogueSource
            ?: return Result.failure(
                IllegalStateException("${source.name} no implementa CatalogueSource"),
            )

        val startedAt = System.currentTimeMillis()
        Log.d(TAG, "Starting native search for ${source.name} (${source.packageName}) query='$query' page=$safePage timeout=${effectiveTimeoutMs}ms")

        return executeWithClassLoader(source, effectiveTimeoutMs) {
            val mangasPage = catalogue.getSearchManga(safePage, query, catalogue.getFilterList())
            val baseUrl = (delegate as? HttpSource)?.baseUrl?.trim().orEmpty().ifEmpty { source.baseUrl }
            val mapped = mangasPage.mangas.map { manga ->
                val rawUrl = runCatching { manga.url }.getOrDefault("")
                mapOf(
                    "url" to rawUrl,
                    "fullUrl" to toFullUrl(baseUrl, rawUrl),
                    "title" to runCatching { manga.title }.getOrDefault(""),
                    "thumbnailUrl" to normalizeThumbUrl(baseUrl, manga.thumbnail_url),
                    "author" to manga.author,
                    "artist" to manga.artist,
                    "description" to manga.description,
                    "status" to manga.status,
                    "genre" to extractGenresFromSManga(manga),
                )
            }
            val elapsed = System.currentTimeMillis() - startedAt
            Log.d(TAG, "Native search finished for ${source.name}: ${mapped.size} results in ${elapsed}ms")
            mapped
        }
    }

    fun getMangaDetails(
        source: WrappedSource,
        mangaUrl: String,
        mangaTitle: String,
    ): Result<Map<String, Any?>> {
        val delegate: Source = source.delegate
        val normalizedUrl = normalizeRelativeUrl(source.baseUrl, mangaUrl)

        return executeWithClassLoader(source) {
            val manga = SManga.create().apply {
                this.url = normalizedUrl
                this.title = mangaTitle.trim()
            }
            val update = delegate.getMangaUpdate(
                manga = manga,
                chapters = emptyList(),
                fetchDetails = true,
                fetchChapters = false,
            )
            val details = update.manga()
            val baseUrl = (delegate as? HttpSource)?.baseUrl?.trim().orEmpty().ifEmpty { source.baseUrl }
            val rawUrl = runCatching { details.url }.getOrDefault(normalizedUrl).ifBlank { normalizedUrl }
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

    fun getChapterList(
        source: WrappedSource,
        mangaUrl: String,
        mangaTitle: String,
    ): Result<List<Map<String, Any?>>> {
        val delegate: Source = source.delegate
        val normalizedUrl = normalizeRelativeUrl(source.baseUrl, mangaUrl)

        return executeWithClassLoader(source) {
            val manga = SManga.create().apply {
                this.url = normalizedUrl
                this.title = mangaTitle.trim()
            }
            val update = delegate.getMangaUpdate(
                manga = manga,
                chapters = emptyList(),
                fetchDetails = false,
                fetchChapters = true,
            )
            val chapters = update.chapters()
            val baseUrl = (delegate as? HttpSource)?.baseUrl?.trim().orEmpty().ifEmpty { source.baseUrl }
            chapters.map { ch ->
                val rawUrl = runCatching { ch.url }.getOrDefault("")
                @Suppress("DEPRECATION")
                val scanlatorText = ch.scanlators.takeIf { it.isNotEmpty() }?.joinToString(", ")
                    ?: ch.scanlator
                @Suppress("DEPRECATION")
                val chapterNumber = ch.chapter_number.toDouble()
                mapOf(
                    "url" to rawUrl,
                    "fullUrl" to toFullUrl(baseUrl, rawUrl),
                    "name" to runCatching { ch.name }.getOrDefault(""),
                    "chapterNumber" to chapterNumber,
                    "dateUpload" to ch.date_upload,
                    "scanlator" to scanlatorText,
                )
            }
        }
    }

    fun getPageList(
        source: WrappedSource,
        chapterUrl: String,
        chapterName: String = "",
    ): Result<NativePagePayload> {
        val delegate: Source = source.delegate
        val normalizedUrl = normalizeRelativeUrl(source.baseUrl, chapterUrl)

        return executeWithClassLoader(source) {
            val chapter = SChapter.create().apply {
                this.url = normalizedUrl
                this.name = chapterName.trim()
            }
            val pages: List<Page> = delegate.getPageList(chapter)
            val httpSource = delegate as? HttpSource
            val resolvedImageUrls: List<String?> =
                if (httpSource != null && pages.any { it.imageUrl.isNullOrBlank() && it.url.isNotBlank() }) {
                    val sem = Semaphore(2)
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

            val baseUrl = httpSource?.baseUrl?.trim().orEmpty().ifEmpty { source.baseUrl }
            val mergedHeaders = LinkedHashMap<String, String>(extractHttpHeaders(httpSource))
            var capturedRequestHeaders = false
            val mappedPages = pages.mapIndexedNotNull { idx, page ->
                val rawImg = (resolvedImageUrls.getOrNull(idx) ?: page.imageUrl)?.trim().orEmpty()
                val pageUrl = page.url.trim()
                val imageRequest: Request? = if (httpSource != null && rawImg.isNotEmpty()) {
                    val resolvedPage = if (page.imageUrl == rawImg) {
                        page
                    } else {
                        Page(index = idx, url = page.url, imageUrl = rawImg, musicKey = page.musicKey)
                    }
                    resolveImageRequest(httpSource, resolvedPage)
                } else {
                    null
                }
                if (imageRequest != null) {
                    if (!capturedRequestHeaders) {
                        capturedRequestHeaders = true
                        for (name in imageRequest.headers.names()) {
                            val value = imageRequest.headers[name]?.trim().orEmpty()
                            if (value.isNotEmpty()) {
                                mergedHeaders[name] = value
                            }
                        }
                    }
                    val reqUrl = imageRequest.url.toString().trim()
                    if (reqUrl.isNotEmpty()) {
                        return@mapIndexedNotNull mapOf(
                            "index" to idx,
                            "pageUrl" to pageUrl,
                            "url" to pageUrl,
                            "imageUrl" to reqUrl,
                        )
                    }
                }
                if (rawImg.isEmpty() && (pageUrl.isEmpty() || pageUrl.contains("api.mangadex.org/at-home/", ignoreCase = true))) {
                    return@mapIndexedNotNull null
                }
                // Never prepend source baseUrl to a relative MangaDex@Home path if imageRequest wasn't available
                if (rawImg.startsWith("/data/") || rawImg.startsWith("/data-saver/")) {
                    val commaHost = pageUrl.substringBefore(',').trim().trimEnd('/')
                    if (commaHost.startsWith("http://") || commaHost.startsWith("https://")) {
                        return@mapIndexedNotNull mapOf(
                            "index" to idx,
                            "pageUrl" to pageUrl,
                            "url" to pageUrl,
                            "imageUrl" to "$commaHost$rawImg",
                        )
                    }
                    return@mapIndexedNotNull null
                }
                val finalImg = toFullUrl(baseUrl, rawImg.ifEmpty { pageUrl })
                mapOf(
                    "index" to idx,
                    "pageUrl" to pageUrl,
                    "url" to pageUrl,
                    "imageUrl" to finalImg,
                )
            }

            NativePagePayload(
                baseUrl = baseUrl,
                headers = mergedHeaders,
                pages = mappedPages,
            )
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

    private fun <T> executeWithClassLoader(
        source: WrappedSource,
        timeoutMs: Long = CALL_TIMEOUT_MS,
        block: suspend kotlinx.coroutines.CoroutineScope.() -> T,
    ): Result<T> {
        val prevCl = Thread.currentThread().contextClassLoader
        return try {
            Thread.currentThread().contextClassLoader = source.classLoader
            val value = runBlocking(Dispatchers.IO) {
                withTimeout(timeoutMs) {
                    block()
                }
            }
            Result.success(value)
        } catch (t: Throwable) {
            if (isCloudflareRequired(t)) {
                val msg = "CLOUDFLARE_REQUIRED: ${source.name} needs Cloudflare, use JS fallback"
                Log.w(TAG, "Cloudflare detected in ${source.name} (${source.packageName}), delegating to JS fallback")
                return Result.failure(CloudflareRequiredException(msg))
            }
            val formatted = formatErrorMessage(source, t)
            Log.e(TAG, "Error invoking ${source.name} (${source.packageName}): $formatted", t)
            Result.failure(RuntimeException(formatted, t))
        } finally {
            Thread.currentThread().contextClassLoader = prevCl
        }
    }

    private fun isCloudflareRequired(t: Throwable): Boolean {
        var cur: Throwable? = t
        val visited = HashSet<Throwable>()
        while (cur != null && visited.add(cur)) {
            if (cur is CloudflareRequiredException) return true
            val msg = cur.message?.lowercase().orEmpty()
            if (
                msg.contains("cloudflare_required") ||
                msg.contains("needs cloudflare") ||
                msg.contains("use js fallback")
            ) {
                return true
            }
            cur = cur.cause
        }
        return false
    }

    @Suppress("DEPRECATION")
    private fun extractGenresFromSManga(manga: SManga): List<String> {
        val typed = runCatching { manga.genres }.getOrNull()
        if (!typed.isNullOrEmpty()) {
            return typed.map { it.trim() }.filter { it.isNotEmpty() }
        }
        val raw = runCatching { manga.genre }.getOrNull().orEmpty()
        return raw.split(",").map { it.trim() }.filter { it.isNotEmpty() }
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
        return if (msg.isNotEmpty()) {
            "${cur.javaClass.simpleName}: $msg"
        } else {
            "${cur.javaClass.simpleName} en ${source.name}"
        }
    }
}
