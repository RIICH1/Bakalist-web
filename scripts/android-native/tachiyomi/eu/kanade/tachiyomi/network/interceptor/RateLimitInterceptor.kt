package eu.kanade.tachiyomi.network.interceptor

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Response
import java.util.concurrent.TimeUnit
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds
import kotlin.time.DurationUnit

private class RateLimitInterceptor(
    private val host: String?,
    private val permits: Int,
    private val periodMillis: Long,
) : Interceptor {
    private val timestamps = ArrayDeque<Long>()

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        if (host != null && !request.url.host.equals(host, ignoreCase = true)) {
            return chain.proceed(request)
        }
        val safePermits = permits.coerceAtLeast(1)
        val safePeriod = periodMillis.coerceAtLeast(50L)

        synchronized(this) {
            val now = System.currentTimeMillis()
            while (timestamps.size >= safePermits) {
                val oldest = timestamps.first()
                val elapsed = now - oldest
                if (elapsed < safePeriod) {
                    val waitMs = safePeriod - elapsed
                    if (waitMs > 0) {
                        Thread.sleep(waitMs)
                    }
                }
                timestamps.removeFirst()
            }
            timestamps.addLast(System.currentTimeMillis())
        }

        return chain.proceed(request)
    }
}

@JvmOverloads
fun OkHttpClient.Builder.rateLimit(
    permits: Int,
    period: Long = 1,
    unit: TimeUnit = TimeUnit.SECONDS,
): OkHttpClient.Builder {
    return addInterceptor(RateLimitInterceptor(null, permits, unit.toMillis(period)))
}

fun OkHttpClient.Builder.rateLimit(
    permits: Int,
    period: Duration = 1.seconds,
): OkHttpClient.Builder {
    return addInterceptor(RateLimitInterceptor(null, permits, period.toLong(DurationUnit.MILLISECONDS)))
}

@JvmOverloads
fun OkHttpClient.Builder.rateLimitHost(
    url: HttpUrl,
    permits: Int,
    period: Long = 1,
    unit: TimeUnit = TimeUnit.SECONDS,
): OkHttpClient.Builder {
    return addInterceptor(RateLimitInterceptor(url.host, permits, unit.toMillis(period)))
}

@JvmOverloads
fun OkHttpClient.Builder.rateLimitHost(
    url: String,
    permits: Int,
    period: Long = 1,
    unit: TimeUnit = TimeUnit.SECONDS,
): OkHttpClient.Builder {
    val parsedHost = url.toHttpUrlOrNull()?.host ?: url
    return addInterceptor(RateLimitInterceptor(parsedHost, permits, unit.toMillis(period)))
}

fun OkHttpClient.Builder.rateLimitHost(
    url: HttpUrl,
    permits: Int,
    period: Duration = 1.seconds,
): OkHttpClient.Builder {
    return addInterceptor(
        RateLimitInterceptor(url.host, permits, period.toLong(DurationUnit.MILLISECONDS)),
    )
}

fun OkHttpClient.Builder.rateLimitHost(
    url: String,
    permits: Int,
    period: Duration = 1.seconds,
): OkHttpClient.Builder {
    val parsedHost = url.toHttpUrlOrNull()?.host ?: url
    return addInterceptor(
        RateLimitInterceptor(parsedHost, permits, period.toLong(DurationUnit.MILLISECONDS)),
    )
}
