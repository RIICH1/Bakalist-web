package __APP_ID__.reader

import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.PagerSnapHelper
import androidx.recyclerview.widget.RecyclerView
import __APP_ID__.BakalistBridgePlugin
import __APP_ID__.TachiyomiRuntimeBridge
import coil.ImageLoader
import coil.request.ImageRequest
import okhttp3.OkHttpClient
import org.json.JSONObject

class NativeReaderActivity : AppCompatActivity() {

    private lateinit var pageCounterView: TextView
    private lateinit var recyclerView: RecyclerView
    private lateinit var imageLoader: ImageLoader
    private var pages: List<String> = emptyList()
    private var chapterEndNotified: Boolean = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val mangaTitle = intent.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { "Manga" }
        val rawChapterLabel = intent.getStringExtra(EXTRA_CHAPTER).orEmpty()
        val chapterLabel = rawChapterLabel
            .trim()
            .replace(Regex("^(?:cap(?:[íi]tulo)?\\.?\\s*)+", RegexOption.IGNORE_CASE), "")
            .trim()
        val sourceName = intent.getStringExtra(EXTRA_SOURCE_NAME).orEmpty().ifBlank { "Fuente nativa" }
        pages = intent.getStringArrayListExtra(EXTRA_PAGES)?.filter { it.isNotBlank() } ?: emptyList()
        val headersMap = parseHeadersJson(intent.getStringExtra(EXTRA_HEADERS_JSON))
        val settingsObj = runCatching {
            val raw = intent.getStringExtra(EXTRA_SETTINGS_JSON)
            if (raw.isNullOrBlank()) JSONObject() else JSONObject(raw)
        }.getOrElse { JSONObject() }

        val readingMode = settingsObj.optString("readingMode", "webtoon")
        val rotation = settingsObj.optString("rotation", "original")
        val sidePaddingPct = settingsObj.optInt("sidePadding", 0).coerceIn(0, 100)
        val sidePadPx = ((resources.displayMetrics.widthPixels * (sidePaddingPct / 100f)) * 0.35f).toInt()

        requestedOrientation = when (rotation) {
            "free" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR
            "portrait" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
            "landscape" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            "lockedPortrait" -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            "lockedLandscape" -> ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
            "reversePortrait" -> ActivityInfo.SCREEN_ORIENTATION_REVERSE_PORTRAIT
            else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }

        val baseClient: OkHttpClient = runCatching {
            TachiyomiRuntimeBridge.getNetworkHelper(this).client
        }.getOrElse { OkHttpClient() }
        val readerClient = baseClient.newBuilder()
            .addInterceptor { chain ->
                val builder = chain.request().newBuilder()
                for ((k, v) in headersMap) {
                    if (k.isNotBlank() && v.isNotBlank()) {
                        builder.header(k, v)
                    }
                }
                chain.proceed(builder.build())
            }
            .build()

