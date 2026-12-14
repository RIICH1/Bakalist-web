package __APP_ID__.extension

import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.util.Log
import __APP_ID__.TachiyomiRuntimeBridge
import __APP_ID__.extension.model.Extension
import __APP_ID__.extension.model.WrappedSource
import dalvik.system.DelegateLastClassLoader
import dalvik.system.DexClassLoader
import eu.kanade.tachiyomi.source.Source
import eu.kanade.tachiyomi.source.SourceFactory
import java.io.File
import java.lang.reflect.Method

sealed class LoadResult {
    data class Success(val extension: Extension.Installed) : LoadResult()
    data class Error(
        val packageName: String,
        val appName: String,
        val message: String,
    ) : LoadResult()
}

class ExtensionLoader(private val context: Context) {

    companion object {
        private const val TAG = "BakalistBridgeLoader"
        private const val EXTENSION_FEATURE = "tachiyomi.extension"
        private const val METADATA_SOURCE_CLASS = "tachiyomi.extension.class"
        private const val METADATA_SOURCE_FACTORY = "tachiyomi.extension.factory"
        private const val METADATA_NSFW = "tachiyomi.extension.nsfw"
        private const val METADATA_LIB_ALT = "tachiyomi.extension.lib"
        private const val METADATA_LIB_MAIN = "tachiyomix.extensionLib"

        private val KNOWN_EXTENSION_PREFIXES = listOf(
            "eu.kanade.tachiyomi.extension.",
            "eu.kanade.tachiyomi.mihonextension.",
            "app.kodai.mihon.extension.",
            "org.keiyoushi.extension.",
            "tachiyomi.extension.",
        )

        private const val LIB_VERSION_MIN = 1.2
        private const val LIB_VERSION_MAX = 1.9
    }

    fun loadExtensions(): List<LoadResult> {
        runCatching {
            TachiyomiRuntimeBridge.ensureBootstrapped(context)
        }.onFailure { err ->
            Log.e(TAG, "Runtime bootstrap warning: ${err.message}", err)
        }

        val pm = context.packageManager
        val installedPackages = queryCandidatePackages(pm)
        if (installedPackages.isEmpty()) {
            Log.d(TAG, "No installed candidate packages found.")
            return emptyList()
        }

        val results = mutableListOf<LoadResult>()
        for (candidate in installedPackages) {
            val pkgName = candidate.packageName ?: continue
            val detailedInfo = fetchDetailedPackageInfo(pm, pkgName) ?: candidate
            if (!isPackageAnExtension(detailedInfo)) {
                continue
            }
            val loaded = loadExtensionSafely(pm, detailedInfo)
            results.add(loaded)
        }
        return results
    }

