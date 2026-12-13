package eu.kanade.tachiyomi.network

import android.webkit.CookieManager
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl

class AndroidCookieJar : CookieJar {
    private val manager: CookieManager? by lazy {
        try {
            CookieManager.getInstance()
        } catch (_: Throwable) {
            null
        }
    }

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        val cm = manager ?: return
        val urlString = url.toString()
        for (cookie in cookies) {
            cm.setCookie(urlString, cookie.toString())
        }
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        return get(url)
    }

    fun get(url: HttpUrl): List<Cookie> {
        val cm = manager ?: return emptyList()
        val rawCookies = cm.getCookie(url.toString()) ?: return emptyList()
        if (rawCookies.isBlank()) return emptyList()
        return rawCookies.split(";")
            .mapNotNull { Cookie.parse(url, it.trim()) }
    }

    fun remove(url: HttpUrl, cookieNames: List<String>? = null): Int {
        val cm = manager ?: return 0
        val urlString = url.toString()
        val rawCookies = cm.getCookie(urlString) ?: return 0
        val matching = rawCookies.split(";")
            .map { it.substringBefore("=").trim() }
            .filter { it.isNotEmpty() && (cookieNames == null || cookieNames.contains(it)) }
        for (name in matching) {
            cm.setCookie(urlString, "$name=; Max-Age=-1")
        }
        cm.flush()
        return matching.size
    }

    fun removeAll() {
        val cm = manager ?: return
        cm.removeAllCookies(null)
        cm.flush()
    }
}
