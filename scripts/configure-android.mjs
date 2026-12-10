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

// 2. Update AndroidManifest.xml (permissions + cleartext + FileProvider check)
const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  const requiredPermissions = [
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.REQUEST_INSTALL_PACKAGES',
    'android.permission.POST_NOTIFICATIONS',
  ];

  for (const perm of requiredPermissions) {
    if (!manifest.includes(perm)) {
      manifest = manifest.replace(
        '</manifest>',
        `    <uses-permission android:name="${perm}" />\n</manifest>`,
      );
    }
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
  console.log('Updated AndroidManifest.xml with permissions and FileProvider.');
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

