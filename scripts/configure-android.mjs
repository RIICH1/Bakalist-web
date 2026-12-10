import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const androidDir = path.join(root, 'android');

if (!fs.existsSync(androidDir)) {
  console.error('android/ directory does not exist yet. Run `npx cap add android` first.');
  process.exit(1);
}

const rawTag = (process.argv[2] || process.env.VITE_APP_VERSION || '1.0.0').trim();
const versionMatch = rawTag.match(/(\d+(?:\.\d+)*)/);
const versionName = (versionMatch ? versionMatch[1] : rawTag.replace(/^v/i, '') || '1.0.0').trim();

const versionCodeArg = Number.parseInt(process.argv[3] || process.env.VITE_APP_BUILD || '', 10);
let versionCode = Number.isFinite(versionCodeArg) && versionCodeArg > 0 ? versionCodeArg : 0;
if (!versionCode) {
  const parts = versionName.split('.').map((n) => Number.parseInt(n, 10) || 0);
  versionCode = (parts[0] || 1) * 10000 + (parts[1] || 0) * 100 + (parts[2] || 0);
  if (versionCode <= 0) versionCode = 1;
}

// 1. Update AndroidManifest.xml (permissions + cleartext + FileProvider check)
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

// 2. Ensure res/xml/file_paths.xml covers cache, files, external_cache, external_files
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

// 3. Ensure strings.xml uses BakaList-web
const stringsPath = path.join(androidDir, 'app', 'src', 'main', 'res', 'values', 'strings.xml');
if (fs.existsSync(stringsPath)) {
  let stringsXml = fs.readFileSync(stringsPath, 'utf8');
  stringsXml = stringsXml
    .replace(/<string name="app_name">.*?<\/string>/, '<string name="app_name">BakaList-web</string>')
    .replace(
      /<string name="title_activity_main">.*?<\/string>/,
      '<string name="title_activity_main">BakaList-web</string>',
    );
  fs.writeFileSync(stringsPath, stringsXml, 'utf8');
  console.log('Updated strings.xml app_name to BakaList-web.');
}

// 4. Sync versionCode & versionName in android/app/build.gradle(.kts) so App.getInfo() matches GitHub Releases
for (const gradleName of ['build.gradle', 'build.gradle.kts']) {
  const appGradlePath = path.join(androidDir, 'app', gradleName);
  if (fs.existsSync(appGradlePath)) {
    let gradle = fs.readFileSync(appGradlePath, 'utf8');
    gradle = gradle
      .replace(/versionCode\s*=?\s*\d+/, gradleName.endsWith('.kts') ? `versionCode = ${versionCode}` : `versionCode ${versionCode}`)
      .replace(/versionName\s*=?\s*"[^"]*"/, gradleName.endsWith('.kts') ? `versionName = "${versionName}"` : `versionName "${versionName}"`);
    fs.writeFileSync(appGradlePath, gradle, 'utf8');
    console.log(`Updated ${gradleName} -> versionName=${versionName}, versionCode=${versionCode}`);
  }
}
