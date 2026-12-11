import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const androidDir = path.join(root, 'android');

if (!fs.existsSync(androidDir)) {
  console.error('android/ directory does not exist yet. Run `npx cap add android` first.');
  process.exit(1);
}

let expectedAppId = 'com.riichi.bakalist.web';
let expectedAppName = 'BakaList-web';
const capacitorConfigPath = path.join(root, 'capacitor.config.json');
if (fs.existsSync(capacitorConfigPath)) {
  try {
    const capCfg = JSON.parse(fs.readFileSync(capacitorConfigPath, 'utf8'));
    if (typeof capCfg.appId === 'string' && capCfg.appId.trim()) {
      expectedAppId = capCfg.appId.trim();
    }
    if (typeof capCfg.appName === 'string' && capCfg.appName.trim()) {
      expectedAppName = capCfg.appName.trim();
    }
  } catch {
    // Keep default expectedAppId / expectedAppName
  }
}

const rawTag = (process.argv[2] || process.env.VITE_APP_VERSION || '1.0.0').trim();
const versionMatch = rawTag.match(/(\d+(?:\.\d+)*)/);
const cleanRawTag = rawTag.replace(/^v/i, '').trim();
const versionName = (cleanRawTag || (versionMatch ? versionMatch[1] : '1.0.0')).trim();

const VERSION_CODE_BASE = 1_000_000;
const parts = (versionMatch ? versionMatch[1] : '1.0.0')
  .split('.')
  .map((n) => Number.parseInt(n, 10) || 0);
const semverNumericCode = (parts[0] || 1) * 10000 + (parts[1] || 0) * 100 + (parts[2] || 0);

function readExistingVersionCode() {
  let maxExisting = 0;
  for (const gradleName of ['build.gradle', 'build.gradle.kts']) {
    const p = path.join(androidDir, 'app', gradleName);
    if (!fs.existsSync(p)) continue;
    const content = fs.readFileSync(p, 'utf8');
    const match = content.match(/versionCode\s*=?\s*(\d+)/);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxExisting) {
        maxExisting = parsed;
      }
    }
  }
  return maxExisting;
}

const existingVersionCode = readExistingVersionCode();
const explicitBuildArg = Number.parseInt(
  process.argv[3] || process.env.GITHUB_RUN_NUMBER || process.env.VITE_APP_BUILD || '',
  10,
);

let versionCode;
if (Number.isFinite(explicitBuildArg) && explicitBuildArg > 0) {
  const buildBackedCode =
    explicitBuildArg >= VERSION_CODE_BASE ? explicitBuildArg : VERSION_CODE_BASE + explicitBuildArg;
  versionCode = Math.max(
    buildBackedCode,
    semverNumericCode,
    existingVersionCode >= VERSION_CODE_BASE ? existingVersionCode + 1 : 0,
  );
} else {
  versionCode = Math.max(
    VERSION_CODE_BASE + semverNumericCode,
    existingVersionCode > 1 ? existingVersionCode + 1 : 1,
  );
}

