package __APP_ID__;

import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

@CapacitorPlugin(name = "TachiyomiExtensionHost")
public class TachiyomiExtensionHostPlugin extends Plugin {
    private static final String TAG = "TachiyomiHost";
    private final ExecutorService executor = Executors.newCachedThreadPool();

    @Override
    public void load() {
        super.load();
        try {
            TachiyomiRuntimeBridge.INSTANCE.ensureBootstrapped(getContext());
        } catch (Throwable err) {
            Log.e(TAG, "❌ Bootstrap failed on plugin load: " + buildErrorMessage(err), err);
        }
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void verifyRuntime(PluginCall call) {
        executor.execute(() -> {
            try {
                JSONObject res = TachiyomiRuntimeBridge.INSTANCE.verifyRuntime(getContext());
                call.resolve(JSObject.fromJSONObject(res));
            } catch (Throwable err) {
                String msg = buildErrorMessage(err);
                Log.e(TAG, "❌ verifyRuntime exception: " + msg, err);
                call.reject(msg);
            }
        });
    }

    @PluginMethod
    public void inspectExtension(PluginCall call) {
        String packageName = call.getString("packageName", "");
        String apkPath = call.getString("apkPath", "");
        executor.execute(() -> {
            try {
                JSONObject res = TachiyomiRuntimeBridge.INSTANCE.inspectExtension(
                    getContext(),
                    packageName,
                    apkPath
                );
                call.resolve(JSObject.fromJSONObject(res));
            } catch (Throwable err) {
                call.reject(buildErrorMessage(err));
            }
        });
    }

    @PluginMethod
    public void loadExtension(PluginCall call) {
        String packageName = call.getString("packageName", "");
        String apkPath = call.getString("apkPath", "");
        String className = call.getString("className", call.getString("sourceClassName", ""));
        executor.execute(() -> {
            try {
                JSONObject res = TachiyomiRuntimeBridge.INSTANCE.loadExtension(
                    getContext(),
                    packageName,
                    apkPath,
                    className
                );
                call.resolve(JSObject.fromJSONObject(res));
            } catch (Throwable err) {
                String msg = buildErrorMessage(err);
                Log.e(TAG, "❌ loadExtension failed (" + packageName + "): " + msg, err);
                call.reject(msg);
            }
        });
    }

    @PluginMethod
    public void listLoadedExtensions(PluginCall call) {
        executor.execute(() -> {
            try {
                JSONObject res = TachiyomiRuntimeBridge.INSTANCE.listLoadedExtensions();
                call.resolve(JSObject.fromJSONObject(res));
            } catch (Throwable err) {
                call.reject(buildErrorMessage(err));
            }
        });
    }

    @PluginMethod
    public void getSourceHeaders(PluginCall call) {
        String sourceId = call.getString("sourceId", "");
        String packageName = call.getString("packageName", "");
        String apkPath = call.getString("apkPath", "");
        String className = call.getString("className", call.getString("sourceClassName", ""));
        executor.execute(() -> {
            try {
                JSONObject res = TachiyomiRuntimeBridge.INSTANCE.getSourceHeaders(
                    sourceId,
                    getContext(),
                    packageName,
                    apkPath,
                    className
                );
                call.resolve(JSObject.fromJSONObject(res));
            } catch (Throwable err) {
                call.reject(buildErrorMessage(err));
            }
        });
    }

    @PluginMethod
    public void search(PluginCall call) {
        String sourceId = call.getString("sourceId", "");
        String query = call.getString("query", "");
        int page = call.getInt("page", 1);
        String packageName = call.getString("packageName", "");
        String apkPath = call.getString("apkPath", "");
        String className = call.getString("className", call.getString("sourceClassName", ""));
        executor.execute(() -> {
            try {
                JSONObject res = TachiyomiRuntimeBridge.INSTANCE.search(
                    sourceId,
                    query,
                    page,
                    getContext(),
                    packageName,
                    apkPath,
                    className
                );
                call.resolve(JSObject.fromJSONObject(res));
            } catch (Throwable err) {
                call.reject(buildErrorMessage(err));
            }
        });
    }

    @PluginMethod
    public void getPopularManga(PluginCall call) {
        String sourceId = call.getString("sourceId", "");
        int page = call.getInt("page", 1);
        String packageName = call.getString("packageName", "");
        String apkPath = call.getString("apkPath", "");
        String className = call.getString("className", call.getString("sourceClassName", ""));
        executor.execute(() -> {
            try {
                JSONObject res = TachiyomiRuntimeBridge.INSTANCE.getPopularManga(
                    sourceId,
                    page,
                    getContext(),
                    packageName,
                    apkPath,
                    className
                );
                call.resolve(JSObject.fromJSONObject(res));
            } catch (Throwable err) {
                call.reject(buildErrorMessage(err));
            }
        });
    }

    @PluginMethod
    public void getLatestUpdates(PluginCall call) {
        String sourceId = call.getString("sourceId", "");
        int page = call.getInt("page", 1);
        String packageName = call.getString("packageName", "");
        String apkPath = call.getString("apkPath", "");
        String className = call.getString("className", call.getString("sourceClassName", ""));
        executor.execute(() -> {
            try {
                JSONObject res = TachiyomiRuntimeBridge.INSTANCE.getLatestUpdates(
                    sourceId,
                    page,
                    getContext(),
                    packageName,
                    apkPath,
                    className
                );
                call.resolve(JSObject.fromJSONObject(res));
            } catch (Throwable err) {
                call.reject(buildErrorMessage(err));
            }
        });
    }

    @PluginMethod
    public void getMangaDetails(PluginCall call) {
        String sourceId = call.getString("sourceId", "");
        String mangaUrl = call.getString("mangaUrl", "");
        String title = call.getString("title", "");
        String packageName = call.getString("packageName", "");
        String apkPath = call.getString("apkPath", "");
        String className = call.getString("className", call.getString("sourceClassName", ""));
        executor.execute(() -> {
            try {
                JSONObject res = TachiyomiRuntimeBridge.INSTANCE.getMangaDetails(
                    sourceId,
                    mangaUrl,
                    title,
                    getContext(),
                    packageName,
                    apkPath,
                    className
                );
                call.resolve(JSObject.fromJSONObject(res));
            } catch (Throwable err) {
                call.reject(buildErrorMessage(err));
            }
        });
    }

    @PluginMethod
    public void getChapters(PluginCall call) {
        String sourceId = call.getString("sourceId", "");
        String mangaUrl = call.getString("mangaUrl", "");
        String title = call.getString("title", "");
        String packageName = call.getString("packageName", "");
        String apkPath = call.getString("apkPath", "");
        String className = call.getString("className", call.getString("sourceClassName", ""));
        executor.execute(() -> {
            try {
                JSONObject res = TachiyomiRuntimeBridge.INSTANCE.getChapters(
                    sourceId,
                    mangaUrl,
                    title,
                    getContext(),
                    packageName,
                    apkPath,
                    className
                );
                call.resolve(JSObject.fromJSONObject(res));
            } catch (Throwable err) {
                call.reject(buildErrorMessage(err));
            }
        });
    }

    @PluginMethod
    public void getPages(PluginCall call) {
        String sourceId = call.getString("sourceId", "");
        String chapterUrl = call.getString("chapterUrl", "");
        String chapterName = call.getString("chapterName", "");
        String packageName = call.getString("packageName", "");
        String apkPath = call.getString("apkPath", "");
        String className = call.getString("className", call.getString("sourceClassName", ""));
        executor.execute(() -> {
            try {
                JSONObject res = TachiyomiRuntimeBridge.INSTANCE.getPages(
                    sourceId,
                    chapterUrl,
                    chapterName,
                    getContext(),
                    packageName,
                    apkPath,
                    className
                );
                call.resolve(JSObject.fromJSONObject(res));
            } catch (Throwable err) {
                call.reject(buildErrorMessage(err));
            }
        });
    }

    private static String buildErrorMessage(Throwable err) {
        if (err == null) return "Error desconocido en runtime nativo";
        Throwable cur = err;
        while (cur.getCause() != null && cur.getCause() != cur && cur.getMessage() == null) {
            cur = cur.getCause();
        }
        String msg = cur.getMessage();
        return (msg != null && !msg.trim().isEmpty()) ? msg : cur.getClass().getSimpleName();
    }
}