        imageLoader = ImageLoader.Builder(this)
            .okHttpClient(readerClient)
            .crossfade(true)
            .build()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0B0F1A"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }

        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#111827"))
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
        }

        val backBtn = TextView(this).apply {
            text = "← Volver"
            setTextColor(Color.parseColor("#6EA8FF"))
            textSize = 14f
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(8), dp(6), dp(12), dp(6))
            setOnClickListener { finish() }
        }

        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }

        val titleTv = TextView(this).apply {
            text = if (chapterLabel.isNotBlank()) "$mangaTitle · Cap. $chapterLabel" else mangaTitle
            setTextColor(Color.WHITE)
            textSize = 14f
            setTypeface(null, Typeface.BOLD)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }

        val subtitleTv = TextView(this).apply {
            text = "$sourceName · Lector nativo"
            setTextColor(Color.parseColor("#8A93A6"))
            textSize = 11f
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }

        titleCol.addView(titleTv)
        titleCol.addView(subtitleTv)

        pageCounterView = TextView(this).apply {
            text = if (pages.isNotEmpty()) "1 / ${pages.size}" else "0 / 0"
            setTextColor(Color.parseColor("#C7D0E0"))
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(8), dp(4), dp(4), dp(4))
        }

        topBar.addView(backBtn)
        topBar.addView(titleCol)
        topBar.addView(pageCounterView)
        root.addView(topBar)

        if (pages.isEmpty()) {
            val emptyView = TextView(this).apply {
                text = "No se recibieron páginas para mostrar."
                setTextColor(Color.parseColor("#8A93A6"))
                gravity = Gravity.CENTER
                textSize = 14f
                setPadding(dp(24), dp(48), dp(24), dp(48))
            }
            root.addView(emptyView)
        } else {
            val isHorizontalPaged = readingMode == "ltr" || readingMode == "rtl"
            val isVerticalPaged = readingMode == "vertical"
            val isReverse = readingMode == "rtl"
            val itemGapDp = if (readingMode == "webtoon-divided") 8 else if (readingMode == "webtoon") 0 else 4
            val layoutManager = LinearLayoutManager(
                this,
                if (isHorizontalPaged) LinearLayoutManager.HORIZONTAL else LinearLayoutManager.VERTICAL,
                isReverse,
            )
            recyclerView = RecyclerView(this).apply {
                this.layoutManager = layoutManager
                setPadding(sidePadPx, 0, sidePadPx, 0)
                clipToPadding = false
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    0,
                    1f,
                )
                adapter = PageAdapter(pages, imageLoader, headersMap, itemGapDp, isHorizontalPaged || isVerticalPaged)
                addOnScrollListener(object : RecyclerView.OnScrollListener() {
                    override fun onScrolled(rv: RecyclerView, dx: Int, dy: Int) {
                        val firstPos = layoutManager.findFirstVisibleItemPosition()
                        val lastPos = layoutManager.findLastVisibleItemPosition()
                        if (firstPos >= 0 && pages.isNotEmpty()) {
                            val displayPos = if (lastPos >= pages.size - 1) lastPos else firstPos
                            pageCounterView.text = "${displayPos + 1} / ${pages.size}"
                            if (!chapterEndNotified && lastPos >= pages.size - 1) {
                                chapterEndNotified = true
                                pageCounterView.text = "${pages.size} / ${pages.size} ✓"
                                BakalistBridgePlugin.notifyChapterEnd(
                                    title = mangaTitle,
                                    chapter = chapterLabel,
                                    currentPage = lastPos,
                                    totalPages = pages.size,
                                )
                            }
                        }
                    }
                })
            }
            if (isHorizontalPaged || isVerticalPaged) {
                PagerSnapHelper().attachToRecyclerView(recyclerView)
            }
            root.addView(recyclerView)
        }

        setContentView(root)
    }

    private fun parseHeadersJson(raw: String?): Map<String, String> {
        if (raw.isNullOrBlank()) return emptyMap()
        return runCatching {
            val obj = JSONObject(raw)
            val map = LinkedHashMap<String, String>()
            val keys = obj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val v = obj.optString(k, "").trim()
                if (v.isNotEmpty()) map[k] = v
            }
            map
        }.getOrDefault(emptyMap())
    }

    private fun dp(value: Int): Int {
        return (value * resources.displayMetrics.density).toInt()
    }

    private inner class PageAdapter(
        private val items: List<String>,
        private val loader: ImageLoader,
        private val headers: Map<String, String>,
        private val gapDp: Int,
        private val fillViewport: Boolean,
    ) : RecyclerView.Adapter<PageViewHolder>() {

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): PageViewHolder {
            val container = FrameLayout(parent.context).apply {
                setBackgroundColor(Color.parseColor("#0F1523"))
                layoutParams = RecyclerView.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    if (fillViewport) ViewGroup.LayoutParams.MATCH_PARENT else ViewGroup.LayoutParams.WRAP_CONTENT,
                ).apply {
                    if (!fillViewport) {
                        bottomMargin = dp(gapDp)
                    }
                }
                minimumHeight = dp(240)
            }

            val imageView = ImageView(parent.context).apply {
                adjustViewBounds = !fillViewport
                scaleType = ImageView.ScaleType.FIT_CENTER
                layoutParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    if (fillViewport) ViewGroup.LayoutParams.MATCH_PARENT else ViewGroup.LayoutParams.WRAP_CONTENT,
                    Gravity.CENTER,
                )
            }

            val spinner = ProgressBar(parent.context).apply {
                layoutParams = FrameLayout.LayoutParams(dp(32), dp(32), Gravity.CENTER)
            }

            val errorText = TextView(parent.context).apply {
                visibility = View.GONE
                gravity = Gravity.CENTER
                setTextColor(Color.parseColor("#FCA5A5"))
                textSize = 12f
                setPadding(dp(16), dp(24), dp(16), dp(24))
                layoutParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    Gravity.CENTER,
                )
            }

            container.addView(imageView)
            container.addView(spinner)
            container.addView(errorText)
            return PageViewHolder(container, imageView, spinner, errorText, loader, headers)
        }

        override fun onBindViewHolder(holder: PageViewHolder, position: Int) {
            holder.bind(items[position], position + 1)
        }

        override fun getItemCount(): Int = items.size
    }

    private class PageViewHolder(
        private val container: FrameLayout,
        private val imageView: ImageView,
        private val spinner: ProgressBar,
        private val errorText: TextView,
        private val loader: ImageLoader,
        private val headers: Map<String, String>,
    ) : RecyclerView.ViewHolder(container) {

        fun bind(url: String, pageNumber: Int) {
            spinner.visibility = View.VISIBLE
            errorText.visibility = View.GONE
            imageView.setImageDrawable(null)

            val requestBuilder = ImageRequest.Builder(container.context)
                .data(url)
                .target(
                    onStart = {
                        spinner.visibility = View.VISIBLE
                        errorText.visibility = View.GONE
                    },
                    onSuccess = { drawable ->
                        spinner.visibility = View.GONE
                        errorText.visibility = View.GONE
                        imageView.setImageDrawable(drawable)
                    },
                    onError = {
                        spinner.visibility = View.GONE
                        errorText.visibility = View.VISIBLE
                        errorText.text = "Error al cargar página $pageNumber · Toca para reintentar"
                    },
                )

            for ((k, v) in headers) {
                requestBuilder.addHeader(k, v)
            }

            errorText.setOnClickListener {
                bind(url, pageNumber)
            }

            loader.enqueue(requestBuilder.build())
        }
    }

    companion object {
        private const val EXTRA_TITLE = "extra_title"
        private const val EXTRA_CHAPTER = "extra_chapter"
        private const val EXTRA_SOURCE_NAME = "extra_source_name"
        private const val EXTRA_PAGES = "extra_pages"
        private const val EXTRA_HEADERS_JSON = "extra_headers_json"
        private const val EXTRA_SETTINGS_JSON = "extra_settings_json"

        fun createIntent(
            context: Context,
            title: String,
            chapter: String,
            sourceName: String,
            pages: ArrayList<String>,
            headersJson: String,
            settingsJson: String = "{}",
        ): Intent {
            return Intent(context, NativeReaderActivity::class.java).apply {
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_CHAPTER, chapter)
                putExtra(EXTRA_SOURCE_NAME, sourceName)
                putStringArrayListExtra(EXTRA_PAGES, pages)
                putExtra(EXTRA_HEADERS_JSON, headersJson)
                putExtra(EXTRA_SETTINGS_JSON, settingsJson)
            }
        }
    }
}
