package eu.kanade.tachiyomi.network

import android.content.Context
import android.webkit.WebSettings
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

class NetworkHelper(
    private val context: Context,
) {
    val cookieJar: AndroidCookieJar = AndroidCookieJar()

    private val defaultUserAgent: String by lazy {
        try {
            WebSettings.getDefaultUserAgent(context)
        } catch (_: Throwable) {
            "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
        }
    }

    fun defaultUserAgentProvider(): String = defaultUserAgent

    val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .cookieJar(cookieJar)
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .callTimeout(2, TimeUnit.MINUTES)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()
    }

    val cloudflareClient: OkHttpClient
        get() = client
}
