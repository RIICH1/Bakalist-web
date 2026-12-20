package __APP_ID__

import android.content.Context
import android.util.Log
import __APP_ID__.extension.ExtensionLoadSummary
import __APP_ID__.extension.ExtensionManager
import __APP_ID__.extension.SourceInvoker
import __APP_ID__.reader.NativeReaderActivity
import eu.kanade.tachiyomi.network.interceptor.CloudflareRequiredException
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

@CapacitorPlugin(name = "BakalistBridge")
class BakalistBridgePlugin : Plugin() {

    private var extensionManager: ExtensionManager? = null
    private val executor: ExecutorService = Executors.newFixedThreadPool(8)

    override fun load() {
        super.load()
        activeInstanceRef = java.lang.ref.WeakReference(this)
        try {
            val ctx = resolveAppContext()
            if (ctx == null) {
                Log.w(TAG, "Context unavailable during BakalistBridge load()")
                return
            }
            TachiyomiRuntimeBridge.ensureBootstrapped(ctx)
            val manager = getOrCreateManager(ctx)
            executor.execute {
                try {
                    manager.loadAll()
                } catch (t: Throwable) {
                    Log.e(TAG, "Background loadAll failed: ${t.message}", t)
                }
            }
        } catch (t: Throwable) {
            Log.e(TAG, "BakalistBridgePlugin.load() error: ${t.message}", t)
        }
    }

    override fun handleOnDestroy() {
        if (activeInstanceRef?.get() === this) {
            activeInstanceRef = null
        }
        runCatching { executor.shutdownNow() }
        super.handleOnDestroy()
    }

    @PluginMethod
    fun loadExtensions(call: PluginCall) {
        executor.execute {
            try {
                val ctx = resolveAppContext()
                if (ctx == null) {
                    call.resolve(emptySummaryObject())
                    return@execute
                }
                val summary = getOrCreateManager(ctx).loadAll()
                call.resolve(serializeSummary(summary))
            } catch (t: Throwable) {
                Log.e(TAG, "loadExtensions failed safely: ${t.message}", t)
                call.resolve(
                    emptySummaryObject().apply {
                        put("error", t.message ?: t.javaClass.simpleName)
                    },
                )
            }
        }
    }

    @PluginMethod
    fun getAllSources(call: PluginCall) {
        executor.execute {
            try {
                val ctx = resolveAppContext()
                if (ctx == null) {
                    call.resolve(emptySummaryObject())
                    return@execute
                }
                val summary = getOrCreateManager(ctx).getSummary(ensureLoaded = true)
                call.resolve(serializeSummary(summary))
            } catch (t: Throwable) {
                Log.e(TAG, "getAllSources failed safely: ${t.message}", t)
                call.resolve(
                    emptySummaryObject().apply {
                        put("error", t.message ?: t.javaClass.simpleName)
                    },
                )
            }
        }
    }

    @PluginMethod
    fun isSourceLoaded(call: PluginCall) {
        val rawId = call.data?.opt("sourceId")
        val sourceId = when (rawId) {
            null, org.json.JSONObject.NULL -> ""
            else -> rawId.toString().trim()
        }
        val packageName = call.getString("packageName", "")?.trim().orEmpty()
        executor.execute {
            try {
                val ctx = resolveAppContext()
                val loaded = if (ctx != null) {
                    getOrCreateManager(ctx).isSourceLoaded(sourceId, packageName)
                } else {
                    false
                }
                call.resolve(
                    JSObject().apply {
                        put("loaded", loaded)
                        put("isLoaded", loaded)
                        put("sourceId", sourceId)
                        put("packageName", packageName)
                    },
                )
            } catch (t: Throwable) {
                Log.e(TAG, "isSourceLoaded error: ${t.message}", t)
                call.resolve(
                    JSObject().apply {
                        put("loaded", false)
                        put("isLoaded", false)
                        put("sourceId", sourceId)
                        put("packageName", packageName)
                        put("error", t.message ?: t.javaClass.simpleName)
                    },
                )
            }
        }
    }

