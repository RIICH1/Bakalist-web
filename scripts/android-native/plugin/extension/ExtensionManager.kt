package __APP_ID__.extension

import android.content.Context
import android.util.Log
import __APP_ID__.extension.model.Extension
import __APP_ID__.extension.model.SourceInfo
import __APP_ID__.extension.model.WrappedSource
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

data class ExtensionLoadFailure(
    val packageName: String,
    val appName: String,
    val error: String,
)

data class ExtensionLoadSummary(
    val loadedExtensions: List<Extension.Installed>,
    val failedExtensions: List<ExtensionLoadFailure>,
    val sources: List<SourceInfo>,
    val totalApks: Int,
    val loadedCount: Int,
    val failedCount: Int,
    val durationMs: Long,
)

class ExtensionManager(context: Context) {
    private val appContext = context.applicationContext
    private val loader = ExtensionLoader(appContext)

    private val loadedByPackage = ConcurrentHashMap<String, Extension.Installed>()
    private val sourcesById = ConcurrentHashMap<String, WrappedSource>()
    private val failuresByPackage = ConcurrentHashMap<String, ExtensionLoadFailure>()
    private val isLoaded = AtomicBoolean(false)

    @Synchronized
    fun loadAll(): ExtensionLoadSummary {
        val startedAt = System.currentTimeMillis()
        loadedByPackage.clear()
        sourcesById.clear()
        failuresByPackage.clear()

        val results = try {
            loader.loadExtensions()
        } catch (t: Throwable) {
            Log.e(TAG, "Unexpected error during loadExtensions: ${t.message}", t)
            emptyList()
        }

        for (result in results) {
            when (result) {
                is LoadResult.Success -> {
                    val ext = result.extension
                    loadedByPackage[ext.pkgName] = ext
                    for (src in ext.sources) {
                        sourcesById[src.id.toString()] = src
                    }
                }
                is LoadResult.Error -> {
                    failuresByPackage[result.packageName] = ExtensionLoadFailure(
                        packageName = result.packageName,
                        appName = result.appName,
                        error = result.message,
                    )
                }
            }
        }

        isLoaded.set(true)
        val durationMs = System.currentTimeMillis() - startedAt
        Log.d(
            TAG,
            "loadAll complete: ${loadedByPackage.size}/${results.size} APK(s) loaded, ${sourcesById.size} source(s) in ${durationMs}ms",
        )
        return snapshotSummary(durationMs)
    }

    fun reloadAll(): ExtensionLoadSummary = loadAll()

    fun getSummary(ensureLoaded: Boolean = true): ExtensionLoadSummary {
        if (ensureLoaded && !isLoaded.get()) {
            return loadAll()
        }
        return snapshotSummary(0L)
    }

    fun getAllSources(ensureLoaded: Boolean = true): List<SourceInfo> {
        if (ensureLoaded && !isLoaded.get()) {
            loadAll()
        }
        return loadedByPackage.values
            .sortedBy { it.name.lowercase() }
            .flatMap { ext ->
                ext.sources.map { src ->
                    SourceInfo(
                        id = src.id.toString(),
                        name = src.name,
                        lang = src.lang,
                        baseUrl = src.baseUrl,
                        supportsLatest = src.supportsLatest,
                        packageName = ext.pkgName,
                        className = src.className,
                        apkPath = src.apkPath,
                        isLoaded = true,
                    )
                }
            }
    }

    fun getLoadedExtensions(ensureLoaded: Boolean = true): List<Extension.Installed> {
        if (ensureLoaded && !isLoaded.get()) {
            loadAll()
        }
        return loadedByPackage.values.sortedBy { it.name.lowercase() }
    }

    fun getSource(sourceId: String): WrappedSource? {
        if (!isLoaded.get()) {
            loadAll()
        }
        return sourcesById[sourceId.trim()]
    }

    fun getSourcesByPackage(packageName: String): List<WrappedSource> {
        if (!isLoaded.get()) {
            loadAll()
        }
        val cleanPkg = packageName.trim()
        if (cleanPkg.isEmpty()) return emptyList()
        loadedByPackage[cleanPkg]?.let { return it.sources }
        val key = loadedByPackage.keys.firstOrNull { it.equals(cleanPkg, ignoreCase = true) }
        return key?.let { loadedByPackage[it]?.sources } ?: emptyList()
    }

    fun findSource(sourceId: String?, packageName: String?): WrappedSource? {
        if (!isLoaded.get()) {
            loadAll()
        }
        val cleanId = sourceId?.trim().orEmpty()
        if (cleanId.isNotEmpty()) {
            sourcesById[cleanId]?.let { return it }
        }
        val cleanPkg = packageName?.trim().orEmpty()
        if (cleanPkg.isNotEmpty()) {
            val pkgSources = getSourcesByPackage(cleanPkg)
            if (pkgSources.isNotEmpty()) {
                return pkgSources.firstOrNull { it.id.toString() == cleanId } ?: pkgSources.first()
            }
        }
        return null
    }

    fun isSourceLoaded(sourceId: String?, packageName: String?): Boolean {
        if (!isLoaded.get()) {
            loadAll()
        }
        val cleanId = sourceId?.trim().orEmpty()
        if (cleanId.isNotEmpty() && sourcesById.containsKey(cleanId)) {
            return true
        }
        val cleanPkg = packageName?.trim().orEmpty()
        if (cleanPkg.isNotEmpty()) {
            if (loadedByPackage.containsKey(cleanPkg)) return true
            if (loadedByPackage.keys.any { it.equals(cleanPkg, ignoreCase = true) }) return true
        }
        return false
    }

    private fun snapshotSummary(durationMs: Long): ExtensionLoadSummary {
        val loadedList = loadedByPackage.values.sortedBy { it.name.lowercase() }
        val failedList = failuresByPackage.values.sortedBy { it.packageName.lowercase() }
        val sourcesList = loadedList.flatMap { ext ->
            ext.sources.map { src ->
                SourceInfo(
                    id = src.id.toString(),
                    name = src.name,
                    lang = src.lang,
                    baseUrl = src.baseUrl,
                    supportsLatest = src.supportsLatest,
                    packageName = ext.pkgName,
                    className = src.className,
                    apkPath = src.apkPath,
                    isLoaded = true,
                )
            }
        }
        return ExtensionLoadSummary(
            loadedExtensions = loadedList,
            failedExtensions = failedList,
            sources = sourcesList,
            totalApks = loadedList.size + failedList.size,
            loadedCount = loadedList.size,
            failedCount = failedList.size,
            durationMs = durationMs,
        )
    }

    companion object {
        private const val TAG = "BakalistBridgeMgr"
    }
}
