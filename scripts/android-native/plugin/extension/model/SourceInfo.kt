package __APP_ID__.extension.model

import com.getcapacitor.JSObject
import org.json.JSONObject

data class SourceInfo(
    val id: String,
    val name: String,
    val lang: String,
    val baseUrl: String,
    val supportsLatest: Boolean,
    val packageName: String,
    val className: String,
    val apkPath: String,
    val isLoaded: Boolean,
    val error: String? = null,
) {
    fun toJSObject(): JSObject {
        return JSObject().apply {
            put("id", id)
            put("sourceId", id)
            put("name", name)
            put("lang", lang)
            put("baseUrl", baseUrl)
            put("supportsLatest", supportsLatest)
            put("packageName", packageName)
            put("className", className)
            put("apkPath", apkPath)
            put("isLoaded", isLoaded)
            if (!error.isNullOrBlank()) {
                put("error", error)
            }
        }
    }

    fun toJSONObject(): JSONObject {
        return JSONObject().apply {
            put("id", id)
            put("sourceId", id)
            put("name", name)
            put("lang", lang)
            put("baseUrl", baseUrl)
            put("supportsLatest", supportsLatest)
            put("packageName", packageName)
            put("className", className)
            put("apkPath", apkPath)
            put("isLoaded", isLoaded)
            if (!error.isNullOrBlank()) {
                put("error", error)
            }
        }
    }
}