    @PluginMethod
    fun reloadExtensions(call: PluginCall) {
        executor.execute {
            try {
                val ctx = resolveAppContext()
                if (ctx == null) {
                    call.resolve(emptySummaryObject())
                    return@execute
                }
                val summary = getOrCreateManager(ctx).reloadAll()
                call.resolve(serializeSummary(summary))
            } catch (t: Throwable) {
                Log.e(TAG, "reloadExtensions failed safely: ${t.message}", t)
                call.resolve(
                    emptySummaryObject().apply {
                        put("error", t.message ?: t.javaClass.simpleName)
                    },
                )
            }
        }
    }

    @PluginMethod
    fun searchInSource(call: PluginCall) {
        val rawId = call.data?.opt("sourceId")
        val sourceId = if (rawId == null || rawId == JSONObject.NULL) "" else rawId.toString().trim()
        val packageName = call.getString("packageName", "")?.trim().orEmpty()
        val query = call.getString("query", "")?.trim().orEmpty()
        val page = call.getInt("page", 1) ?: 1
        val timeoutMs = call.getInt("timeoutMs", 20_000)?.toLong() ?: 20_000L

        if (sourceId.isEmpty() && packageName.isEmpty()) {
            call.reject("Missing sourceId or packageName")
            return
        }

        executor.execute {
            val startedAt = System.currentTimeMillis()
            try {
                val ctx = resolveAppContext()
                if (ctx == null) {
                    call.reject("Context unavailable")
                    return@execute
                }
                val source = getOrCreateManager(ctx).findSource(sourceId, packageName)
                if (source == null) {
                    call.reject("Source not found: $sourceId")
                    return@execute
                }
                SourceInvoker.searchManga(source, query, page, timeoutMs).fold(
                    onSuccess = { mangas ->
                        val arr = JSArray()
                        for (manga in mangas) {
                            val obj = JSObject()
                            obj.put("url", manga["url"] ?: "")
                            obj.put("fullUrl", manga["fullUrl"] ?: manga["url"] ?: "")
                            obj.put("title", manga["title"] ?: "")
                            obj.put("thumbnailUrl", manga["thumbnailUrl"] ?: JSObject.NULL)
                            obj.put("author", manga["author"] ?: JSObject.NULL)
                            obj.put("artist", manga["artist"] ?: JSObject.NULL)
                            obj.put("description", manga["description"] ?: JSObject.NULL)
                            obj.put("status", manga["status"] ?: 0)
                            val genreList = manga["genre"] as? List<*> ?: emptyList<Any>()
                            val genreArr = JSArray()
                            for (g in genreList) {
                                g?.toString()?.takeIf { it.isNotBlank() }?.let { genreArr.put(it) }
                            }
                            obj.put("genre", genreArr)
                            arr.put(obj)
                        }
                        call.resolve(
                            JSObject().apply {
                                put("sourceId", source.id.toString())
                                put("sourceName", source.name)
                                put("lang", source.lang)
                                put("baseUrl", source.baseUrl)
                                put("durationMs", System.currentTimeMillis() - startedAt)
                                put("runtime", "native")
                                put("mangas", arr)
                            },
                        )
                    },
                    onFailure = { error ->
                        if (isCloudflareRequiredError(error)) {
                            val cfMsg = error.message ?: "Source needs Cloudflare, use JS fallback"
                            Log.w(TAG, "searchInSource needs Cloudflare (${source.name}), falling back to JS: $cfMsg")
                            call.resolve(
                                JSObject().apply {
                                    put("sourceId", source.id.toString())
                                    put("sourceName", source.name)
                                    put("lang", source.lang)
                                    put("baseUrl", source.baseUrl)
                                    put("durationMs", System.currentTimeMillis() - startedAt)
                                    put("runtime", "native")
                                    put("status", "cloudflare_required")
                                    put("needsCloudflare", true)
                                    put("requiresJsFallback", true)
                                    put("error", cfMsg)
                                    put("mangas", JSArray())
                                },
                            )
                        } else {
                            Log.e(TAG, "searchInSource failed (${source.name}): ${error.message}", error)
                            call.reject("Search failed: ${error.message ?: error.javaClass.simpleName}")
                        }
                    },
                )
            } catch (t: Throwable) {
                if (isCloudflareRequiredError(t)) {
                    val cfMsg = t.message ?: "Source needs Cloudflare, use JS fallback"
                    Log.w(TAG, "searchInSource caught Cloudflare (${sourceId}), falling back to JS: $cfMsg")
                    call.resolve(
                        JSObject().apply {
                            put("sourceId", sourceId)
                            put("sourceName", sourceId)
                            put("lang", "")
                            put("baseUrl", "")
                            put("durationMs", System.currentTimeMillis() - startedAt)
                            put("runtime", "native")
                            put("status", "cloudflare_required")
                            put("needsCloudflare", true)
                            put("requiresJsFallback", true)
                            put("error", cfMsg)
                            put("mangas", JSArray())
                        },
                    )
                } else {
                    Log.e(TAG, "searchInSource failed: ${t.message}", t)
                    call.reject("Search failed: ${t.message ?: t.javaClass.simpleName}")
                }
            }
        }
    }

