package eu.kanade.tachiyomi.network.interceptor

import android.content.Context
import eu.kanade.tachiyomi.network.AndroidCookieJar
import kotlinx.coroutines.CoroutineScope
import logcat.LogPriority
import okhttp3.Interceptor
import okhttp3.Request
import okhttp3.Response
import tachiyomi.core.common.util.system.logcat
import java.io.IOException

/**
 * Thrown when a native source encounters a Cloudflare challenge.
 * Extends [IOException] so OkHttp interceptors and [UncaughtExceptionInterceptor]
 * propagate it cleanly without crashing background dispatcher threads.
 */
class CloudflareRequiredException(message: String) : IOException(message)

/**
 * Non-WebView Cloudflare detector for Capacitor-hosted Bakalist.
 *
 * Keeps the [CloudflareInterceptor] class identity expected by `KeiSource` and
 * `TachiyomiRuntimeBridge`, but NEVER opens a second Android WebView (which
 * collides with Capacitor's WebView process). Instead it fast-fails with
 * [CloudflareRequiredException] so the source immediately falls back to JS.
 */
@Suppress("UNUSED_PARAMETER")
class CloudflareInterceptor(
    private val context: Context,
    private val cookieManager: AndroidCookieJar,
    scope: CoroutineScope,
    defaultUserAgentProvider: () -> String,
) : WebViewInterceptor(context, scope, defaultUserAgentProvider) {

    override fun shouldIntercept(response: Response): Boolean {
        if (response.header("cf-mitigated") == "challenge") {
            return true
        }
        if (response.code != 403 && response.code != 503) {
            return false
        }

        val serverHeader = response.header("Server")?.lowercase().orEmpty()
        val isCloudflareServer = serverHeader in SERVER_CHECK || serverHeader.contains("cloudflare") || response.header("cf-ray") != null
        if (response.code == 503 && isCloudflareServer) {
            return true
        }

        val snippet = runCatching {
            response.peekBody(4096).string().lowercase()
        }.getOrDefault("")
        if (snippet.isEmpty()) return false

        return snippet.contains("just a moment") ||
            snippet.contains("cf-chl") ||
            snippet.contains("cf-browser-verification") ||
            snippet.contains("challenge-platform") ||
            snippet.contains("_cf_chl_opt") ||
            snippet.contains("attention required! | cloudflare") ||
            snippet.contains("enable javascript and cookies") ||
            snippet.contains("turnstile")
    }

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val response = chain.proceed(request)
        if (!shouldIntercept(response)) {
            return response
        }

        val statusCode = response.code
        runCatching { response.close() }
        logcat(LogPriority.WARN) {
            "CloudflareInterceptor (no-WebView): challenge detected on ${request.url.host} (HTTP $statusCode), delegating to JS fallback"
        }
        throw CloudflareRequiredException(
            "Source needs Cloudflare, use JS fallback (${request.url.host}, HTTP $statusCode)",
        )
    }

    override fun intercept(chain: Interceptor.Chain, request: Request, response: Response): Response {
        val statusCode = response.code
        runCatching { response.close() }
        logcat(LogPriority.WARN) {
            "CloudflareInterceptor (no-WebView): challenge detected on ${request.url.host} (HTTP $statusCode), delegating to JS fallback"
        }
        throw CloudflareRequiredException(
            "Source needs Cloudflare, use JS fallback (${request.url.host}, HTTP $statusCode)",
        )
    }
}

private val SERVER_CHECK = arrayOf("cloudflare-nginx", "cloudflare")
