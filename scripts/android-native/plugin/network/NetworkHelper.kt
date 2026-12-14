package __APP_ID__.network

import android.content.Context
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebSettings
import __APP_ID__.network.interceptor.UserAgentInterceptor
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class PersistentCookieJar(context: Context) : CookieJar {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val cache = ConcurrentHashMap<String, List<Cookie>>()
    private val webCookieManager: CookieManager? by lazy {
        runCatching { CookieManager.getInstance() }.getOrNull()
    }

    init {
        loadFromPrefs()
    }

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        if (cookies.isEmpty()) return
        val hostKey = url.host.lowercase()
        val now = System.currentTimeMillis()
        val merged = LinkedHashMap<String, Cookie>()

        cache[hostKey]
            ?.filter { it.expiresAt > now }
            ?.forEach { existing ->
                merged["${existing.name}|${existing.domain}|${existing.path}"] = existing
            }

        for (cookie in cookies) {
            val key = "${cookie.name}|${cookie.domain}|${cookie.path}"
            if (cookie.expiresAt <= now) {
                merged.remove(key)
            } else {
                merged[key] = cookie
            }
            runCatching {
                webCookieManager?.setCookie(url.toString(), cookie.toString())
            }
        }

        val nextList = merged.values.toList()
        if (nextList.isEmpty()) {
            cache.remove(hostKey)
        } else {
            cache[hostKey] = nextList
        }
        persistHost(hostKey, nextList)
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        val now = System.currentTimeMillis()
        val matching = LinkedHashMap<String, Cookie>()

        // 1. Persisted OkHttp cookies matching host/domain
        for ((_, cookies) in cache) {
            for (cookie in cookies) {
                if (cookie.expiresAt > now && cookie.matches(url)) {
                    matching["${cookie.name}|${cookie.domain}|${cookie.path}"] = cookie
                }
            }
        }

        // 2. Include WebView CookieManager cookies (e.g. Cloudflare clearance) if absent
        runCatching {
            val rawWebCookies = webCookieManager?.getCookie(url.toString())
            if (!rawWebCookies.isNullOrBlank()) {
                for (pair in rawWebCookies.split(";")) {
                    val parsed = Cookie.parse(url, pair.trim()) ?: continue
                    val key = "${parsed.name}|${parsed.domain}|${parsed.path}"
                    matching.putIfAbsent(key, parsed)
                }
            }
        }

        return matching.values.toList()
    }

    fun clearAll() {
        cache.clear()
        runCatching { prefs.edit().clear().apply() }
        runCatching {
            webCookieManager?.removeAllCookies(null)
            webCookieManager?.flush()
        }
    }

    private fun loadFromPrefs() {
        runCatching {
            val all = prefs.all
            val now = System.currentTimeMillis()
            for ((hostKey, rawValue) in all) {
                val jsonStr = rawValue as? String ?: continue
                val url = "https://$hostKey/".toHttpUrlOrNull() ?: continue
                val arr = runCatching { JSONArray(jsonStr) }.getOrNull() ?: continue
                val loaded = ArrayList<Cookie>(arr.length())
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val rawCookie = obj.optString("raw", "").trim()
                    if (rawCookie.isEmpty()) continue
                    val parsed = Cookie.parse(url, rawCookie) ?: continue
                    if (parsed.expiresAt > now) {
                        loaded.add(parsed)
                    }
                }
                if (loaded.isNotEmpty()) {
                    cache[hostKey] = loaded
                }
            }
        }.onFailure { err ->
            Log.w(TAG, "Failed loading persisted cookies: ${err.message}")
        }
    }

    private fun persistHost(hostKey: String, cookies: List<Cookie>) {
        runCatching {
            val persistentCookies = cookies.filter { it.persistent || it.expiresAt > System.currentTimeMillis() }
            if (persistentCookies.isEmpty()) {
                prefs.edit().remove(hostKey).apply()
                return
            }
            val arr = JSONArray()
            for (cookie in persistentCookies) {
                arr.put(JSONObject().put("raw", cookie.toString()))
            }
            prefs.edit().putString(hostKey, arr.toString()).apply()
        }.onFailure { err ->
            Log.w(TAG, "Failed persisting cookies for $hostKey: ${err.message}")
        }
    }

    companion object {
        private const val TAG = "BakalistBridgeNet"
        private const val PREFS_NAME = "bakalist_bridge_cookies"
    }
}

class NetworkHelper(context: Context) {
    private val appContext = context.applicationContext
    val cookieJar = PersistentCookieJar(appContext)

    val defaultUserAgent: String by lazy {
        try {
            WebSettings.getDefaultUserAgent(appContext)
        } catch (_: Throwable) {
            UserAgentInterceptor.FALLBACK_USER_AGENT
        }
    }

    val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .cookieJar(cookieJar)
            .addInterceptor(UserAgentInterceptor { defaultUserAgent })
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .writeTimeout(20, TimeUnit.SECONDS)
            .callTimeout(30, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()
    }
}