    @PluginMethod
    fun getMangaDetails(call: PluginCall) {
        val rawId = call.data?.opt("sourceId")
        val sourceId = if (rawId == null || rawId == JSONObject.NULL) "" else rawId.toString().trim()
        val packageName = call.getString("packageName", "")?.trim().orEmpty()
        val mangaUrl = call.getString("mangaUrl", "")?.trim().orEmpty()
        val mangaTitle = call.getString("mangaTitle", "")?.trim().orEmpty()

        if ((sourceId.isEmpty() && packageName.isEmpty()) || mangaUrl.isEmpty()) {
            call.reject("Missing sourceId or mangaUrl")
            return
        }

        executor.execute {
            try {
                val ctx = resolveAppContext()
                if (ctx == null) {
                    call.reject("Context unavailable")
                    return@execute
                }
                val source = getOrCreateManager(ctx).findSource(sourceId, packageName)
                if (source == null) {
                    call.reject("Source not found: $sourceId")
                    return@execute
                }
                SourceInvoker.getMangaDetails(source, mangaUrl, mangaTitle).fold(
                    onSuccess = { details ->
                        val obj = JSObject()
                        obj.put("url", details["url"] ?: mangaUrl)
                        obj.put("fullUrl", details["fullUrl"] ?: mangaUrl)
                        obj.put("title", details["title"] ?: mangaTitle)
                        obj.put("author", details["author"] ?: JSObject.NULL)
                        obj.put("artist", details["artist"] ?: JSObject.NULL)
                        obj.put("description", details["description"] ?: JSObject.NULL)
                        obj.put("thumbnailUrl", details["thumbnailUrl"] ?: JSObject.NULL)
                        obj.put("status", details["status"] ?: 0)
                        val genreList = details["genre"] as? List<*> ?: emptyList<Any>()
                        val genreArr = JSArray()
                        for (g in genreList) {
                            g?.toString()?.takeIf { it.isNotBlank() }?.let { genreArr.put(it) }
                        }
                        obj.put("genre", genreArr)
                        call.resolve(obj)
                    },
                    onFailure = { error ->
                        if (isCloudflareRequiredError(error)) {
                            call.reject("CLOUDFLARE_REQUIRED: ${error.message ?: "Source needs Cloudflare, use JS fallback"}")
                        } else {
                            Log.e(TAG, "getMangaDetails failed (${source.name}): ${error.message}", error)
                            call.reject("Failed to get details: ${error.message ?: error.javaClass.simpleName}")
                        }
                    },
                )
            } catch (t: Throwable) {
                Log.e(TAG, "getMangaDetails failed: ${t.message}", t)
                call.reject("Failed: ${t.message ?: t.javaClass.simpleName}")
            }
        }
    }

