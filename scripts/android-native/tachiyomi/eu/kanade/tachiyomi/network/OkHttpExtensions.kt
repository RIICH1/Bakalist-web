package eu.kanade.tachiyomi.network

import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.json.Json
import kotlinx.serialization.serializer
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Response
import rx.Observable
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.io.IOException
import kotlin.coroutines.resumeWithException

val jsonMime = "application/json; charset=utf-8".toMediaType()

fun Call.asObservable(): Observable<Response> {
    return Observable.fromCallable {
        val response = execute()
        response
    }
}

fun Call.asObservableSuccess(): Observable<Response> {
    return Observable.fromCallable {
        val response = execute()
        if (!response.isSuccessful) {
            response.close()
            throw HttpException(response.code)
        }
        response
    }
}

fun Call.asObservableNoContent(): Observable<Response> {
    return Observable.fromCallable {
        val response = execute()
        if (!response.isSuccessful) {
            response.close()
            throw HttpException(response.code)
        }
        response
    }
}

suspend fun Call.await(): Response {
    val callStack = Exception().stackTrace.copyOfRange(1, Exception().stackTrace.size)
    return suspendCancellableCoroutine { continuation ->
        enqueue(
            object : Callback {
                override fun onResponse(call: Call, response: Response) {
                    continuation.resume(response) { _, res, _ ->
                        res.body?.close()
                    }
                }

                override fun onFailure(call: Call, e: IOException) {
                    if (continuation.isCancelled) return
                    e.stackTrace = callStack
                    continuation.resumeWithException(e)
                }
            },
        )
        continuation.invokeOnCancellation {
            try {
                cancel()
            } catch (_: Throwable) {
            }
        }
    }
}

suspend fun Call.awaitSuccess(): Response {
    val response = await()
    if (!response.isSuccessful) {
        response.close()
        throw HttpException(response.code)
    }
    return response
}

inline fun <reified T> Response.parseAs(json: Json = Injekt.get()): T {
    return use {
        val bodyStr = it.body?.string().orEmpty()
        json.decodeFromString(serializer(), bodyStr)
    }
}

inline fun <reified T> String.parseAs(json: Json = Injekt.get()): T {
    return json.decodeFromString(serializer(), this)
}

fun <T> Response.parseAs(strategy: DeserializationStrategy<T>, json: Json = Injekt.get()): T {
    return use {
        val bodyStr = it.body?.string().orEmpty()
        json.decodeFromString(strategy, bodyStr)
    }
}
