package __APP_ID__.network.interceptor

import okhttp3.Interceptor
import okhttp3.Response

class UserAgentInterceptor(
    private val defaultUserAgentProvider: () -> String,
) : Interceptor {
    constructor() : this({ FALLBACK_USER_AGENT })

    override fun intercept(chain: Interceptor.Chain): Response {
        val originalRequest = chain.request()
        if (originalRequest.header("User-Agent") != null) {
            return chain.proceed(originalRequest)
        }
        val ua = runCatching { defaultUserAgentProvider() }
            .getOrNull()
            ?.takeIf { it.isNotBlank() }
            ?: FALLBACK_USER_AGENT

        val requestWithUa = originalRequest.newBuilder()
            .header("User-Agent", ua)
            .build()
        return chain.proceed(requestWithUa)
    }

    companion object {
        const val FALLBACK_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
    }
}