    @PluginMethod
    fun getChapterList(call: PluginCall) {
        val rawId = call.data?.opt("sourceId")
        val sourceId = if (rawId == null || rawId == JSONObject.NULL) "" else rawId.toString().trim()
        val packageName = call.getString("packageName", "")?.trim().orEmpty()
        val mangaUrl = call.getString("mangaUrl", "")?.trim().orEmpty()
        val mangaTitle = call.getString("mangaTitle", "")?.trim().orEmpty()

        if ((sourceId.isEmpty() && packageName.isEmpty()) || mangaUrl.isEmpty()) {
            call.reject("Missing sourceId or mangaUrl")
            return
        }

        executor.execute {
            val startedAt = System.currentTimeMillis()
            try {
                val ctx = resolveAppContext()
                if (ctx == null) {
                    call.reject("Context unavailable")
                    return@execute
                }
                val source = getOrCreateManager(ctx).findSource(sourceId, packageName)
                if (source == null) {
                    call.reject("Source not found: $sourceId")
                    return@execute
                }
                SourceInvoker.getChapterList(source, mangaUrl, mangaTitle).fold(
                    onSuccess = { chapters ->
                        val arr = JSArray()
                        for (chapter in chapters) {
                            val obj = JSObject()
                            obj.put("url", chapter["url"] ?: "")
                            obj.put("fullUrl", chapter["fullUrl"] ?: chapter["url"] ?: "")
                            obj.put("name", chapter["name"] ?: "")
                            obj.put("chapterNumber", chapter["chapterNumber"] ?: -1.0)
                            obj.put("dateUpload", chapter["dateUpload"] ?: 0L)
                            obj.put("scanlator", chapter["scanlator"] ?: JSObject.NULL)
                            arr.put(obj)
                        }
                        call.resolve(
                            JSObject().apply {
                                put("sourceId", source.id.toString())
                                put("sourceName", source.name)
                                put("baseUrl", source.baseUrl)
                                put("durationMs", System.currentTimeMillis() - startedAt)
                                put("runtime", "native")
                                put("chapters", arr)
                            },
                        )
                    },
                    onFailure = { error ->
                        if (isCloudflareRequiredError(error)) {
                            call.reject("CLOUDFLARE_REQUIRED: ${error.message ?: "Source needs Cloudflare, use JS fallback"}")
                        } else {
                            Log.e(TAG, "getChapterList failed (${source.name}): ${error.message}", error)
                            call.reject("Failed to get chapters: ${error.message ?: error.javaClass.simpleName}")
                        }
                    },
                )
            } catch (t: Throwable) {
                Log.e(TAG, "getChapterList failed: ${t.message}", t)
                call.reject("Failed: ${t.message ?: t.javaClass.simpleName}")
            }
        }
    }

