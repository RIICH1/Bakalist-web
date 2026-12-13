package eu.kanade.tachiyomi.source.model

import java.io.Serializable

interface SChapter : Serializable {
    var url: String
    var name: String
    var date_upload: Long
    var chapter_number: Float
    var scanlator: String?

    fun copyFrom(other: SChapter) {
        name = other.name
        url = other.url
        date_upload = other.date_upload
        chapter_number = other.chapter_number
        scanlator = other.scanlator
    }

    companion object {
        fun create(): SChapter = SChapterImpl()
    }
}

class SChapterImpl : SChapter {
    override lateinit var url: String
    override lateinit var name: String
    override var date_upload: Long = 0
    override var chapter_number: Float = -1f
    override var scanlator: String? = null

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is SChapter) return false
        return url == other.url
    }

    override fun hashCode(): Int = if (this::url.isInitialized) url.hashCode() else 0
}