    @Suppress("DEPRECATION")
    private fun queryCandidatePackages(pm: PackageManager): List<PackageInfo> {
        val allPackages: List<PackageInfo> = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getInstalledPackages(
                    PackageManager.PackageInfoFlags.of(PackageManager.GET_META_DATA.toLong()),
                )
            } else {
                pm.getInstalledPackages(PackageManager.GET_META_DATA)
            }
        } catch (binderErr: Throwable) {
            Log.w(TAG, "GET_META_DATA bulk scan fell back to lightweight scan: ${binderErr.message}")
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    pm.getInstalledPackages(PackageManager.PackageInfoFlags.of(0L))
                } else {
                    pm.getInstalledPackages(0)
                }
            } catch (t: Throwable) {
                Log.e(TAG, "Failed querying installed packages: ${t.message}", t)
                return emptyList()
            }
        }

        return allPackages.filter { pkgInfo ->
            val pkgName = pkgInfo.packageName ?: return@filter false
            if (pkgName == context.packageName) return@filter false
            val meta = pkgInfo.applicationInfo?.metaData
            val hasMeta = meta != null && (
                meta.containsKey(METADATA_SOURCE_CLASS) ||
                    meta.containsKey(METADATA_SOURCE_FACTORY) ||
                    meta.containsKey(METADATA_NSFW) ||
                    meta.containsKey(METADATA_LIB_MAIN) ||
                    meta.containsKey(METADATA_LIB_ALT)
                )
            val hasPrefix = KNOWN_EXTENSION_PREFIXES.any { pkgName.startsWith(it) }
            hasMeta || hasPrefix
        }
    }

    @Suppress("DEPRECATION")
    private fun fetchDetailedPackageInfo(pm: PackageManager, packageName: String): PackageInfo? {
        return try {
            val flags = PackageManager.GET_META_DATA or PackageManager.GET_CONFIGURATIONS
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(flags.toLong()))
            } else {
                pm.getPackageInfo(packageName, flags)
            }
        } catch (t: Throwable) {
            Log.w(TAG, "Detailed PackageInfo fallback for $packageName: ${t.message}")
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    pm.getPackageInfo(
                        packageName,
                        PackageManager.PackageInfoFlags.of(PackageManager.GET_META_DATA.toLong()),
                    )
                } else {
                    pm.getPackageInfo(packageName, PackageManager.GET_META_DATA)
                }
            } catch (_: Throwable) {
                null
            }
        }
    }

    private fun isPackageAnExtension(pkgInfo: PackageInfo): Boolean {
        val hasFeature = pkgInfo.reqFeatures?.any { it.name == EXTENSION_FEATURE } == true
        if (hasFeature) return true

        val meta = pkgInfo.applicationInfo?.metaData
        if (meta != null && (meta.containsKey(METADATA_SOURCE_CLASS) || meta.containsKey(METADATA_SOURCE_FACTORY))) {
            return true
        }
        return false
    }

    private fun loadExtensionSafely(pm: PackageManager, pkgInfo: PackageInfo): LoadResult {
        val pkgName = pkgInfo.packageName ?: "unknown.package"
        val appInfo = pkgInfo.applicationInfo
            ?: return LoadResult.Error(pkgName, pkgName, "ApplicationInfo no disponible")

        val appName = runCatching {
            appInfo.loadLabel(pm).toString().trim()
        }.getOrNull()?.takeIf { it.isNotEmpty() } ?: pkgName

        return try {
            loadExtensionInternal(pkgInfo, appInfo, pkgName, appName)
        } catch (t: Throwable) {
            val message = buildRootMessage(t)
            Log.e(TAG, "Error loading extension $pkgName: $message", t)
            LoadResult.Error(pkgName, appName, message)
        }
    }

    @Suppress("DEPRECATION")
    private fun loadExtensionInternal(
        pkgInfo: PackageInfo,
        appInfo: ApplicationInfo,
        pkgName: String,
        appName: String,
    ): LoadResult {
        val apkPath = appInfo.sourceDir
        if (apkPath.isNullOrBlank() || !File(apkPath).exists()) {
            return LoadResult.Error(pkgName, appName, "APK no encontrado en disco")
        }

        val versionName = pkgInfo.versionName.orEmpty()
        val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pkgInfo.longVersionCode
        } else {
            pkgInfo.versionCode.toLong()
        }

        val meta = appInfo.metaData ?: Bundle.EMPTY
        val libVersion = extractLibVersion(meta, versionName)
        if (libVersion > 0.0 && (libVersion < LIB_VERSION_MIN || libVersion > LIB_VERSION_MAX)) {
            return LoadResult.Error(
                pkgName,
                appName,
                "Versión de librería incompatible: $libVersion",
            )
        }

        val isNsfw = extractNsfwFlag(meta)
        val rawClasses = listOf(
            meta.getString(METADATA_SOURCE_CLASS)?.trim().orEmpty(),
            meta.getString(METADATA_SOURCE_FACTORY)?.trim().orEmpty(),
        )
            .filter { it.isNotEmpty() }
            .joinToString(";")
            .split(";")
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .map { cls -> if (cls.startsWith(".")) "$pkgName$cls" else cls }
            .distinct()

        if (rawClasses.isEmpty()) {
            return LoadResult.Error(
                pkgName,
                appName,
                "No declara tachiyomi.extension.class ni tachiyomi.extension.factory",
            )
        }

        val classLoader = createIsolatedClassLoader(pkgName, apkPath, appInfo.nativeLibraryDir)
        val wrappedSources = mutableListOf<WrappedSource>()
        val classErrors = mutableListOf<String>()

        for (rawClassName in rawClasses) {
            try {
                val clazz = Class.forName(rawClassName, false, classLoader)
                val ctor = clazz.getDeclaredConstructor().apply { isAccessible = true }
                val instance = ctor.newInstance()
                val extracted = extractSourcesFromInstance(
                    instance = instance,
                    packageName = pkgName,
                    className = rawClassName,
                    apkPath = apkPath,
                    classLoader = classLoader,
                )
                if (extracted.isEmpty()) {
                    classErrors.add("$rawClassName no produjo fuentes compatibles")
                } else {
                    wrappedSources.addAll(extracted)
                }
            } catch (t: Throwable) {
                val err = buildRootMessage(t)
                Log.e(TAG, "Failed instantiating class $rawClassName ($pkgName): $err", t)
                classErrors.add("$rawClassName: $err")
            }
        }

        if (wrappedSources.isEmpty()) {
            val combinedErr = if (classErrors.isNotEmpty()) {
                classErrors.joinToString("; ")
            } else {
                "Sin fuentes compatibles cargadas"
            }
            return LoadResult.Error(pkgName, appName, combinedErr)
        }

        val langs = wrappedSources.map { it.lang }.distinct()
        val extLang = when {
            langs.size == 1 -> langs.first()
            langs.contains("all") -> "all"
            langs.isNotEmpty() -> langs.first()
            else -> "all"
        }

        Log.d(
            TAG,
            "Loaded extension $pkgName ($appName) -> ${wrappedSources.size} source(s)",
        )

        return LoadResult.Success(
            Extension.Installed(
                name = appName.replace(Regex("^(?:Tachiyomi|Mihon|Keiyoushi|Aniyomi):\\s*", RegexOption.IGNORE_CASE), "").trim()
                    .ifEmpty { appName },
                pkgName = pkgName,
                versionName = versionName,
                versionCode = versionCode,
                libVersion = libVersion,
                isNsfw = isNsfw,
                lang = extLang,
                apkPath = apkPath,
                sources = wrappedSources,
            ),
        )
    }

    private fun createIsolatedClassLoader(
        packageName: String,
        apkPath: String,
        nativeLibDir: String?,
    ): ClassLoader {
        val parentLoader = context.classLoader
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            DelegateLastClassLoader(apkPath, nativeLibDir, parentLoader)
        } else {
            val safeName = packageName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            val odexDir = File(context.codeCacheDir, "bakalist_bridge_odex/$safeName").apply {
                mkdirs()
            }
            DexClassLoader(apkPath, odexDir.absolutePath, nativeLibDir, parentLoader)
        }
    }

    private fun extractSourcesFromInstance(
        instance: Any,
        packageName: String,
        className: String,
        apkPath: String,
        classLoader: ClassLoader,
    ): List<WrappedSource> {
        return when (instance) {
            is SourceFactory -> {
                instance.createSources().map { src ->
                    WrappedSource.fromSource(
                        source = src,
                        packageName = packageName,
                        className = className,
                        apkPath = apkPath,
                        classLoader = classLoader,
                    )
                }
            }
            is Source -> {
                listOf(
                    WrappedSource.fromSource(
                        source = instance,
                        packageName = packageName,
                        className = className,
                        apkPath = apkPath,
                        classLoader = classLoader,
                    ),
                )
            }
            else -> {
                // Reflective fallback for non-standard factory/source types (without invoking search)
                val createSourcesMethod = findZeroArgMethod(instance.javaClass, "createSources")
                if (createSourcesMethod != null) {
                    val created = createSourcesMethod.invoke(instance) as? Iterable<*>
                    val out = mutableListOf<WrappedSource>()
                    created?.forEach { item ->
                        if (item is Source) {
                            out.add(
                                WrappedSource.fromSource(
                                    source = item,
                                    packageName = packageName,
                                    className = className,
                                    apkPath = apkPath,
                                    classLoader = classLoader,
                                ),
                            )
                        } else if (item != null) {
                            reflectSingleSource(item, packageName, className, apkPath, classLoader)?.let {
                                out.add(it)
                            }
                        }
                    }
                    out
                } else {
                    listOfNotNull(
                        reflectSingleSource(instance, packageName, className, apkPath, classLoader),
                    )
                }
            }
        }
    }

    private fun reflectSingleSource(
        instance: Any,
        packageName: String,
        className: String,
        apkPath: String,
        classLoader: ClassLoader,
    ): WrappedSource? {
        val getId = findZeroArgMethod(instance.javaClass, "getId") ?: return null
        val getName = findZeroArgMethod(instance.javaClass, "getName") ?: return null
        val getLang = findZeroArgMethod(instance.javaClass, "getLang")
        val getBaseUrl = findZeroArgMethod(instance.javaClass, "getBaseUrl")
        val getSupportsLatest = findZeroArgMethod(instance.javaClass, "getSupportsLatest")

        val id = (getId.invoke(instance) as? Number)?.toLong() ?: return null
        val name = (getName.invoke(instance) as? String)?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val lang = (getLang?.invoke(instance) as? String)?.trim()?.lowercase()?.takeIf { it.isNotEmpty() } ?: "all"
        val baseUrl = (getBaseUrl?.invoke(instance) as? String)?.trim().orEmpty()
        val supportsLatest = (getSupportsLatest?.invoke(instance) as? Boolean) ?: false

        return WrappedSource(
            id = id,
            name = name,
            lang = lang,
            baseUrl = baseUrl,
            supportsLatest = supportsLatest,
            packageName = packageName,
            className = className,
            apkPath = apkPath,
            delegate = instance,
            classLoader = classLoader,
        )
    }

    private fun findZeroArgMethod(clazz: Class<*>, methodName: String): Method? {
        return runCatching {
            clazz.getMethod(methodName).apply { isAccessible = true }
        }.getOrNull()
    }

    @Suppress("DEPRECATION")
    private fun extractLibVersion(meta: Bundle, versionName: String): Double {
        for (key in listOf(METADATA_LIB_MAIN, METADATA_LIB_ALT)) {
            if (!meta.containsKey(key)) continue
            val raw = meta.get(key)
            when (raw) {
                is Number -> return raw.toDouble()
                is String -> raw.trim().toDoubleOrNull()?.let { return it }
            }
        }
        val match = Regex("^(\\d+\\.\\d+)").find(versionName.trim())
        return match?.groupValues?.getOrNull(1)?.toDoubleOrNull() ?: 0.0
    }

    @Suppress("DEPRECATION")
    private fun extractNsfwFlag(meta: Bundle): Boolean {
        if (!meta.containsKey(METADATA_NSFW)) return false
        return when (val raw = meta.get(METADATA_NSFW)) {
            is Number -> raw.toInt() == 1
            is Boolean -> raw
            is String -> raw.trim() == "1" || raw.equals("true", ignoreCase = true)
            else -> false
        }
    }

    private fun buildRootMessage(t: Throwable): String {
        var cur: Throwable = t
        val seen = HashSet<Throwable>()
        while (cur.cause != null && seen.add(cur)) {
            cur = cur.cause!!
        }
        val msg = cur.message?.trim().orEmpty()
        return if (msg.isNotEmpty()) "${cur.javaClass.simpleName}: $msg" else cur.javaClass.simpleName
    }
}
