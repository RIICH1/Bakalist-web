package __APP_ID__

import android.app.Application
import android.util.Log

class BakalistApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        try {
            TachiyomiRuntimeBridge.ensureBootstrapped(this)
        } catch (t: Throwable) {
            Log.e(TAG, "Error initializing Tachiyomi/Keiyoushi native runtime: ${t.message}", t)
        }
    }

    companion object {
        private const val TAG = "BakalistApplication"
    }
}
