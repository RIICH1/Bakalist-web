package eu.kanade.tachiyomi.source

import eu.kanade.tachiyomi.source.model.Page
import eu.kanade.tachiyomi.source.model.SChapter
import eu.kanade.tachiyomi.source.model.SManga
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import rx.Observable

interface Source {
    val id: Long
    val name: String
    val lang: String
        get() = ""

    fun fetchMangaDetails(manga: SManga): Observable<SManga>

    suspend fun getMangaDetails(manga: SManga): SManga {
        return withContext(Dispatchers.IO) {
            fetchMangaDetails(manga).toBlocking().first()
        }
    }

    fun fetchChapterList(manga: SManga): Observable<List<SChapter>>

    suspend fun getChapterList(manga: SManga): List<SChapter> {
        return withContext(Dispatchers.IO) {
            fetchChapterList(manga).toBlocking().first()
        }
    }

    fun fetchPageList(chapter: SChapter): Observable<List<Page>>

    suspend fun getPageList(chapter: SChapter): List<Page> {
        return withContext(Dispatchers.IO) {
            fetchPageList(chapter).toBlocking().first()
        }
    }
}
