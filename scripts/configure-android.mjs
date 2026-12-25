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

// 1. Ensure root android/build.gradle defines kotlin_version 2.4.10, kotlin-gradle-plugin, kotlin-serialization, and JitPack
const rootGradlePath = path.join(androidDir, 'build.gradle');
if (fs.existsSync(rootGradlePath)) {
  let rootGradle = fs.readFileSync(rootGradlePath, 'utf8');

  if (!rootGradle.includes('kotlin_version')) {
    rootGradle = rootGradle.replace(
      /buildscript\s*\{/,
      "buildscript {\n    ext.kotlin_version = project.hasProperty('kotlin_version') ? rootProject.ext.kotlin_version : '2.4.10'",
    );
  } else {
    rootGradle = rootGradle.replace(
      /(ext\.kotlin_version\s*=[^\n]*?)'[12]\.\d+\.\d+'/,
      "$1'2.4.10'",
    );
  }

  if (/com\.android\.tools\.build:gradle:[^\n]+/.test(rootGradle)) {
    rootGradle = rootGradle.replace(
      /(['"])com\.android\.tools\.build:gradle:[^'"]+\1/,
      "'com.android.tools.build:gradle:8.13.0'",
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

  if (!rootGradle.includes('kotlin-serialization')) {
    if (/kotlin-gradle-plugin/.test(rootGradle)) {
      rootGradle = rootGradle.replace(
        /(classpath\s+["']org\.jetbrains\.kotlin:kotlin-gradle-plugin:[^"']+["'][^\n]*)/,
        '$1\n        classpath "org.jetbrains.kotlin:kotlin-serialization:$kotlin_version"',
      );
    } else if (/buildscript\s*\{[\s\S]*?dependencies\s*\{/.test(rootGradle)) {
      rootGradle = rootGradle.replace(
        /(buildscript\s*\{[\s\S]*?dependencies\s*\{)/,
        '$1\n        classpath "org.jetbrains.kotlin:kotlin-serialization:$kotlin_version"',
      );
    }
  }

  if (!rootGradle.includes('https://jitpack.io')) {
    rootGradle = rootGradle.replace(
      /(repositories\s*\{[^{}]*?mavenCentral\(\))/g,
      "$1\n        maven { url 'https://jitpack.io' }",
    );
  }

  if (!rootGradle.includes('https://repo1.maven.org/maven2/')) {
    rootGradle = rootGradle.replace(
      /(repositories\s*\{[^{}]*?maven\s*\{\s*url\s*'https:\/\/jitpack\.io'\s*\})/g,
      "$1\n        // Fallback mirror al final para no ralentizar resolución primaria\n        maven { url 'https://repo1.maven.org/maven2/' }",
    );
  }

  fs.writeFileSync(rootGradlePath, rootGradle, 'utf8');
  console.log('Configured root android/build.gradle with AGP 8.13.0, Kotlin 2.4.10, serialization plugin, and JitPack.');
}

// 1b. Update android/variables.gradle (compileSdkVersion = 36 for okhttp-android 5.4.0, minSdkVersion >= 26, androidxWebkitVersion = 1.18.0)
const variablesGradlePath = path.join(androidDir, 'variables.gradle');
if (fs.existsSync(variablesGradlePath)) {
  let varsGradle = fs.readFileSync(variablesGradlePath, 'utf8');
  if (/compileSdkVersion\s*=\s*\d+/.test(varsGradle)) {
    varsGradle = varsGradle.replace(/compileSdkVersion\s*=\s*\d+/, 'compileSdkVersion = 36');
  } else {
    varsGradle = varsGradle.replace(/ext\s*\{/, 'ext {\n    compileSdkVersion = 36');
  }
  if (/minSdkVersion\s*=\s*\d+/.test(varsGradle)) {
    varsGradle = varsGradle.replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 26');
  } else {
    varsGradle = varsGradle.replace(/ext\s*\{/, 'ext {\n    minSdkVersion = 26');
  }
  if (/androidxWebkitVersion\s*=\s*['"][^'"]*['"]/.test(varsGradle)) {
    varsGradle = varsGradle.replace(/androidxWebkitVersion\s*=\s*['"][^'"]*['"]/, "androidxWebkitVersion = '1.18.0'");
  } else {
    varsGradle = varsGradle.replace(/ext\s*\{/, "ext {\n    androidxWebkitVersion = '1.18.0'");
  }
  fs.writeFileSync(variablesGradlePath, varsGradle, 'utf8');
  console.log('Configured android/variables.gradle (compileSdkVersion=36, minSdkVersion=26, androidxWebkitVersion=1.18.0).');
}

// 1b-2. Ensure Gradle daemon has enough heap memory for Kotlin 2.4 + vendored modules + R8
const gradlePropertiesPath = path.join(androidDir, 'gradle.properties');
if (fs.existsSync(gradlePropertiesPath)) {
  let gradleProps = fs.readFileSync(gradlePropertiesPath, 'utf8');
  if (/org\.gradle\.jvmargs\s*=/.test(gradleProps)) {
    gradleProps = gradleProps.replace(
      /org\.gradle\.jvmargs\s*=\s*-Xmx1536m\b/,
      'org.gradle.jvmargs=-Xmx3072m -XX:MaxMetaspaceSize=1024m',
    );
  } else {
    gradleProps += '\norg.gradle.jvmargs=-Xmx3072m -XX:MaxMetaspaceSize=1024m\n';
  }
  fs.writeFileSync(gradlePropertiesPath, gradleProps, 'utf8');
  console.log('Configured android/gradle.properties heap size (-Xmx3072m).');
}

// 1c. Wire vendored :mihon-core-common, :mihon-source-api, :keiyoushi-core in android/settings.gradle
const settingsGradlePath = path.join(androidDir, 'settings.gradle');
if (fs.existsSync(settingsGradlePath)) {
  let settingsGradle = fs.readFileSync(settingsGradlePath, 'utf8');
  if (settingsGradle.includes('pluginManagement') && !settingsGradle.includes('https://repo1.maven.org/maven2/')) {
    settingsGradle = settingsGradle.replace(
      /(pluginManagement\s*\{[\s\S]*?repositories\s*\{[^{}]*?(?:gradlePluginPortal\(\)|mavenCentral\(\)))/,
      "$1\n        // Mirrors solo como fallback al final\n        maven { url 'https://repo1.maven.org/maven2/' }",
    );
  }
  if (settingsGradle.includes('dependencyResolutionManagement') && !settingsGradle.includes('https://jitpack.io')) {
    settingsGradle = settingsGradle.replace(
      /(dependencyResolutionManagement\s*\{[\s\S]*?repositories\s*\{[^{}]*?mavenCentral\(\))/,
      "$1\n        maven { url 'https://jitpack.io' }",
    );
  }

  const vendorModules = [
    { name: ':mihon-core-common', dir: '../vendor/mihon/core/common' },
    { name: ':mihon-source-api', dir: '../vendor/mihon/source-api' },
    { name: ':keiyoushi-core', dir: '../vendor/keiyoushi-extensions-source/core' },
  ];
  for (const mod of vendorModules) {
    if (!settingsGradle.includes(`'${mod.name}'`) && !settingsGradle.includes(`"${mod.name}"`)) {
      settingsGradle += `\ninclude '${mod.name}'\nproject('${mod.name}').projectDir = new File('${mod.dir}')\n`;
    }
  }

  fs.writeFileSync(settingsGradlePath, settingsGradle, 'utf8');
  console.log('Configured android/settings.gradle with vendored Keiyoushi & Mihon modules.');
}

// 2. Update AndroidManifest.xml (permissions + queries + BakalistApplication + cleartext + FileProvider check)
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

  if (!/<application[^>]*android:name=/.test(manifest)) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:name=".BakalistApplication"',
    );
  } else {
    manifest = manifest.replace(
      /(<application[^>]*android:name=")[^"]*(")/,
      '$1.BakalistApplication$2',
    );
  }

  if (!manifest.includes('android:usesCleartextTraffic')) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:usesCleartextTraffic="true"',
    );
  }

  if (!manifest.includes('android:alwaysRetainTaskState')) {
    manifest = manifest.replace(
      /<activity\b/,
      '<activity\n            android:alwaysRetainTaskState="true"',
    );
  }

  if (!manifest.includes('android:launchMode=')) {
    manifest = manifest.replace(
      /<activity\b/,
      '<activity\n            android:launchMode="singleTask"',
    );
  } else {
    manifest = manifest.replace(
      /android:launchMode="[^"]*"/,
      'android:launchMode="singleTask"',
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

  if (!manifest.includes('NativeReaderActivity')) {
    const readerActivityBlock = `
        <activity
            android:name=".reader.NativeReaderActivity"
            android:exported="false"
            android:theme="@style/AppTheme.NoActionBar" />`;
    manifest = manifest.replace('</application>', `${readerActivityBlock}\n    </application>`);
  }

  if (!manifest.includes('android:scheme="bakalist"')) {
    const deepLinkFilter = `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="bakalist" android:host="callback" />
            </intent-filter>`;
    manifest = manifest.replace(
      /(<activity\b[^>]*android:name="\.MainActivity"[^>]*>[\s\S]*?)(\s*<\/activity>)/,
      `$1${deepLinkFilter}$2`,
    );
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Updated AndroidManifest.xml with permissions, queries, task retention, bakalist://callback deep link, NativeReaderActivity, and FileProvider.');
}

const stylesPath = path.join(androidDir, 'app', 'src', 'main', 'res', 'values', 'styles.xml');
if (fs.existsSync(stylesPath)) {
  let stylesXml = fs.readFileSync(stylesPath, 'utf8');
  if (!stylesXml.includes('android:windowBackground')) {
    stylesXml = stylesXml.replace(
      /(<style[^>]+name="AppTheme\.NoActionBar[^"]*"[^>]*>)/g,
      '$1\n        <item name="android:windowBackground">#0B0F1A</item>\n        <item name="android:statusBarColor">#0B0F1A</item>\n        <item name="android:navigationBarColor">#0B0F1A</item>',
    );
    fs.writeFileSync(stylesPath, stylesXml, 'utf8');
    console.log('Configured dark windowBackground in styles.xml.');
  }
}

// 2b. Write native ExtensionDetectorPlugin.java and register it in MainActivity
const packageSegments = expectedAppId.split('.').filter(Boolean);
const javaPackageDir = path.join(androidDir, 'app', 'src', 'main', 'java', ...packageSegments);
fs.mkdirSync(javaPackageDir, { recursive: true });

const extensionDetectorJava = `package ${expectedAppId};

import android.content.pm.ApplicationInfo;
import android.content.pm.FeatureInfo;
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
                int flags = PackageManager.GET_META_DATA;
                List<PackageInfo> packages;
                boolean usedLightweightFallback = false;
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        packages = pm.getInstalledPackages(
                            PackageManager.PackageInfoFlags.of(flags)
                        );
                    } else {
                        packages = pm.getInstalledPackages(flags);
                    }
                } catch (Throwable binderErr) {
                    usedLightweightFallback = true;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        packages = pm.getInstalledPackages(
                            PackageManager.PackageInfoFlags.of(0)
                        );
                    } else {
                        packages = pm.getInstalledPackages(0);
                    }
                }

                JSArray list = new JSArray();
                for (PackageInfo pkgInfo : packages) {
                    try {
                        if (pkgInfo == null || pkgInfo.packageName == null) {
                            continue;
                        }
                        String packageName = pkgInfo.packageName;
                        String matchedPrefix = findMatchingPrefix(packageName);

                        if (usedLightweightFallback) {
                            if (matchedPrefix == null) {
                                continue;
                            }
                            try {
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                                    pkgInfo = pm.getPackageInfo(
                                        packageName,
                                        PackageManager.PackageInfoFlags.of(PackageManager.GET_META_DATA)
                                    );
                                } else {
                                    pkgInfo = pm.getPackageInfo(packageName, PackageManager.GET_META_DATA);
                                }
                            } catch (Throwable ignored) {
                            }
                        }

                        if (pkgInfo == null || pkgInfo.applicationInfo == null) {
                            continue;
                        }
                        ApplicationInfo appInfo = pkgInfo.applicationInfo;
                        Bundle meta = appInfo.metaData;

                        boolean hasExtensionMeta = meta != null && (
                            meta.containsKey("tachiyomi.extension.class") ||
                            meta.containsKey("tachiyomi.extension.factory") ||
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
                    item.put("apkPath", appInfo.sourceDir != null ? appInfo.sourceDir : "");

                    String rawExtClass = meta != null ? meta.getString("tachiyomi.extension.class", "") : "";
                    String rawFactoryClass = meta != null ? meta.getString("tachiyomi.extension.factory", "") : "";
                    if ((rawExtClass == null || rawExtClass.trim().isEmpty()) && rawFactoryClass != null) {
                        rawExtClass = rawFactoryClass;
                    } else if (rawExtClass != null && !rawExtClass.trim().isEmpty() && rawFactoryClass != null && !rawFactoryClass.trim().isEmpty()) {
                        rawExtClass = rawExtClass + ";" + rawFactoryClass;
                    }
                    StringBuilder resolvedClasses = new StringBuilder();
                    JSArray classArray = new JSArray();
                    if (rawExtClass != null && !rawExtClass.trim().isEmpty()) {
                        for (String part : rawExtClass.split(";")) {
                            String trimmed = part != null ? part.trim() : "";
                            if (trimmed.isEmpty()) continue;
                            String fqcn = trimmed.startsWith(".") ? (packageName + trimmed) : trimmed;
                            if (resolvedClasses.length() > 0) resolvedClasses.append(";");
                            resolvedClasses.append(fqcn);
                            classArray.put(fqcn);
                        }
                    }
                    item.put("sourceClassName", resolvedClasses.toString());
                    item.put("sourceClassNames", classArray);

                    String iconBase64 = extractIconBase64(pm, appInfo);
                    if (iconBase64 != null) {
                        item.put("icon", iconBase64);
                    } else {
                        item.put("icon", JSObject.NULL);
                    }

                    list.put(item);
                    } catch (Throwable ignored) {
                    }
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

const cloudflareSolverJava = `package ${expectedAppId};

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "CloudflareSolver")
public class CloudflareSolverPlugin extends Plugin {
    private static final long POLL_INTERVAL_MS = 700L;

    @PluginMethod
    public void getCookies(PluginCall call) {
        String url = call.getString("url", "");
        if (!isValidHttpUrl(url)) {
            call.reject("URL inválida");
            return;
        }
        try {
            CookieManager cm = CookieManager.getInstance();
            String cookie = cm != null ? cm.getCookie(url) : "";
            JSObject out = new JSObject();
            out.put("cookie", cookie != null ? cookie : "");
            call.resolve(out);
        } catch (Throwable err) {
            call.reject("No se pudieron leer las cookies: " + err.getMessage());
        }
    }

    @PluginMethod
    public void clearCookies(PluginCall call) {
        try {
            CookieManager cm = CookieManager.getInstance();
            if (cm != null) {
                cm.removeAllCookies(null);
                cm.flush();
            }
            call.resolve();
        } catch (Throwable err) {
            call.reject("No se pudieron limpiar las cookies: " + err.getMessage());
        }
    }

    @PluginMethod
    public void scrapePage(PluginCall call) {
        String rawUrl = call.getString("url", "");
        if (!isValidHttpUrl(rawUrl)) {
            call.reject("Solo se permiten URLs http o https válidas");
            return;
        }
        int requestedTimeout = call.getInt("timeoutMs", call.getInt("timeout", 20000));
        long timeoutMs = Math.max(4000L, Math.min(90000L, requestedTimeout));
        String customUa = call.getString("userAgent", "");
        String waitForSelector = call.getString("waitForSelector", "");
        int requestedWaitMs = call.getInt("waitForTimeoutMs", call.getInt("waitForTimeout", 4500));
        long waitForTimeoutMs = Math.max(0L, Math.min(15000L, requestedWaitMs));

        Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("Actividad Android no disponible para WebView");
            return;
        }

        Handler mainHandler = new Handler(Looper.getMainLooper());
        mainHandler.post(() -> startChallengeSession(activity, mainHandler, call, rawUrl, false, timeoutMs, customUa, waitForSelector, waitForTimeoutMs, true));
    }

    @PluginMethod
    public void solveChallenge(PluginCall call) {
        String rawUrl = call.getString("url", "");
        if (!isValidHttpUrl(rawUrl)) {
            call.reject("Solo se permiten URLs http o https válidas");
            return;
        }
        boolean interactive = call.getBoolean("interactive", false);
        int requestedTimeout = call.getInt("timeoutMs", interactive ? 60000 : 25000);
        long timeoutMs = Math.max(3000L, Math.min(90000L, requestedTimeout));
        String customUa = call.getString("userAgent", "");
        String waitForSelector = call.getString("waitForSelector", "");
        int requestedWaitMs = call.getInt("waitForTimeoutMs", 0);
        long waitForTimeoutMs = Math.max(0L, Math.min(15000L, requestedWaitMs));

        Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("Actividad Android no disponible para WebView");
            return;
        }

        Handler mainHandler = new Handler(Looper.getMainLooper());
        mainHandler.post(() -> startChallengeSession(activity, mainHandler, call, rawUrl, interactive, timeoutMs, customUa, waitForSelector, waitForTimeoutMs, false));
    }

    private void startChallengeSession(
        Activity activity,
        Handler mainHandler,
        PluginCall call,
        String targetUrl,
        boolean interactive,
        long timeoutMs,
        String customUa,
        String waitForSelector,
        long waitForTimeoutMs,
        boolean scrapeMode
    ) {
        AtomicBoolean finished = new AtomicBoolean(false);
        final WebView[] webViewRef = new WebView[1];
        final Dialog[] dialogRef = new Dialog[1];
        final FrameLayout[] hiddenHostRef = new FrameLayout[1];
        final TextView[] subTvRef = new TextView[1];
        final String[] hostLabelRef = new String[] { targetUrl };
        final long[] cfClearedAtRef = new long[] { 0L };
        final boolean[] pageFinishedRef = new boolean[] { false };
        final String[] mainErrorRef = new String[] { null };
        final boolean[] cfChallengeHeaderSeenRef = new boolean[] { false };
        final int[] mainHttpErrorCodeRef = new int[] { 0 };
        final Runnable[] pollTaskRef = new Runnable[1];
        final String bridgeName = "bakalistCfBridge";
        final String listenerScript =
            "(function(){if(window.__bakalistCfHooked)return;window.__bakalistCfHooked=true;" +
            "addEventListener('message',function(e){try{var d=e&&e.data;" +
            "if(d&&d.source==='cloudflare-challenge'&&window." + bridgeName + "&&window." + bridgeName + ".postMessage){" +
            "window." + bridgeName + ".postMessage(String(d.event||''));" +
            "}}catch(_){}});})();";

        Runnable cleanup = () -> {
            if (pollTaskRef[0] != null) {
                mainHandler.removeCallbacks(pollTaskRef[0]);
            }
            Dialog dlg = dialogRef[0];
            if (dlg != null) {
                try {
                    if (dlg.isShowing()) dlg.dismiss();
                } catch (Throwable ignored) {
                }
                dialogRef[0] = null;
            }
            FrameLayout host = hiddenHostRef[0];
            if (host != null && host.getParent() instanceof ViewGroup) {
                try {
                    ((ViewGroup) host.getParent()).removeView(host);
                } catch (Throwable ignored) {
                }
                hiddenHostRef[0] = null;
            }
            WebView wv = webViewRef[0];
            if (wv != null) {
                try {
                    if (!interactive && !scrapeMode) {
                        wv.removeJavascriptInterface(bridgeName);
                    }
                    wv.stopLoading();
                    wv.removeAllViews();
                    wv.destroy();
                } catch (Throwable ignored) {
                }
                webViewRef[0] = null;
            }
        };

        try {
            WebView webView = new WebView(activity);
            webViewRef[0] = webView;

            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
            settings.setCacheMode(WebSettings.LOAD_DEFAULT);
            final String targetUa = resolveTargetUserAgent(activity, customUa, settings);
            if (!targetUa.isEmpty()) {
                try {
                    eu.kanade.tachiyomi.util.system.WebViewUtilKt.setUserAgent(webView, targetUa);
                } catch (Throwable ignored) {
                    settings.setUserAgentString(targetUa);
                }
            }
            final String resolvedUa = settings.getUserAgentString();

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);

            final String[] initialClearanceRef = new String[] { "" };
            final boolean[] challengeSeenRef = new boolean[] { false };
            if (interactive) {
                // Mirror Mihon CloudflareInterceptor: remove stale cf_clearance so Cloudflare issues a fresh challenge
                try {
                    cookieManager.setCookie(targetUrl, "cf_clearance=; Max-Age=0");
                    cookieManager.flush();
                } catch (Throwable ignored) {
                }
            } else {
                initialClearanceRef[0] = extractClearanceValue(cookieManager.getCookie(targetUrl));
            }

            if (interactive) {
                Dialog dialog = new Dialog(activity, android.R.style.Theme_DeviceDefault_NoActionBar_Fullscreen);
                dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
                dialog.setCancelable(true);

                LinearLayout root = new LinearLayout(activity);
                root.setOrientation(LinearLayout.VERTICAL);
                root.setBackgroundColor(Color.parseColor("#0B0F1A"));

                LinearLayout bar = new LinearLayout(activity);
                bar.setOrientation(LinearLayout.HORIZONTAL);
                bar.setGravity(Gravity.CENTER_VERTICAL);
                bar.setPadding(28, 22, 20, 22);
                bar.setBackgroundColor(Color.parseColor("#111827"));

                LinearLayout titleCol = new LinearLayout(activity);
                titleCol.setOrientation(LinearLayout.VERTICAL);
                LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                    0,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    1f
                );
                titleCol.setLayoutParams(titleParams);

                TextView titleTv = new TextView(activity);
                titleTv.setText("Verificación Cloudflare");
                titleTv.setTextColor(Color.WHITE);
                titleTv.setTextSize(15f);

                TextView subTv = new TextView(activity);
                String hostLabel = targetUrl;
                try {
                    String h = Uri.parse(targetUrl).getHost();
                    if (h != null && !h.isEmpty()) hostLabel = h;
                } catch (Throwable ignored) {
                }
                hostLabelRef[0] = hostLabel;
                subTvRef[0] = subTv;
                long totalSecInit = Math.max(1L, Math.round(timeoutMs / 1000.0));
                subTv.setText("Resolviendo Cloudflare en " + hostLabel + "... 0s/" + totalSecInit + "s");
                subTv.setTextColor(Color.parseColor("#8A93A6"));
                subTv.setTextSize(12f);

                titleCol.addView(titleTv);
                titleCol.addView(subTv);

                Button closeBtn = new Button(activity);
                closeBtn.setText("Cerrar");
                closeBtn.setTextColor(Color.WHITE);
                closeBtn.setBackgroundColor(Color.parseColor("#1F2937"));
                closeBtn.setOnClickListener(v -> {
                    if (finished.compareAndSet(false, true)) {
                        String curUrl = webView.getUrl() != null ? webView.getUrl() : targetUrl;
                        String ck = cookieManager.getCookie(curUrl);
                        boolean hasClr = ck != null && ck.contains("cf_clearance=");
                        cookieManager.flush();
                        cleanup.run();
                        JSObject res = new JSObject();
                        res.put("solved", hasClr);
                        res.put("hasClearance", hasClr);
                        res.put("cancelled", true);
                        res.put("url", curUrl);
                        res.put("html", "");
                        res.put("cookie", ck != null ? ck : "");
                        res.put("userAgent", resolvedUa != null ? resolvedUa : "");
                        res.put("error", "Verificación cancelada por el usuario.");
                        call.resolve(res);
                    }
                });

                bar.addView(titleCol);
                bar.addView(closeBtn);
                root.addView(bar, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ));
                root.addView(webView, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    0,
                    1f
                ));

                dialog.setContentView(root);
                dialog.setOnCancelListener(d -> {
                    if (finished.compareAndSet(false, true)) {
                        cleanup.run();
                        JSObject res = new JSObject();
                        res.put("solved", false);
                        res.put("hasClearance", false);
                        res.put("cancelled", true);
                        res.put("url", targetUrl);
                        res.put("html", "");
                        res.put("cookie", "");
                        res.put("userAgent", resolvedUa != null ? resolvedUa : "");
                        res.put("error", "Verificación cancelada.");
                        call.resolve(res);
                    }
                });
                dialogRef[0] = dialog;
                dialog.show();
            } else {
                // Full mobile viewport behind the opaque app view so Turnstile/JS challenges
                // see realistic innerWidth/innerHeight and active rendering without blocking touches.
                ViewGroup decor = (ViewGroup) activity.getWindow().getDecorView();
                FrameLayout hiddenHost = new FrameLayout(activity) {
                    @Override
                    public boolean onInterceptTouchEvent(android.view.MotionEvent ev) {
                        return false;
                    }

                    @Override
                    public boolean onTouchEvent(android.view.MotionEvent event) {
                        return false;
                    }
                };
                hiddenHost.setAlpha(0f);
                hiddenHost.setVisibility(android.view.View.VISIBLE);
                hiddenHost.setClickable(false);
                hiddenHost.setFocusable(false);
                hiddenHost.setFocusableInTouchMode(false);
                hiddenHost.setImportantForAccessibility(android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
                FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                );
                hiddenHost.addView(webView, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                ));
                decor.addView(hiddenHost, 0, lp);
                hiddenHostRef[0] = hiddenHost;
            }

            if (!interactive && !scrapeMode) {
                webView.addJavascriptInterface(new Object() {
                    @JavascriptInterface
                    public void postMessage(String event) {
                        if ("interactiveBegin".equals(event) || "fail".equals(event)) {
                            mainHandler.post(() -> {
                                if (finished.compareAndSet(false, true)) {
                                    String curUrl = targetUrl;
                                    try {
                                        if (webViewRef[0] != null && webViewRef[0].getUrl() != null) {
                                            curUrl = webViewRef[0].getUrl();
                                        }
                                    } catch (Throwable ignored) {
                                    }
                                    String ck = cookieManager.getCookie(curUrl);
                                    boolean hasClr = ck != null && ck.contains("cf_clearance=");
                                    cleanup.run();
                                    JSObject out = new JSObject();
                                    out.put("solved", false);
                                    out.put("hasClearance", hasClr);
                                    out.put("interactiveRequired", "interactiveBegin".equals(event));
                                    out.put("url", curUrl);
                                    out.put("html", "");
                                    out.put("cookie", ck != null ? ck : "");
                                    out.put("userAgent", resolvedUa != null ? resolvedUa : "");
                                    out.put(
                                        "error",
                                        "interactiveBegin".equals(event)
                                            ? "Cloudflare requiere verificación manual. Pulsa \\"Resolver Cloudflare\\"."
                                            : "Fallo al resolver el desafío de Cloudflare automáticamente."
                                    );
                                    call.resolve(out);
                                }
                            });
                        }
                    }
                }, bridgeName);
            }

            webView.setWebChromeClient(new WebChromeClient());
            webView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    Uri u = request != null ? request.getUrl() : null;
                    if (u == null) return true;
                    String scheme = u.getScheme() != null ? u.getScheme().toLowerCase(Locale.ROOT) : "";
                    return !("http".equals(scheme) || "https".equals(scheme));
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    super.onPageFinished(view, url);
                    pageFinishedRef[0] = true;
                    if (!interactive && !scrapeMode && view != null) {
                        try {
                            view.evaluateJavascript(listenerScript, null);
                        } catch (Throwable ignored) {
                        }
                    }
                }

                @Override
                public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                    super.onReceivedHttpError(view, request, errorResponse);
                    if (request != null && request.isForMainFrame() && errorResponse != null) {
                        int statusCode = errorResponse.getStatusCode();
                        boolean isCfMitigated = false;
                        try {
                            if (errorResponse.getResponseHeaders() != null) {
                                for (java.util.Map.Entry<String, String> entry : errorResponse.getResponseHeaders().entrySet()) {
                                    if (entry.getKey() != null && "cf-mitigated".equalsIgnoreCase(entry.getKey())
                                        && entry.getValue() != null && entry.getValue().toLowerCase(Locale.ROOT).contains("challenge")) {
                                        isCfMitigated = true;
                                        break;
                                    }
                                }
                            }
                        } catch (Throwable ignored) {
                        }
                        if (isCfMitigated) {
                            cfChallengeHeaderSeenRef[0] = true;
                        } else if (statusCode >= 400) {
                            mainHttpErrorCodeRef[0] = statusCode;
                        }
                    }
                }

                @Override
                public void onReceivedError(WebView view, android.webkit.WebResourceRequest request, android.webkit.WebResourceError error) {
                    super.onReceivedError(view, request, error);
                    if (request != null && request.isForMainFrame() && error != null && error.getDescription() != null) {
                        mainErrorRef[0] = error.getDescription().toString();
                    }
                }
            });

            webView.loadUrl(targetUrl);

            final String trimmedSelector = waitForSelector != null ? waitForSelector.trim() : "";
            final String selectorLiteral = !trimmedSelector.isEmpty()
                ? org.json.JSONObject.quote(trimmedSelector)
                : "null";
            final long startedAt = System.currentTimeMillis();
            Runnable pollTask = new Runnable() {
                @Override
                public void run() {
                    if (finished.get() || webViewRef[0] == null) return;
                    long elapsed = System.currentTimeMillis() - startedAt;
                    if (subTvRef[0] != null) {
                        long totalSec = Math.max(1L, Math.round(timeoutMs / 1000.0));
                        long elapsedSec = Math.min(totalSec, Math.max(0L, elapsed / 1000L));
                        subTvRef[0].setText("Resolviendo Cloudflare en " + hostLabelRef[0] + "... " + elapsedSec + "s/" + totalSec + "s");
                    }
                    if (elapsed >= timeoutMs) {
                        if (finished.compareAndSet(false, true)) {
                            String curUrl = webView.getUrl() != null ? webView.getUrl() : targetUrl;
                            String ck = cookieManager.getCookie(curUrl);
                            boolean hasClr = ck != null && ck.contains("cf_clearance=");
                            cookieManager.flush();
                            cleanup.run();
                            JSObject out = new JSObject();
                            out.put("solved", false);
                            out.put("hasClearance", hasClr);
                            out.put("url", curUrl);
                            out.put("html", "");
                            out.put("cookie", ck != null ? ck : "");
                            out.put("userAgent", resolvedUa != null ? resolvedUa : "");
                            out.put("error", mainErrorRef[0] != null ? mainErrorRef[0] : "Tiempo agotado esperando verificación Cloudflare.");
                            call.resolve(out);
                        }
                        return;
                    }

                    String jsProbe =
                        "(function(){try{" +
                        "var sel=" + selectorLiteral + ";" +
                        "var sr=!sel||Boolean(document.querySelector(sel));" +
                        "return JSON.stringify({" +
                        "t:document.title||''," +
                        "u:location.href||''," +
                        "sr:sr," +
                        "rs:document.readyState||''," +
                        "h:document.documentElement?document.documentElement.outerHTML:''" +
                        "});}catch(e){return '';}})()";

                    webView.evaluateJavascript(jsProbe, value -> {
                        if (finished.get()) return;
                        try {
                            if (value != null && !value.equals("null") && value.length() > 4) {
                                String unescaped = unquoteJsString(value);
                                org.json.JSONObject json = new org.json.JSONObject(unescaped);
                                String pageTitle = json.optString("t", "").toLowerCase(Locale.ROOT);
                                String currentUrl = json.optString("u", targetUrl);
                                String html = json.optString("h", "");
                                String readyState = json.optString("rs", "");
                                boolean selectorReady = json.optBoolean("sr", true);
                                String htmlHeadLower = html.substring(0, Math.min(html.length(), 12000)).toLowerCase(Locale.ROOT);
                                String htmlFullLower = html.toLowerCase(Locale.ROOT);

                                boolean hasTurnstileWidget =
                                    htmlHeadLower.contains("cf-turnstile") ||
                                    htmlHeadLower.contains("cf-chl-widget") ||
                                    htmlHeadLower.contains("challenges.cloudflare.com/turnstile");

                                boolean stillChallenge =
                                    pageTitle.contains("just a moment") ||
                                    pageTitle.contains("attention required") ||
                                    pageTitle.contains("un momento") ||
                                    pageTitle.contains("espera un momento") ||
                                    pageTitle.contains("checking your browser") ||
                                    pageTitle.contains("ddos-guard") ||
                                    htmlHeadLower.contains("cf-browser-verification") ||
                                    htmlHeadLower.contains("_cf_chl_opt") ||
                                    htmlHeadLower.contains("cf-chl-bypass") ||
                                    htmlHeadLower.contains("attention required! | cloudflare") ||
                                    htmlHeadLower.contains("enable javascript and cookies") ||
                                    htmlHeadLower.contains("verify you are human") ||
                                    htmlHeadLower.contains("verificando que eres humano") ||
                                    htmlHeadLower.contains("performing security verification") ||
                                    htmlHeadLower.contains("completing the verification") ||
                                    (htmlHeadLower.contains("challenge-platform") && (
                                        htmlHeadLower.contains("challenge-form") ||
                                        htmlHeadLower.contains("_cf_chl_ctx") ||
                                        htmlHeadLower.contains("/orchestrate/")
                                    )) ||
                                    (hasTurnstileWidget && (html.length() < 20000 || pageTitle.isEmpty()));

                                if (cfChallengeHeaderSeenRef[0] || stillChallenge || hasTurnstileWidget) {
                                    challengeSeenRef[0] = true;
                                }

                                String cookie = cookieManager.getCookie(currentUrl);
                                if (cookie == null || cookie.isEmpty()) {
                                    cookie = cookieManager.getCookie(targetUrl);
                                }
                                String curClearance = extractClearanceValue(cookie);
                                boolean hasClearance = !curClearance.isEmpty();
                                boolean hasFreshClearance = hasClearance && (interactive || !curClearance.equals(initialClearanceRef[0]));
                                boolean docDone = pageFinishedRef[0] || "complete".equals(readyState);
                                boolean hasRealContent =
                                    (!trimmedSelector.isEmpty() && selectorReady && html.length() > 300) ||
                                    (html.length() > 800 && (htmlFullLower.contains("<a ") || htmlFullLower.contains("<img ") || htmlFullLower.contains("{")));

                                boolean canComplete;
                                if (!trimmedSelector.isEmpty()) {
                                    canComplete = !stillChallenge && selectorReady && html.length() > 300;
                                } else if (scrapeMode) {
                                    canComplete = !stillChallenge && (hasClearance || (docDone && html.length() > 500));
                                } else if (challengeSeenRef[0] || interactive) {
                                    // If a challenge was observed (or user opened manual solver), require real cf_clearance
                                    // unless interactive mode confirmed a non-challenged real page after settling
                                    canComplete = !stillChallenge && (
                                        hasFreshClearance ||
                                        (interactive && !challengeSeenRef[0] && docDone && hasRealContent && elapsed >= 2500L)
                                    );
                                } else {
                                    canComplete = !stillChallenge && (hasFreshClearance || (docDone && hasRealContent));
                                }

                                if (canComplete) {
                                    long now = System.currentTimeMillis();
                                    if (cfClearedAtRef[0] == 0L) {
                                        cfClearedAtRef[0] = now;
                                        if (hasClearance) {
                                            cookieManager.flush();
                                        }
                                    }
                                    long postClearElapsed = now - cfClearedAtRef[0];
                                    long maxSpaWait = waitForTimeoutMs > 0 ? waitForTimeoutMs : 4500L;
                                    boolean waitDone;
                                    if (!trimmedSelector.isEmpty()) {
                                        waitDone = (selectorReady && postClearElapsed >= 250L) || postClearElapsed >= maxSpaWait;
                                    } else if (waitForTimeoutMs > 0) {
                                        waitDone = postClearElapsed >= waitForTimeoutMs;
                                    } else if (hasClearance && !docDone) {
                                        waitDone = postClearElapsed >= 1200L;
                                    } else {
                                        waitDone = true;
                                    }

                                    if (waitDone && finished.compareAndSet(false, true)) {
                                        cookieManager.flush();
                                        cleanup.run();
                                        JSObject out = new JSObject();
                                        out.put("solved", true);
                                        out.put("hasClearance", hasClearance);
                                        out.put("url", currentUrl);
                                        out.put("html", html);
                                        out.put("cookie", cookie != null ? cookie : "");
                                        out.put("userAgent", resolvedUa != null ? resolvedUa : "");
                                        call.resolve(out);
                                        return;
                                    }
                                }
                                if (!interactive && !scrapeMode && stillChallenge) {
                                    try {
                                        webView.evaluateJavascript(listenerScript, null);
                                    } catch (Throwable ignored) {
                                    }
                                }

                                if (!interactive && !scrapeMode && !cfChallengeHeaderSeenRef[0] && !stillChallenge
                                    && mainHttpErrorCodeRef[0] >= 400 && !hasClearance && elapsed >= 3500L) {
                                    if (finished.compareAndSet(false, true)) {
                                        cleanup.run();
                                        JSObject out = new JSObject();
                                        out.put("solved", false);
                                        out.put("hasClearance", false);
                                        out.put("url", currentUrl);
                                        out.put("html", "");
                                        out.put("cookie", cookie != null ? cookie : "");
                                        out.put("userAgent", resolvedUa != null ? resolvedUa : "");
                                        out.put("error", "HTTP " + mainHttpErrorCodeRef[0] + " sin desafío Cloudflare resoluble.");
                                        call.resolve(out);
                                        return;
                                    }
                                }
                            } else if (mainErrorRef[0] != null && elapsed >= 5000L) {
                                if (finished.compareAndSet(false, true)) {
                                    cleanup.run();
                                    JSObject out = new JSObject();
                                    out.put("solved", false);
                                    out.put("hasClearance", false);
                                    out.put("url", targetUrl);
                                    out.put("html", "");
                                    out.put("cookie", "");
                                    out.put("userAgent", resolvedUa != null ? resolvedUa : "");
                                    out.put("error", mainErrorRef[0]);
                                    call.resolve(out);
                                    return;
                                }
                            }
                        } catch (Throwable ignored) {
                        }
                        if (!finished.get()) {
                            mainHandler.postDelayed(this, POLL_INTERVAL_MS);
                        }
                    });
                }
            };
            pollTaskRef[0] = pollTask;

            mainHandler.postDelayed(pollTask, scrapeMode ? 700L : 1200L);
        } catch (Throwable err) {
            if (finished.compareAndSet(false, true)) {
                cleanup.run();
                call.reject("Error al iniciar WebView Cloudflare: " + err.getMessage());
            }
        }
    }

    private static String resolveTargetUserAgent(Activity activity, String customUa, WebSettings settings) {
        if (customUa != null && !customUa.trim().isEmpty()) {
            return customUa.replaceAll("[\\\\r\\\\n\\\\0]+", " ").trim();
        }
        try {
            String bridgeUa = TachiyomiRuntimeBridge.getDefaultUserAgent(activity);
            if (bridgeUa != null && !bridgeUa.trim().isEmpty()) {
                return bridgeUa.replaceAll("[\\\\r\\\\n\\\\0]+", " ").trim();
            }
        } catch (Throwable ignored) {
        }
        String fallbackUa = settings.getUserAgentString();
        if (fallbackUa != null && !fallbackUa.trim().isEmpty()) {
            return fallbackUa
                .replaceAll("; Android .*?\\\\)", "; Android 10; K)")
                .replaceAll("Version/.* Chrome/", "Chrome/")
                .trim();
        }
        return "";
    }

    private static boolean isValidHttpUrl(String raw) {
        if (raw == null || raw.trim().isEmpty()) return false;
        try {
            Uri uri = Uri.parse(raw.trim());
            String scheme = uri.getScheme();
            return scheme != null && ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) && uri.getHost() != null;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private static String extractClearanceValue(String cookieHeader) {
        if (cookieHeader == null || cookieHeader.isEmpty()) return "";
        String[] parts = cookieHeader.split(";");
        for (String part : parts) {
            String trimmed = part.trim();
            if (trimmed.startsWith("cf_clearance=")) {
                return trimmed.substring("cf_clearance=".length()).trim();
            }
        }
        return "";
    }

    private static String unquoteJsString(String raw) {
        String s = raw.trim();
        if (s.startsWith("\\"") && s.endsWith("\\"") && s.length() >= 2) {
            try {
                return new org.json.JSONTokener(s).nextValue().toString();
            } catch (Throwable ignored) {
                return s.substring(1, s.length() - 1);
            }
        }
        return s;
    }
}
`;

fs.writeFileSync(path.join(javaPackageDir, 'CloudflareSolverPlugin.java'), cloudflareSolverJava, 'utf8');
console.log(`Generated CloudflareSolverPlugin.java in ${javaPackageDir}`);

const autoUpdaterJava = `package ${expectedAppId};

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.security.MessageDigest;
import java.util.Locale;

@CapacitorPlugin(name = "AutoUpdater")
public class AutoUpdaterPlugin extends Plugin {

    @PluginMethod
    public void checkInstallPermission(PluginCall call) {
        try {
            boolean granted = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                granted = getContext().getPackageManager().canRequestPackageInstalls();
            }
            JSObject out = new JSObject();
            out.put("granted", granted);
            out.put("sdkInt", Build.VERSION.SDK_INT);
            call.resolve(out);
        } catch (Throwable err) {
            call.reject("No se pudo comprobar permiso de instalación: " + err.getMessage());
        }
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        try {
            Context ctx = getContext();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            } else {
                Intent intent = new Intent(Settings.ACTION_SECURITY_SETTINGS);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            }
            JSObject out = new JSObject();
            out.put("opened", true);
            call.resolve(out);
        } catch (Throwable err) {
            call.reject("No se pudo abrir Ajustes de instalación: " + err.getMessage());
        }
    }

    @PluginMethod
    public void getInstalledSigningInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageManager pm = ctx.getPackageManager();
            PackageInfo pkgInfo = getInstalledPkgInfo(pm, ctx.getPackageName());
            JSObject out = new JSObject();
            out.put("packageName", ctx.getPackageName());
            out.put("versionName", pkgInfo != null && pkgInfo.versionName != null ? pkgInfo.versionName : "");
            out.put("versionCode", getLongVerCode(pkgInfo));
            String sha = extractSigningSha256(pkgInfo);
            out.put("certSha256", sha != null ? sha : "");
            call.resolve(out);
        } catch (Throwable err) {
            call.reject("No se pudo leer información de firma instalada: " + err.getMessage());
        }
    }

    @PluginMethod
    public void inspectApk(PluginCall call) {
        String rawPath = call.getString("path", "");
        File apkFile = resolveLocalFile(rawPath);
        if (apkFile == null || !apkFile.exists() || !apkFile.isFile()) {
            call.reject("Archivo APK no encontrado en caché.");
            return;
        }
        try {
            Context ctx = getContext();
            PackageManager pm = ctx.getPackageManager();
            String installedPkg = ctx.getPackageName();
            PackageInfo installedInfo = getInstalledPkgInfo(pm, installedPkg);
            PackageInfo archiveInfo = getArchivePkgInfo(pm, apkFile.getAbsolutePath());

            if (archiveInfo == null) {
                call.reject("No se pudo leer el manifiesto del APK descargado.");
                return;
            }

            long installedCode = getLongVerCode(installedInfo);
            long archiveCode = getLongVerCode(archiveInfo);
            String archivePkg = archiveInfo.packageName != null ? archiveInfo.packageName : "";
            String installedSha = extractSigningSha256(installedInfo);
            String archiveSha = extractSigningSha256(archiveInfo);

            boolean packageMatches = installedPkg.equals(archivePkg);
            boolean isDowngrade = installedCode > 0 && archiveCode > 0 && archiveCode < installedCode;
            boolean signatureKnown = installedSha != null && !installedSha.isEmpty() && archiveSha != null && !archiveSha.isEmpty();
            boolean signatureMatches = !signatureKnown || installedSha.equalsIgnoreCase(archiveSha);

            JSObject out = new JSObject();
            out.put("installedPackageName", installedPkg);
            out.put("archivePackageName", archivePkg);
            out.put("packageMatches", packageMatches);
            out.put("installedVersionCode", installedCode);
            out.put("archiveVersionCode", archiveCode);
            out.put("archiveVersionName", archiveInfo.versionName != null ? archiveInfo.versionName : "");
            out.put("isDowngrade", isDowngrade);
            out.put("signatureKnown", signatureKnown);
            out.put("signatureMatches", signatureMatches);
            out.put("installedCertSha256", installedSha != null ? installedSha : "");
            out.put("archiveCertSha256", archiveSha != null ? archiveSha : "");
            call.resolve(out);
        } catch (Throwable err) {
            call.reject("Error al inspeccionar APK: " + err.getMessage());
        }
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        String rawPath = call.getString("path", "");
        File apkFile = resolveLocalFile(rawPath);
        if (apkFile == null || !apkFile.exists() || !apkFile.isFile()) {
            call.reject("Archivo APK no encontrado para instalar.");
            return;
        }
        try {
            Context ctx = getContext();
            PackageManager pm = ctx.getPackageManager();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !pm.canRequestPackageInstalls()) {
                JSObject out = new JSObject();
                out.put("started", false);
                out.put("needsPermission", true);
                call.resolve(out);
                return;
            }

            Uri apkUri = FileProvider.getUriForFile(
                ctx,
                ctx.getPackageName() + ".fileprovider",
                apkFile
            );

            Intent viewIntent = new Intent(Intent.ACTION_VIEW);
            viewIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            viewIntent.addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION |
                Intent.FLAG_ACTIVITY_NEW_TASK |
                Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            viewIntent.putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true);
            viewIntent.putExtra(Intent.EXTRA_RETURN_RESULT, false);

            try {
                ctx.startActivity(viewIntent);
            } catch (Throwable primaryErr) {
                Intent fallbackIntent = new Intent(Intent.ACTION_INSTALL_PACKAGE);
                fallbackIntent.setData(apkUri);
                fallbackIntent.addFlags(
                    Intent.FLAG_GRANT_READ_URI_PERMISSION |
                    Intent.FLAG_ACTIVITY_NEW_TASK |
                    Intent.FLAG_ACTIVITY_CLEAR_TOP
                );
                fallbackIntent.putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true);
                ctx.startActivity(fallbackIntent);
            }

            JSObject out = new JSObject();
            out.put("started", true);
            out.put("needsPermission", false);
            call.resolve(out);
        } catch (Throwable err) {
            call.reject("Error al abrir instalador Android: " + err.getMessage());
        }
    }

    private static File resolveLocalFile(String rawPath) {
        if (rawPath == null || rawPath.trim().isEmpty()) return null;
        String trimmed = rawPath.trim();
        if (trimmed.startsWith("file://")) {
            try {
                Uri parsed = Uri.parse(trimmed);
                if (parsed.getPath() != null) {
                    return new File(parsed.getPath());
                }
            } catch (Throwable ignored) {
            }
        }
        return new File(trimmed);
    }

    @SuppressWarnings("deprecation")
    private static PackageInfo getInstalledPkgInfo(PackageManager pm, String pkgName) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                return pm.getPackageInfo(
                    pkgName,
                    PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES)
                );
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return pm.getPackageInfo(pkgName, PackageManager.GET_SIGNING_CERTIFICATES);
            }
            return pm.getPackageInfo(pkgName, PackageManager.GET_SIGNATURES);
        } catch (Throwable ignored) {
            return null;
        }
    }

    @SuppressWarnings("deprecation")
    private static PackageInfo getArchivePkgInfo(PackageManager pm, String apkPath) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                PackageInfo info = pm.getPackageArchiveInfo(
                    apkPath,
                    PackageManager.PackageInfoFlags.of(
                        PackageManager.GET_SIGNING_CERTIFICATES | PackageManager.GET_SIGNATURES
                    )
                );
                if (info != null) return info;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                PackageInfo info = pm.getPackageArchiveInfo(
                    apkPath,
                    PackageManager.GET_SIGNING_CERTIFICATES | PackageManager.GET_SIGNATURES
                );
                if (info != null) return info;
            }
            return pm.getPackageArchiveInfo(apkPath, PackageManager.GET_SIGNATURES);
        } catch (Throwable ignored) {
            return null;
        }
    }

    @SuppressWarnings("deprecation")
    private static long getLongVerCode(PackageInfo info) {
        if (info == null) return 0L;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return info.getLongVersionCode();
        }
        return info.versionCode;
    }

    @SuppressWarnings("deprecation")
    private static String extractSigningSha256(PackageInfo info) {
        if (info == null) return null;
        try {
            Signature[] sigs = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && info.signingInfo != null) {
                sigs = info.signingInfo.hasMultipleSigners()
                    ? info.signingInfo.getApkContentsSigners()
                    : info.signingInfo.getSigningCertificateHistory();
            }
            if ((sigs == null || sigs.length == 0) && info.signatures != null) {
                sigs = info.signatures;
            }
            if (sigs == null || sigs.length == 0 || sigs[0] == null) {
                return null;
            }
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(sigs[0].toByteArray());
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < digest.length; i++) {
                if (i > 0) sb.append(':');
                sb.append(String.format(Locale.ROOT, "%02X", digest[i]));
            }
            return sb.toString();
        } catch (Throwable ignored) {
            return null;
        }
    }
}
`;

fs.writeFileSync(path.join(javaPackageDir, 'AutoUpdaterPlugin.java'), autoUpdaterJava, 'utf8');
console.log(`Generated AutoUpdaterPlugin.java in ${javaPackageDir}`);

// 2c. Copy native extension host plugin classes into android/app/src/main/java (real runtime comes from :keiyoushi-core & :mihon-source-api)
const nativeSrcRoot = path.join(root, 'scripts', 'android-native');
const androidJavaRoot = path.join(androidDir, 'app', 'src', 'main', 'java');

function copyDirRecursiveWithSubstitution(srcDir, destDir, replacements) {
  if (!fs.existsSync(srcDir)) return 0;
  let copiedCount = 0;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copiedCount += copyDirRecursiveWithSubstitution(srcPath, destPath, replacements);
    } else if (entry.isFile() && /\.(kt|java)$/i.test(entry.name)) {
      let content = fs.readFileSync(srcPath, 'utf8');
      for (const [token, val] of Object.entries(replacements)) {
        content = content.split(token).join(val);
      }
      fs.writeFileSync(destPath, content, 'utf8');
      copiedCount += 1;
    }
  }
  return copiedCount;
}

// Clean up any legacy stub folders if re-running against an existing android/ checkout
fs.rmSync(path.join(androidJavaRoot, 'eu', 'kanade', 'tachiyomi'), { recursive: true, force: true });
fs.rmSync(path.join(javaPackageDir, 'network'), { recursive: true, force: true });

const pluginSrcDir = path.join(nativeSrcRoot, 'plugin');
const pluginCopied = copyDirRecursiveWithSubstitution(pluginSrcDir, javaPackageDir, {
  __APP_ID__: expectedAppId,
});
console.log(
  `Copied ${pluginCopied} extension host plugin files into ${javaPackageDir} (using real :keiyoushi-core & :mihon-source-api).`,
);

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
        registerPlugin(CloudflareSolverPlugin.class);
        registerPlugin(AutoUpdaterPlugin.class);
        registerPlugin(TachiyomiExtensionHostPlugin.class);
        registerPlugin(BakalistBridgePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
`;
  fs.writeFileSync(mainActivityJavaPath, mainActivityJava, 'utf8');
  console.log('Registered ExtensionDetectorPlugin, CloudflareSolverPlugin, AutoUpdaterPlugin, TachiyomiExtensionHostPlugin, and BakalistBridgePlugin in MainActivity.java.');
} else if (fs.existsSync(mainActivityKtPath)) {
  const mainActivityKt = `package ${expectedAppId}

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(ExtensionDetectorPlugin::class.java)
        registerPlugin(CloudflareSolverPlugin::class.java)
        registerPlugin(AutoUpdaterPlugin::class.java)
        registerPlugin(TachiyomiExtensionHostPlugin::class.java)
        registerPlugin(BakalistBridgePlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
`;
  fs.writeFileSync(mainActivityKtPath, mainActivityKt, 'utf8');
  console.log('Registered ExtensionDetectorPlugin, CloudflareSolverPlugin, AutoUpdaterPlugin, TachiyomiExtensionHostPlugin, and BakalistBridgePlugin in MainActivity.kt.');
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
    if (!gradle.includes('kotlinOptions') && !gradle.includes('jvmToolchain') && !gradle.includes('compilerOptions')) {
      gradle = `${gradle.trimEnd()}\n\nkotlin {\n    compilerOptions {\n        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_21)\n    }\n}\n`;
    }
    if (!gradle.includes('signingConfigs')) {
      const signingBlock = `    signingConfigs {
        release {
            def ksPath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (ksPath) {
                storeFile file(ksPath)
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                def ksKeyPwd = System.getenv("ANDROID_KEY_PASSWORD")?.trim()
                keyPassword(ksKeyPwd ?: System.getenv("ANDROID_KEYSTORE_PASSWORD"))
                enableV1Signing true
                enableV2Signing true
                enableV3Signing true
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
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")?.takeIf { it.isNotBlank() }
                    ?: System.getenv("ANDROID_KEYSTORE_PASSWORD")
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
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

  // Enforce compileSdk 36 (via rootProject.ext.compileSdkVersion) if hardcoded to an older numeric value
  if (/compileSdk(?:Version)?\s*=?\s*\d+/.test(gradle)) {
    const compileSdkLine = isKts
      ? 'compileSdk = 36'
      : 'compileSdk rootProject.ext.compileSdkVersion';
    gradle = gradle.replace(/compileSdk(?:Version)?\s*=?\s*\d+/g, compileSdkLine);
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

  // Enable multiDex for Tachiyomi runtime + extension host libraries
  if (!gradle.includes('multiDexEnabled')) {
    const mdxLine = isKts ? 'multiDexEnabled = true' : 'multiDexEnabled true';
    gradle = gradle.replace(/(defaultConfig\s*\{)/, `$1\n        ${mdxLine}`);
  }

  // Exclude duplicate OSGi/license META-INF entries (e.g. okhttp variants + jspecify) without stripping META-INF/services
  if (!gradle.includes('packaging {') && !gradle.includes('packagingOptions {')) {
    const packagingBlock = `    packaging {
        resources {
            excludes.add("/META-INF/versions/*/OSGI-INF/MANIFEST.MF")
            excludes.add("/META-INF/versions/**")
            excludes.add("/META-INF/{AL2.0,LGPL2.1}")
            excludes.add("/META-INF/LICENSE*")
            excludes.add("/META-INF/NOTICE*")
            excludes.add("/META-INF/DEPENDENCIES")
            excludes.add("/META-INF/INDEX.LIST")
        }
    }`;
    gradle = gradle.replace(/(buildTypes\s*\{)/, `${packagingBlock}\n    $1`);
  }

  // Ensure real Mihon/Keiyoushi project modules + UI reader deps are present without duplicate jars
  const legacyArtifactPatterns = [
    /^[ \t]*implementation[ \t(]+['"]uy\.kohesive\.injekt:injekt-core:[^'"]+['"][ \t)]*\r?\n?/gm,
    /^[ \t]*implementation[ \t(]+['"]app\.cash\.quickjs:quickjs-android:[^'"]+['"][ \t)]*\r?\n?/gm,
    /^[ \t]*implementation[ \t(]+['"]com\.squareup\.okhttp3:okhttp:4\.[^'"]+['"][ \t)]*\r?\n?/gm,
    /^[ \t]*implementation[ \t(]+['"]com\.squareup\.okhttp3:okhttp-brotli:4\.[^'"]+['"][ \t)]*\r?\n?/gm,
    /^[ \t]*implementation[ \t(]+['"]org\.jetbrains\.kotlinx:kotlinx-serialization-[^'"]+:1\.7\.[^'"]+['"][ \t)]*\r?\n?/gm,
    /^[ \t]*implementation[ \t(]+['"]org\.jetbrains\.kotlinx:kotlinx-coroutines-android:1\.9\.[^'"]+['"][ \t)]*\r?\n?/gm,
  ];
  for (const pat of legacyArtifactPatterns) {
    gradle = gradle.replace(pat, '');
  }

  const projectModuleDeps = [':mihon-core-common', ':mihon-source-api', ':keiyoushi-core'];
  const missingProjects = projectModuleDeps.filter(
    (mod) => !gradle.includes(`project('${mod}')`) && !gradle.includes(`project("${mod}")`),
  );

  const runtimeDeps = [
    'androidx.webkit:webkit:1.18.0',
    'androidx.recyclerview:recyclerview:1.4.0',
    'io.coil-kt:coil:2.7.0',
  ];
  const missingDeps = runtimeDeps.filter((dep) => {
    const [group, artifact] = dep.split(':');
    return !gradle.includes(`${group}:${artifact}`);
  });

  if ((missingProjects.length > 0 || missingDeps.length > 0) && /\ndependencies\s*\{/.test(gradle)) {
    const projectLines = missingProjects.map((mod) =>
      isKts ? `    implementation(project("${mod}"))` : `    implementation project('${mod}')`,
    );
    const depLines = missingDeps.map((dep) =>
      isKts ? `    implementation("${dep}")` : `    implementation '${dep}'`,
    );
    const combined = [...projectLines, ...depLines].join('\n');
    gradle = gradle.replace(/(\ndependencies\s*\{)/, `$1\n${combined}`);
  }

  fs.writeFileSync(appGradlePath, gradle, 'utf8');
  console.log(
    `Updated ${gradleName} -> applicationId=${expectedAppId}, versionName=${versionName}, versionCode=${versionCode}`,
  );
}

// 6. Preserve Keiyoushi/Mihon/Tachiyomi host runtime classes from R8/ProGuard shrinking
const proguardPath = path.join(androidDir, 'app', 'proguard-rules.pro');
const proguardMarker = '# BakaList Keiyoushi & Mihon Host Runtime';
if (fs.existsSync(proguardPath)) {
  let pg = fs.readFileSync(proguardPath, 'utf8');
  if (!pg.includes(proguardMarker)) {
    pg += `\n${proguardMarker}
-keep class eu.kanade.tachiyomi.** { *; }
-keep interface eu.kanade.tachiyomi.** { *; }
-keep class keiyoushi.** { *; }
-keep interface keiyoushi.** { *; }
-keep class tachiyomi.** { *; }
-keep class mihon.** { *; }
-keep class uy.kohesive.injekt.** { *; }
-keep class com.squareup.zstd.** { *; }
-keep class rx.** { *; }
-keep class okhttp3.** { *; }
-keep class okio.** { *; }
-keep class org.jsoup.** { *; }
-keep class kotlinx.serialization.** { *; }
-keep class app.cash.quickjs.** { *; }
`;
    fs.writeFileSync(proguardPath, pg, 'utf8');
    console.log('Added Keiyoushi/Mihon host runtime keep rules to proguard-rules.pro.');
  }
  const bridgeMarker = '# BakaList Native Bridge Keep Rules';
  if (!pg.includes(bridgeMarker)) {
    pg += `\n${bridgeMarker}
-keep class ${expectedAppId}.BakalistApplication { *; }
-keep class ${expectedAppId}.BakalistBridgePlugin { *; }
-keep class ${expectedAppId}.TachiyomiRuntimeBridge { *; }
-keep class ${expectedAppId}.TachiyomiExtensionHostPlugin { *; }
-keep class ${expectedAppId}.extension.** { *; }
-keep interface ${expectedAppId}.extension.** { *; }
-keep class ${expectedAppId}.reader.** { *; }
`;
    fs.writeFileSync(proguardPath, pg, 'utf8');
    console.log('Added BakalistBridge keep rules to proguard-rules.pro.');
  }
  const cfBridgeMarker = '# BakaList CloudflareSolver JavascriptInterface';
  if (!pg.includes(cfBridgeMarker)) {
    pg += `\n${cfBridgeMarker}
-keep class ${expectedAppId}.CloudflareSolverPlugin { *; }
-keepclassmembers class ${expectedAppId}.CloudflareSolverPlugin** {
    @android.webkit.JavascriptInterface <methods>;
}
`;
    fs.writeFileSync(proguardPath, pg, 'utf8');
    console.log('Added CloudflareSolverPlugin keep rules to proguard-rules.pro.');
  }
}