// 1. Ensure root android/build.gradle defines kotlin_version and kotlin-gradle-plugin
const rootGradlePath = path.join(androidDir, 'build.gradle');
if (fs.existsSync(rootGradlePath)) {
  let rootGradle = fs.readFileSync(rootGradlePath, 'utf8');

  if (!rootGradle.includes('kotlin_version')) {
    rootGradle = rootGradle.replace(
      /buildscript\s*\{/,
      "buildscript {\n    ext.kotlin_version = project.hasProperty('kotlin_version') ? rootProject.ext.kotlin_version : '1.9.24'",
    );
  }

  if (!rootGradle.includes('kotlin-gradle-plugin') && !rootGradle.includes('org.jetbrains.kotlin.android')) {
    if (/com\.android\.tools\.build:gradle:[^\n]+/.test(rootGradle)) {
      rootGradle = rootGradle.replace(
        /(classpath\s+['"]com\.android\.tools\.build:gradle:[^'"]+['"][^\n]*)/,
        '$1\n        classpath "org.jetbrains.kotlin:kotlin-gradle-plugin:$kotlin_version"',
      );
    } else if (/buildscript\s*\{[\s\S]*?dependencies\s*\{/.test(rootGradle)) {
      rootGradle = rootGradle.replace(
        /(buildscript\s*\{[\s\S]*?dependencies\s*\{)/,
        '$1\n        classpath "org.jetbrains.kotlin:kotlin-gradle-plugin:$kotlin_version"',
      );
    }
  }

  fs.writeFileSync(rootGradlePath, rootGradle, 'utf8');
  console.log('Configured root android/build.gradle with Kotlin Gradle plugin.');
}

// 2. Update AndroidManifest.xml (permissions + queries + cleartext + FileProvider check)
const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  const requiredPermissions = [
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.REQUEST_INSTALL_PACKAGES',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.QUERY_ALL_PACKAGES',
  ];

  for (const perm of requiredPermissions) {
    if (!manifest.includes(perm)) {
      manifest = manifest.replace(
        '</manifest>',
        `    <uses-permission android:name="${perm}" />\n</manifest>`,
      );
    }
  }

  if (!manifest.includes('<queries>')) {
    const queriesBlock = `    <queries>
        <package android:name="eu.kanade.tachiyomi.extension" />
        <intent>
            <action android:name="android.intent.action.MAIN" />
        </intent>
    </queries>`;
    manifest = manifest.replace('</manifest>', `${queriesBlock}\n</manifest>`);
  }

  if (!manifest.includes('android:usesCleartextTraffic')) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:usesCleartextTraffic="true"',
    );
  }

  if (!manifest.includes('androidx.core.content.FileProvider')) {
    const providerBlock = `
        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/file_paths" />
        </provider>`;
    manifest = manifest.replace('</application>', `${providerBlock}\n    </application>`);
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Updated AndroidManifest.xml with permissions, queries, and FileProvider.');
}

// 2b. Write native ExtensionDetectorPlugin.java and register it in MainActivity
const packageSegments = expectedAppId.split('.').filter(Boolean);
const javaPackageDir = path.join(androidDir, 'app', 'src', 'main', 'java', ...packageSegments);
fs.mkdirSync(javaPackageDir, { recursive: true });

const extensionDetectorJava = `package ${expectedAppId};

import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "ExtensionDetector")
public class ExtensionDetectorPlugin extends Plugin {
    private static final String[] KNOWN_PREFIXES = new String[] {
        "eu.kanade.tachiyomi.extension.",
        "eu.kanade.tachiyomi.mihonextension.",
        "app.kodai.mihon.extension.",
        "tachiyomi.extension.",
        "org.keiyoushi.extension."
    };

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getInstalledExtensions(PluginCall call) {
        executor.execute(() -> {
            try {
                PackageManager pm = getContext().getPackageManager();
                List<PackageInfo> packages;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    packages = pm.getInstalledPackages(
                        PackageManager.PackageInfoFlags.of(PackageManager.GET_META_DATA)
                    );
                } else {
                    packages = pm.getInstalledPackages(PackageManager.GET_META_DATA);
                }

                JSArray list = new JSArray();
                for (PackageInfo pkgInfo : packages) {
                    if (pkgInfo == null || pkgInfo.packageName == null || pkgInfo.applicationInfo == null) {
                        continue;
                    }
                    String packageName = pkgInfo.packageName;
                    ApplicationInfo appInfo = pkgInfo.applicationInfo;
                    Bundle meta = appInfo.metaData;

                    String matchedPrefix = findMatchingPrefix(packageName);
                    boolean hasExtensionMeta = meta != null && (
                        meta.containsKey("tachiyomi.extension.class") ||
                        meta.containsKey("tachiyomi.extension.nsfw")
                    );

                    if (matchedPrefix == null && !hasExtensionMeta) {
                        continue;
                    }

                    JSObject item = new JSObject();
                    item.put("packageName", packageName);

                    String appName = packageName;
                    try {
                        CharSequence label = appInfo.loadLabel(pm);
                        if (label != null && label.length() > 0) {
                            appName = label.toString().trim();
                        }
                    } catch (Throwable ignored) {
                    }
                    item.put("appName", appName);

                    item.put("versionName", pkgInfo.versionName != null ? pkgInfo.versionName : "");
                    long vCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                        ? pkgInfo.getLongVersionCode()
                        : pkgInfo.versionCode;
                    item.put("versionCode", vCode);

                    ParsedPkgParts parsed = parsePackageParts(packageName, matchedPrefix, appName);
                    item.put("sourceLang", parsed.lang);
                    item.put("sourceName", parsed.sourceName);

                    boolean isNsfw = meta != null && meta.getInt("tachiyomi.extension.nsfw", 0) == 1;
                    item.put("isNsfw", isNsfw);
                    item.put("isInstalled", true);

                    String iconBase64 = extractIconBase64(pm, appInfo);
                    if (iconBase64 != null) {
                        item.put("icon", iconBase64);
                    } else {
                        item.put("icon", JSObject.NULL);
                    }

                    list.put(item);
                }

                JSObject result = new JSObject();
                result.put("extensions", list);
                call.resolve(result);
            } catch (Throwable err) {
                call.reject("Error al escanear extensiones instaladas: " + err.getMessage());
            }
        });
    }

    private static String findMatchingPrefix(String packageName) {
        String lower = packageName.toLowerCase(Locale.ROOT);
        for (String prefix : KNOWN_PREFIXES) {
            if (lower.startsWith(prefix)) {
                return prefix;
            }
        }
        return null;
    }

    private static final class ParsedPkgParts {
        final String lang;
        final String sourceName;

        ParsedPkgParts(String lang, String sourceName) {
            this.lang = lang;
            this.sourceName = sourceName;
        }
    }

    private static ParsedPkgParts parsePackageParts(String packageName, String prefix, String appName) {
        String remainder = prefix != null && packageName.length() > prefix.length()
            ? packageName.substring(prefix.length())
            : packageName;
        String[] parts = remainder.split("\\\\.");
        String lang = "all";
        String source = remainder;

        if (prefix != null && parts.length >= 2) {
            lang = parts[0].toLowerCase(Locale.ROOT);
            StringBuilder sb = new StringBuilder();
            for (int i = 1; i < parts.length; i++) {
                if (sb.length() > 0) sb.append('.');
                sb.append(parts[i]);
            }
            source = sb.toString();
        } else if (parts.length >= 2 && parts[parts.length - 2].length() >= 2 && parts[parts.length - 2].length() <= 5) {
            lang = parts[parts.length - 2].toLowerCase(Locale.ROOT);
            source = parts[parts.length - 1];
        } else if (parts.length >= 1) {
            source = parts[parts.length - 1];
        }

        if (source.isEmpty()) {
            source = appName;
        }
        return new ParsedPkgParts(lang, source);
    }

    private static String extractIconBase64(PackageManager pm, ApplicationInfo appInfo) {
        try {
            Drawable drawable = appInfo.loadIcon(pm);
            if (drawable == null) return null;

            Bitmap bitmap;
            if (drawable instanceof BitmapDrawable && ((BitmapDrawable) drawable).getBitmap() != null) {
                bitmap = ((BitmapDrawable) drawable).getBitmap();
            } else {
                int w = drawable.getIntrinsicWidth() > 0 ? drawable.getIntrinsicWidth() : 96;
                int h = drawable.getIntrinsicHeight() > 0 ? drawable.getIntrinsicHeight() : 96;
                Bitmap created = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(created);
                drawable.setBounds(0, 0, canvas.getWidth(), canvas.getHeight());
                drawable.draw(canvas);
                bitmap = created;
            }

            int maxDim = 96;
            if (bitmap.getWidth() > maxDim || bitmap.getHeight() > maxDim) {
                float scale = Math.min((float) maxDim / bitmap.getWidth(), (float) maxDim / bitmap.getHeight());
                int targetW = Math.max(1, Math.round(bitmap.getWidth() * scale));
                int targetH = Math.max(1, Math.round(bitmap.getHeight() * scale));
                bitmap = Bitmap.createScaledBitmap(bitmap, targetW, targetH, true);
            }

            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.PNG, 90, baos);
            byte[] bytes = baos.toByteArray();
            if (bytes.length == 0) return null;
            return "data:image/png;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP);
        } catch (Throwable ignored) {
            return null;
        }
    }
}
`;

fs.writeFileSync(path.join(javaPackageDir, 'ExtensionDetectorPlugin.java'), extensionDetectorJava, 'utf8');
console.log(`Generated ExtensionDetectorPlugin.java in ${javaPackageDir}`);

const mainActivityJavaPath = path.join(javaPackageDir, 'MainActivity.java');
const mainActivityKtPath = path.join(javaPackageDir, 'MainActivity.kt');
if (fs.existsSync(mainActivityJavaPath)) {
  const mainActivityJava = `package ${expectedAppId};

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ExtensionDetectorPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
`;
  fs.writeFileSync(mainActivityJavaPath, mainActivityJava, 'utf8');
  console.log('Registered ExtensionDetectorPlugin in MainActivity.java.');
} else if (fs.existsSync(mainActivityKtPath)) {
  const mainActivityKt = `package ${expectedAppId}

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(ExtensionDetectorPlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
`;
  fs.writeFileSync(mainActivityKtPath, mainActivityKt, 'utf8');
  console.log('Registered ExtensionDetectorPlugin in MainActivity.kt.');
}

// 3. Ensure res/xml/file_paths.xml covers cache, files, external_cache, external_files
const xmlDir = path.join(androidDir, 'app', 'src', 'main', 'res', 'xml');
fs.mkdirSync(xmlDir, { recursive: true });
const filePathsXml = `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="my_images" path="." />
    <cache-path name="cache" path="." />
    <files-path name="files" path="." />
    <external-cache-path name="external_cache" path="." />
    <external-files-path name="external_files" path="." />
</paths>
`;
fs.writeFileSync(path.join(xmlDir, 'file_paths.xml'), filePathsXml, 'utf8');
console.log('Configured res/xml/file_paths.xml.');

// 4. Ensure strings.xml uses appName from capacitor.config.json (BakaList-web)
const stringsPath = path.join(androidDir, 'app', 'src', 'main', 'res', 'values', 'strings.xml');
if (fs.existsSync(stringsPath)) {
  let stringsXml = fs.readFileSync(stringsPath, 'utf8');
  stringsXml = stringsXml
    .replace(/<string name="app_name">.*?<\/string>/, `<string name="app_name">${expectedAppName}</string>`)
    .replace(
      /<string name="title_activity_main">.*?<\/string>/,
      `<string name="title_activity_main">${expectedAppName}</string>`,
    );
  fs.writeFileSync(stringsPath, stringsXml, 'utf8');
  console.log(`Updated strings.xml app_name to ${expectedAppName}.`);
}

// 5. Sync applicationId, namespace, versionCode, versionName, signingConfigs, and Kotlin/Java 21
for (const gradleName of ['build.gradle', 'build.gradle.kts']) {
  const appGradlePath = path.join(androidDir, 'app', gradleName);
  if (!fs.existsSync(appGradlePath)) continue;

  const isKts = gradleName.endsWith('.kts');
  let gradle = fs.readFileSync(appGradlePath, 'utf8');

  if (!isKts) {
    if (!gradle.includes('kotlin-android') && !gradle.includes('org.jetbrains.kotlin.android')) {
      gradle = gradle.replace(
        /(apply\s+plugin:\s*['"]com\.android\.application['"])/,
        "$1\napply plugin: 'kotlin-android'",
      );
    }
    if (!gradle.includes('compileOptions')) {
      gradle = gradle.replace(
        /(android\s*\{)/,
        `$1
    compileOptions {
        sourceCompatibility JavaVersion.VERSION_21
        targetCompatibility JavaVersion.VERSION_21
    }`,
      );
    }
    if (!gradle.includes('kotlinOptions') && !gradle.includes('jvmToolchain')) {
      gradle = gradle.replace(
        /(android\s*\{)/,
        `$1
    kotlinOptions {
        jvmTarget = '21'
    }`,
      );
    }
    if (!gradle.includes('signingConfigs')) {
      const signingBlock = `    signingConfigs {
        release {
            def ksPath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (ksPath) {
                storeFile file(ksPath)
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword(System.getenv("ANDROID_KEY_PASSWORD") ?: System.getenv("ANDROID_KEYSTORE_PASSWORD"))
                enableV1Signing true
                enableV2Signing true
            }
        }
    }`;
      gradle = gradle.replace(/(buildTypes\s*\{)/, `${signingBlock}\n$1`);
    }
    if (!gradle.includes('signingConfig signingConfigs.release')) {
      gradle = gradle.replace(
        /(buildTypes\s*\{[\s\S]*?release\s*\{)/,
        `$1
            if (System.getenv("ANDROID_KEYSTORE_PATH")) {
                signingConfig signingConfigs.release
            }`,
      );
    }
  } else {
    if (!gradle.includes('signingConfigs')) {
      const signingBlockKts = `    signingConfigs {
        create("release") {
            val ksPath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (!ksPath.isNullOrBlank()) {
                storeFile = file(ksPath)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD") ?: System.getenv("ANDROID_KEYSTORE_PASSWORD")
                enableV1Signing = true
                enableV2Signing = true
            }
        }
    }`;
      gradle = gradle.replace(/(buildTypes\s*\{)/, `${signingBlockKts}\n$1`);
    }
    if (!gradle.includes('signingConfigs.getByName("release")')) {
      gradle = gradle.replace(
        /(buildTypes\s*\{[\s\S]*?release\s*\{)/,
        `$1
            if (!System.getenv("ANDROID_KEYSTORE_PATH").isNullOrBlank()) {
                signingConfig = signingConfigs.getByName("release")
            }`,
      );
    }
  }

  // Enforce constant namespace & applicationId
  const nsAssignment = isKts ? `namespace = "${expectedAppId}"` : `namespace "${expectedAppId}"`;
  if (/namespace\s*=?\s*['"][^'"]*['"]/.test(gradle)) {
    gradle = gradle.replace(/namespace\s*=?\s*['"][^'"]*['"]/g, nsAssignment);
  } else {
    gradle = gradle.replace(/(android\s*\{)/, `$1\n    ${nsAssignment}`);
  }

  const appIdAssignment = isKts ? `applicationId = "${expectedAppId}"` : `applicationId "${expectedAppId}"`;
  if (/applicationId\s*=?\s*['"][^'"]*['"]/.test(gradle)) {
    gradle = gradle.replace(/applicationId\s*=?\s*['"][^'"]*['"]/g, appIdAssignment);
  } else {
    gradle = gradle.replace(/(defaultConfig\s*\{)/, `$1\n        ${appIdAssignment}`);
  }

  // Enforce monotonic versionCode & release versionName
  const vcAssignment = isKts ? `versionCode = ${versionCode}` : `versionCode ${versionCode}`;
  if (/versionCode\s*=?\s*\d+/.test(gradle)) {
    gradle = gradle.replace(/versionCode\s*=?\s*\d+/, vcAssignment);
  } else {
    gradle = gradle.replace(/(defaultConfig\s*\{)/, `$1\n        ${vcAssignment}`);
  }

  const vnAssignment = isKts ? `versionName = "${versionName}"` : `versionName "${versionName}"`;
  if (/versionName\s*=?\s*['"][^'"]*['"]/.test(gradle)) {
    gradle = gradle.replace(/versionName\s*=?\s*['"][^'"]*['"]/, vnAssignment);
  } else {
    gradle = gradle.replace(/(defaultConfig\s*\{)/, `$1\n        ${vnAssignment}`);
  }

  fs.writeFileSync(appGradlePath, gradle, 'utf8');
  console.log(
    `Updated ${gradleName} -> applicationId=${expectedAppId}, versionName=${versionName}, versionCode=${versionCode}`,
  );
}