    @PluginMethod
    fun getPageList(call: PluginCall) {
        val rawId = call.data?.opt("sourceId")
        val sourceId = if (rawId == null || rawId == JSONObject.NULL) "" else rawId.toString().trim()
        val packageName = call.getString("packageName", "")?.trim().orEmpty()
        val chapterUrl = call.getString("chapterUrl", "")?.trim().orEmpty()
        val chapterName = call.getString("chapterName", "")?.trim().orEmpty()

        if ((sourceId.isEmpty() && packageName.isEmpty()) || chapterUrl.isEmpty()) {
            call.reject("Missing sourceId or chapterUrl")
            return
        }

        executor.execute {
            val startedAt = System.currentTimeMillis()
            try {
                val ctx = resolveAppContext()
                if (ctx == null) {
                    call.reject("Context unavailable")
                    return@execute
                }
                val source = getOrCreateManager(ctx).findSource(sourceId, packageName)
                if (source == null) {
                    call.reject("Source not found: $sourceId")
                    return@execute
                }
                SourceInvoker.getPageList(source, chapterUrl, chapterName).fold(
                    onSuccess = { payload ->
                        val arr = JSArray()
                        for (page in payload.pages) {
                            val obj = JSObject()
                            obj.put("index", page["index"] ?: 0)
                            obj.put("imageUrl", page["imageUrl"] ?: "")
                            obj.put("pageUrl", page["pageUrl"] ?: "")
                            obj.put("url", page["url"] ?: "")
                            arr.put(obj)
                        }
                        val headersObj = JSObject()
                        for ((k, v) in payload.headers) {
                            headersObj.put(k, v)
                        }
                        call.resolve(
                            JSObject().apply {
                                put("sourceId", source.id.toString())
                                put("sourceName", source.name)
                                put("baseUrl", payload.baseUrl)
                                put("headers", headersObj)
                                put("durationMs", System.currentTimeMillis() - startedAt)
                                put("runtime", "native")
                                put("pages", arr)
                            },
                        )
                    },
                    onFailure = { error ->
                        if (isCloudflareRequiredError(error)) {
                            call.reject("CLOUDFLARE_REQUIRED: ${error.message ?: "Source needs Cloudflare, use JS fallback"}")
                        } else {
                            Log.e(TAG, "getPageList failed (${source.name}): ${error.message}", error)
                            call.reject("Failed to get pages: ${error.message ?: error.javaClass.simpleName}")
                        }
                    },
                )
            } catch (t: Throwable) {
                Log.e(TAG, "getPageList failed: ${t.message}", t)
                call.reject("Failed: ${t.message ?: t.javaClass.simpleName}")
            }
        }
    }

    @PluginMethod
    fun openNativeReader(call: PluginCall) {
        val title = call.getString("title", "Manga") ?: "Manga"
        val chapter = call.getString("chapter", null)
            ?: call.getString("chapterName", null)
            ?: ""
        val sourceName = call.getString("sourceName", "") ?: ""
        val rawPages = call.data?.opt("pages")
        val headersObj = call.getObject("headers")
        val settingsObj = call.getObject("settings")

        val pages = ArrayList<String>()
        when (rawPages) {
            is org.json.JSONArray -> {
                for (i in 0 until rawPages.length()) {
                    val u = rawPages.optString(i, "").trim()
                    if (u.isNotEmpty()) pages.add(u)
                }
            }
            is String -> {
                runCatching {
                    val parsed = org.json.JSONArray(rawPages)
                    for (i in 0 until parsed.length()) {
                        val u = parsed.optString(i, "").trim()
                        if (u.isNotEmpty()) pages.add(u)
                    }
                }
            }
            else -> {
                val pagesArr = call.getArray("pages")
                if (pagesArr != null) {
                    for (i in 0 until pagesArr.length()) {
                        val u = pagesArr.optString(i, "").trim()
                        if (u.isNotEmpty()) pages.add(u)
                    }
                }
            }
        }
        if (pages.isEmpty()) {
            call.reject("No pages provided for native reader")
            return
        }

        val currentActivity = activity
        if (currentActivity == null) {
            call.reject("Activity unavailable")
            return
        }

        currentActivity.runOnUiThread {
            try {
                val intent = NativeReaderActivity.createIntent(
                    context = currentActivity,
                    title = title,
                    chapter = chapter,
                    sourceName = sourceName,
                    pages = pages,
                    headersJson = headersObj?.toString() ?: "{}",
                    settingsJson = settingsObj?.toString() ?: "{}",
                )
                currentActivity.startActivity(intent)
                call.resolve(JSObject().put("opened", true))
            } catch (t: Throwable) {
                Log.e(TAG, "openNativeReader failed: ${t.message}", t)
                call.reject("Failed opening native reader: ${t.message ?: t.javaClass.simpleName}")
            }
        }
    }

