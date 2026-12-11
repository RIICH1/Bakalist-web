import {
  cleanExtensionAppLabel,
  getNativeInstalledExtensions,
  type NativeDetectedExtension,
} from '../extensionDetector';
import {
  fetchAllKeiyoushiCatalogItems,
  normalizeKeiyoushiRepoUrl,
} from '../keiyoushiClient';
import { requestJson } from '../nativeHttp';
import type { CatalogSourceItem, ExtensionUpdate } from '../types';

export type { ExtensionUpdate };

const INSTALLED_SOURCES_KEY = 'bakalist_installed_sources';
const KEIYOUSHI_RELEASES_API =
  'https://api.github.com/repos/keiyoushi/extensions/releases?per_page=100';
const RELEASES_MEM_TTL_MS = 15 * 60 * 1000;

const KNOWN_EXTENSION_PREFIXES = [
  'eu.kanade.tachiyomi.extension.',
  'eu.kanade.tachiyomi.mihonextension.',
  'app.kodai.mihon.extension.',
  'tachiyomi.extension.',
  'org.keiyoushi.extension.',
];

interface GithubReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

interface GithubReleaseItem {
  tag_name?: string;
  draft?: boolean;
  assets?: GithubReleaseAsset[];
}

let cachedReleasesList: { fetchedAt: number; items: GithubReleaseItem[] } | null = null;

function extractNumericParts(raw: string): { core: number[]; revision: number } {
  const clean = raw.trim().replace(/^v/i, '');
  if (!clean) return { core: [0], revision: 0 };
  const coreMatch = clean.match(/\d+(?:\.\d+)*/);
  const core = coreMatch
    ? coreMatch[0]
        .split('.')
        .map((seg) => Number.parseInt(seg, 10))
        .map((n) => (Number.isFinite(n) ? n : 0))
    : [0];

  // Optional revision suffix such as -1 or -r2
  const revMatch = clean.match(/[-_](?:r)?(\d+)$/i);
  const revision = revMatch ? Number.parseInt(revMatch[1], 10) || 0 : 0;
  return { core, revision };
}

/**
 * Compares two extension version strings (e.g. "1.4.2" vs "1.4.10" or "v1.6.7" vs "1.6.9").
 * Returns -1 if v1 < v2, 0 if equal, 1 if v1 > v2.
 */
