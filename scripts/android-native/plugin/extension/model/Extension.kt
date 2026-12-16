package __APP_ID__.extension.model

import eu.kanade.tachiyomi.source.CatalogueSource
import eu.kanade.tachiyomi.source.Source
import eu.kanade.tachiyomi.source.online.HttpSource

sealed class Extension {
    abstract val name: String
    abstract val pkgName: String
    abstract val versionName: String
    abstract val versionCode: Long
    abstract val libVersion: Double
    abstract val isNsfw: Boolean

    data class Installed(
        override val name: String,
        override val pkgName: String,
        override val versionName: String,
        override val versionCode: Long,
        override val libVersion: Double,
        override val isNsfw: Boolean,
        val lang: String,
        val apkPath: String,
        val sources: List<WrappedSource>,
        val isUnofficial: Boolean = false,
        val isObsolete: Boolean = false,
    ) : Extension()

    data class Untrusted(
        override val name: String,
        override val pkgName: String,
        override val versionName: String,
        override val versionCode: Long,
        override val libVersion: Double,
        override val isNsfw: Boolean,
        val signatureHash: String,
        val reason: String,
    ) : Extension()
}

data class WrappedSource(
    val id: Long,
    val name: String,
    val lang: String,
    val baseUrl: String,
    val supportsLatest: Boolean,
    val packageName: String,
    val className: String,
    val apkPath: String,
    val delegate: Source,
    val classLoader: ClassLoader,
) {
    companion object {
        fun fromSource(
            source: Source,
            packageName: String,
            className: String,
            apkPath: String,
            classLoader: ClassLoader,
        ): WrappedSource {
            val httpSource = source as? HttpSource
            @Suppress("DEPRECATION")
            val catalogueSource = source as? CatalogueSource
            val resolvedId = runCatching { source.id }.getOrDefault(0L)
            val resolvedName = runCatching { source.name.trim() }
                .getOrNull()
                ?.takeIf { it.isNotEmpty() }
                ?: className.substringAfterLast('.')
            @Suppress("DEPRECATION")
            val resolvedLang = runCatching {
                source.lang.trim().ifEmpty { source.language }.lowercase()
            }
                .getOrNull()
                ?.takeIf { it.isNotEmpty() }
                ?: "all"
            val resolvedBaseUrl = runCatching { httpSource?.baseUrl?.trim().orEmpty() }.getOrDefault("")
            val resolvedSupportsLatest = runCatching { catalogueSource?.supportsLatest ?: false }.getOrDefault(false)

            return WrappedSource(
                id = resolvedId,
                name = resolvedName,
                lang = resolvedLang,
                baseUrl = resolvedBaseUrl,
                supportsLatest = resolvedSupportsLatest,
                packageName = packageName,
                className = className,
                apkPath = apkPath,
                delegate = source,
                classLoader = classLoader,
            )
        }
    }
}
