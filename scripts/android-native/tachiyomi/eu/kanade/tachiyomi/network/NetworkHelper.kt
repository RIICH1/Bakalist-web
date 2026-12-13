package eu.kanade.tachiyomi.network

import android.content.Context
import android.util.Log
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
        Log.d("TachiyomiHost", "Initializing native OkHttpClient (connect=12s, read=15s, call=25s)")
        OkHttpClient.Builder()
            .cookieJar(cookieJar)
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .callTimeout(25, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()
    }

    val cloudflareClient: OkHttpClient
        get() = client
}