export function compareVersions(v1: string, v2: string): number {
  const a = extractNumericParts(v1);
  const b = extractNumericParts(v2);
  const len = Math.max(a.core.length, b.core.length);
  for (let i = 0; i < len; i++) {
    const va = a.core[i] ?? 0;
    const vb = b.core[i] ?? 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  if (a.revision < b.revision) return -1;
  if (a.revision > b.revision) return 1;
  return 0;
}

export function isTrustedExtensionApkUrl(rawUrl?: string | null, extraAllowedOrigin?: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;

    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }

    const pathLower = parsed.pathname.toLowerCase();
    if (!pathLower.endsWith('.apk')) {
      return false;
    }

    const trustedExact = new Set([
      'github.com',
      'raw.githubusercontent.com',
      'objects.githubusercontent.com',
      'release-assets.githubusercontent.com',
      'github-releases.githubusercontent.com',
    ]);

    if (host === 'github.com') {
      return (
        pathLower.startsWith('/keiyoushi/') ||
        (extraAllowedOrigin ? parsed.origin === extraAllowedOrigin : false)
      );
    }

    if (host === 'raw.githubusercontent.com') {
      return (
        pathLower.startsWith('/keiyoushi/') ||
        (extraAllowedOrigin ? parsed.origin === extraAllowedOrigin : false)
      );
    }

    if (trustedExact.has(host)) {
      return true;
    }

    if (extraAllowedOrigin && parsed.origin === extraAllowedOrigin) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

function hasExtensionPackagePrefix(pkg: string): boolean {
  const lower = pkg.trim().toLowerCase();
  return KNOWN_EXTENSION_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function readStoredInstalledSources(): CatalogSourceItem[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(INSTALLED_SOURCES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as CatalogSourceItem[]) : [];
  } catch {
    return [];
  }
}

interface InstalledExtCandidate {
  packageName: string;
  sourceName: string;
  installedVersion: string;
  installedVersionCode?: number;
  lang: string;
  iconUrl?: string | null;
  fromNativeDevice: boolean;
}

function collectInstalledCandidates(
  nativeList: NativeDetectedExtension[],
  storedSources: CatalogSourceItem[],
): InstalledExtCandidate[] {
  const byPkg = new Map<string, InstalledExtCandidate>();

  for (const ext of nativeList) {
    const pkg = ext.packageName.trim();
    if (!pkg) continue;
    const key = pkg.toLowerCase();
    byPkg.set(key, {
      packageName: pkg,
      sourceName: cleanExtensionAppLabel(ext.appName, ext.sourceName),
      installedVersion: (ext.versionName || '').replace(/^v/i, '').trim(),
      installedVersionCode:
        typeof ext.versionCode === 'number' && ext.versionCode > 0 ? ext.versionCode : undefined,
      lang: (ext.sourceLang || 'all').toLowerCase(),
      iconUrl: ext.icon,
      fromNativeDevice: true,
    });
  }

  for (const src of storedSources) {
    const pkg = (src.pkg || '').trim();
    if (!pkg || !hasExtensionPackagePrefix(pkg)) continue;
    const ver = (src.version || '').trim();
    if (!ver || /^web\s/i.test(ver)) continue;
    const key = pkg.toLowerCase();
    const existing = byPkg.get(key);
    if (existing) {
      // Preserve real native APK versionName/versionCode; only fill missing icon/name
      if (!existing.iconUrl && src.iconUrl) {
        existing.iconUrl = src.iconUrl;
      }
      continue;
    }
    byPkg.set(key, {
      packageName: pkg,
      sourceName: src.name || pkg,
      installedVersion: ver.replace(/^v/i, '').trim(),
      installedVersionCode:
        typeof src.versionCode === 'number' && src.versionCode > 0 ? src.versionCode : undefined,
      lang: (src.lang || 'all').toLowerCase(),
      iconUrl: src.iconUrl ?? null,
      fromNativeDevice: false,
    });
  }

  return Array.from(byPkg.values());
}

function buildLatestCatalogIndex(items: CatalogSourceItem[]): Map<string, CatalogSourceItem> {
  const byPkg = new Map<string, CatalogSourceItem>();
  for (const item of items) {
    const pkg = (item.pkg || '').trim().toLowerCase();
    if (!pkg) continue;
    const existing = byPkg.get(pkg);
    if (!existing) {
      byPkg.set(pkg, item);
      continue;
    }
    const existingHasApk = Boolean(existing.apkUrl);
    const nextHasApk = Boolean(item.apkUrl);
    const existingVer = existing.version || '';
    const nextVer = item.version || '';
    if ((!existingHasApk && nextHasApk) || (nextVer && compareVersions(existingVer, nextVer) < 0)) {
      byPkg.set(pkg, item);
    }
  }
  return byPkg;
}

function extractPkgSuffixForAssetMatch(pkg: string): string {
  const lower = pkg.toLowerCase();
  for (const prefix of KNOWN_EXTENSION_PREFIXES) {
    if (lower.startsWith(prefix)) {
      return lower.slice(prefix.length);
    }
  }
  return lower;
}

function parseVersionFromAssetName(name: string): string | null {
  const match = name.match(/-v?(\d+(?:\.\d+)+)\.apk$/i);
  return match ? match[1] : null;
}

async function fetchReleasesFallback(forceRefresh = false): Promise<GithubReleaseItem[]> {
  if (
    !forceRefresh &&
    cachedReleasesList &&
    Date.now() - cachedReleasesList.fetchedAt < RELEASES_MEM_TTL_MS
  ) {
    return cachedReleasesList.items;
  }
  try {
    const list = await requestJson<GithubReleaseItem[]>(KEIYOUSHI_RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json' },
      timeoutMs: 12000,
    });
    if (Array.isArray(list)) {
      cachedReleasesList = { fetchedAt: Date.now(), items: list };
      return list;
    }
  } catch {
    // Non-fatal fallback; index.pb already covers full repository without API rate limits
  }
  return cachedReleasesList?.items ?? [];
}

