package eu.kanade.tachiyomi.util

import okhttp3.Response
import org.jsoup.Jsoup
import org.jsoup.nodes.Document

@JvmOverloads
fun Response.asJsoup(html: String? = null): Document {
    return use {
        val bodyHtml = html ?: it.body?.string().orEmpty()
        Jsoup.parse(bodyHtml, it.request.url.toString())
    }
}