    @Synchronized
    private fun getOrCreateManager(ctx: Context): ExtensionManager {
        val existing = extensionManager
        if (existing != null) return existing
        return ExtensionManager(ctx).also { extensionManager = it }
    }

    private fun resolveAppContext(): Context? {
        return runCatching {
            context?.applicationContext ?: activity?.applicationContext
        }.getOrNull()
    }

    private fun emptySummaryObject(): JSObject {
        return JSObject().apply {
            put("loadedCount", 0)
            put("failedCount", 0)
            put("totalApks", 0)
            put("totalExtensions", 0)
            put("totalSources", 0)
            put("durationMs", 0L)
            put("extensions", JSArray())
            put("sources", JSArray())
            put("failed", JSArray())
        }
    }

    private fun serializeSummary(summary: ExtensionLoadSummary): JSObject {
        val extensionsArr = JSArray()
        for (ext in summary.loadedExtensions) {
            val extSourcesArr = JSArray()
            for (src in ext.sources) {
                extSourcesArr.put(
                    JSObject().apply {
                        put("id", src.id.toString())
                        put("sourceId", src.id.toString())
                        put("name", src.name)
                        put("lang", src.lang)
                        put("baseUrl", src.baseUrl)
                        put("supportsLatest", src.supportsLatest)
                        put("className", src.className)
                        put("isLoaded", true)
                    },
                )
            }
            extensionsArr.put(
                JSObject().apply {
                    put("name", ext.name)
                    put("pkgName", ext.pkgName)
                    put("packageName", ext.pkgName)
                    put("versionName", ext.versionName)
                    put("versionCode", ext.versionCode)
                    put("libVersion", ext.libVersion)
                    put("lang", ext.lang)
                    put("isNsfw", ext.isNsfw)
                    put("isShared", false)
                    put("apkPath", ext.apkPath)
                    put("isLoaded", true)
                    put("sourcesCount", ext.sources.size)
                    put("sources", extSourcesArr)
                },
            )
        }

        val sourcesArr = JSArray()
        for (sourceInfo in summary.sources) {
            sourcesArr.put(sourceInfo.toJSObject())
        }

        val failedArr = JSArray()
        for (fail in summary.failedExtensions) {
            failedArr.put(
                JSObject().apply {
                    put("packageName", fail.packageName)
                    put("appName", fail.appName)
                    put("error", fail.error)
                    put("isLoaded", false)
                },
            )
        }

        return JSObject().apply {
            put("loadedCount", summary.loadedCount)
            put("failedCount", summary.failedCount)
            put("totalApks", summary.totalApks)
            put("totalExtensions", summary.loadedCount)
            put("totalSources", summary.sources.size)
            put("durationMs", summary.durationMs)
            put("extensions", extensionsArr)
            put("sources", sourcesArr)
            put("failed", failedArr)
        }
    }

    private fun isCloudflareRequiredError(t: Throwable): Boolean {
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

    private fun emitChapterEnd(
        title: String,
        chapter: String,
        currentPage: Int,
        totalPages: Int,
    ) {
        val data = JSObject().apply {
            put("title", title)
            put("chapter", chapter)
            put("currentPage", currentPage)
            put("totalPages", totalPages)
        }
        notifyListeners("chapterEnd", data)
    }

    companion object {
        private const val TAG = "BakalistBridge"

        @Volatile
        private var activeInstanceRef: java.lang.ref.WeakReference<BakalistBridgePlugin>? = null

        fun notifyChapterEnd(
            title: String,
            chapter: String,
            currentPage: Int,
            totalPages: Int,
        ) {
            activeInstanceRef?.get()?.emitChapterEnd(title, chapter, currentPage, totalPages)
        }
    }
}
