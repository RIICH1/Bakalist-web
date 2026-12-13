package eu.kanade.tachiyomi.source

import eu.kanade.tachiyomi.source.model.FilterList
import eu.kanade.tachiyomi.source.model.MangasPage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import rx.Observable

interface CatalogueSource : Source {
    override val lang: String
    val supportsLatest: Boolean

    fun fetchPopularManga(page: Int): Observable<MangasPage>

    suspend fun getPopularManga(page: Int): MangasPage {
        return withContext(Dispatchers.IO) {
            fetchPopularManga(page).toBlocking().first()
        }
    }

    fun fetchSearchManga(page: Int, query: String, filters: FilterList): Observable<MangasPage>

    suspend fun getSearchManga(page: Int, query: String, filters: FilterList): MangasPage {
        return withContext(Dispatchers.IO) {
            fetchSearchManga(page, query, filters).toBlocking().first()
        }
    }

    fun fetchLatestUpdates(page: Int): Observable<MangasPage>

    suspend fun getLatestUpdates(page: Int): MangasPage {
        return withContext(Dispatchers.IO) {
            fetchLatestUpdates(page).toBlocking().first()
        }
    }

    fun getFilterList(): FilterList
}