function findApkInReleases(
  pkg: string,
  releases: GithubReleaseItem[],
): { version: string; apkUrl: string } | null {
  const suffix = extractPkgSuffixForAssetMatch(pkg);
  if (!suffix) return null;

  const expectedNeedle = `-${suffix}-`.toLowerCase();
  let best: { version: string; apkUrl: string } | null = null;

  for (const rel of releases) {
    if (rel.draft) continue;
    for (const asset of rel.assets ?? []) {
      const name = (asset.name || '').toLowerCase();
      const url = asset.browser_download_url || '';
      if (!name.endsWith('.apk') || !url) continue;
      if (!name.includes(expectedNeedle)) continue;
      const ver = parseVersionFromAssetName(name);
      if (!ver) continue;
      if (!best || compareVersions(best.version, ver) < 0) {
        best = { version: ver, apkUrl: url };
      }
    }
  }
  return best;
}

function isCandidateOutdated(
  installedVersion: string,
  installedCode: number | undefined,
  latestVersion: string,
  latestCode: number | undefined,
): boolean {
  if (latestVersion && installedVersion) {
    const cmp = compareVersions(installedVersion, latestVersion);
    if (cmp < 0) return true;
    if (cmp > 0) return false;
  }
  if (
    typeof installedCode === 'number' &&
    installedCode > 0 &&
    typeof latestCode === 'number' &&
    latestCode > 0 &&
    latestCode > installedCode
  ) {
    return true;
  }
  return false;
}

export async function checkExtensionUpdates(options: {
  repoUrl?: string;
  forceRefresh?: boolean;
  installedSources?: CatalogSourceItem[];
} = {}): Promise<ExtensionUpdate[]> {
  const effectiveRepoUrl = normalizeKeiyoushiRepoUrl(options.repoUrl);
  let repoOrigin: string | undefined;
  try {
    repoOrigin = new URL(effectiveRepoUrl).origin;
  } catch {
    repoOrigin = undefined;
  }

  const [nativeExtensions, catalogResult] = await Promise.all([
    getNativeInstalledExtensions(Boolean(options.forceRefresh)),
    fetchAllKeiyoushiCatalogItems({
      repoUrl: effectiveRepoUrl,
      refresh: Boolean(options.forceRefresh),
      enabled: true,
    }),
  ]);

  const storedSources = options.installedSources ?? readStoredInstalledSources();
  const candidates = collectInstalledCandidates(nativeExtensions, storedSources);

  if (candidates.length === 0) {
    return [];
  }

  const catalogByPkg = buildLatestCatalogIndex(catalogResult.items);
  const missingFromCatalog = candidates.filter(
    (c) => !catalogByPkg.get(c.packageName.toLowerCase())?.apkUrl,
  );

  const releasesFallback =
    missingFromCatalog.length > 0 && catalogResult.offlineFallback
      ? await fetchReleasesFallback(Boolean(options.forceRefresh))
      : [];

  const updates: ExtensionUpdate[] = [];

  for (const cand of candidates) {
    const pkgKey = cand.packageName.toLowerCase();
    const catalogMatch = catalogByPkg.get(pkgKey);

    let latestVersion = catalogMatch?.version?.replace(/^v/i, '').trim() || '';
    let latestVersionCode = catalogMatch?.versionCode;
    let apkUrl = catalogMatch?.apkUrl || '';

    if ((!apkUrl || !latestVersion) && releasesFallback.length > 0) {
      const releaseMatch = findApkInReleases(cand.packageName, releasesFallback);
      if (releaseMatch) {
        if (!latestVersion || compareVersions(latestVersion, releaseMatch.version) < 0) {
          latestVersion = releaseMatch.version;
        }
        if (!apkUrl) {
          apkUrl = releaseMatch.apkUrl;
        }
      }
    }

    if (!latestVersion || !apkUrl) continue;
    if (!isTrustedExtensionApkUrl(apkUrl, repoOrigin)) continue;

    if (
      isCandidateOutdated(
        cand.installedVersion,
        cand.installedVersionCode,
        latestVersion,
        latestVersionCode,
      )
    ) {
      updates.push({
        packageName: cand.packageName,
        sourceName: cand.sourceName || catalogMatch?.name || cand.packageName,
        installedVersion: cand.installedVersion || '0.0.0',
        latestVersion,
        installedVersionCode: cand.installedVersionCode,
        latestVersionCode,
        apkUrl,
        lang: cand.lang || catalogMatch?.lang || 'all',
        iconUrl: cand.iconUrl || catalogMatch?.iconUrl || null,
      });
    }
  }

  updates.sort((a, b) => a.sourceName.localeCompare(b.sourceName));
  return updates;
}
