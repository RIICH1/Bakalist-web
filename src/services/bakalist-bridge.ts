import {
  getBakalistBridgeSources,
  getBridgeChapterList,
  getBridgeMangaDetails,
  getBridgePageList,
  isBakalistBridgeSourceLoaded,
  loadBakalistBridgeExtensions,
  openBridgeNativeReader,
  searchBridgeSource,
  type BakalistBridgeChapterItem,
  type BakalistBridgeChaptersResult,
  type BakalistBridgeMangaItem,
  type BakalistBridgePageItem,
  type BakalistBridgePagesResult,
  type BakalistBridgeSearchResult,
} from './bakalistBridge';

export interface SourceInfo {
  id: string;
  name: string;
  lang: string;
  baseUrl?: string;
  isLoaded?: boolean;
}

export interface ExtensionInfo {
  pkgName: string;
  name: string;
  versionName: string;
  versionCode: number;
  libVersion: number;
  lang: string;
  isShared: boolean;
  sources: SourceInfo[];
}

export interface LoadExtensionsResult {
  extensions: ExtensionInfo[];
  totalExtensions: number;
  totalSources: number;
}

export type {
  BakalistBridgeChapterItem,
  BakalistBridgeChaptersResult,
  BakalistBridgeMangaItem,
  BakalistBridgePageItem,
  BakalistBridgePagesResult,
  BakalistBridgeSearchResult,
};

/**
 * Carga las extensiones instaladas y devuelve su información.
 * Devuelve lista vacía si no hay extensiones (no crashea).
 */
export async function loadExtensions(): Promise<LoadExtensionsResult> {
  try {
    const summary = await loadBakalistBridgeExtensions(false);
    const extensions: ExtensionInfo[] = summary.extensions.map((ext) => ({
      pkgName: ext.pkgName || ext.packageName,
      name: ext.name,
      versionName: ext.versionName,
      versionCode: ext.versionCode,
      libVersion: ext.libVersion,
      lang: ext.lang,
      isShared: false,
      sources: (ext.sources || []).map((src) => ({
        id: String(src.id || src.sourceId),
        name: src.name,
        lang: src.lang,
        baseUrl: src.baseUrl,
        isLoaded: src.isLoaded !== false,
      })),
    }));
    return {
      extensions,
      totalExtensions: summary.loadedCount,
      totalSources: summary.sources.length,
    };
  } catch (error) {
    console.error('[BakalistBridge] loadExtensions failed:', error);
    return { extensions: [], totalExtensions: 0, totalSources: 0 };
  }
}

/**
 * Devuelve todas las fuentes registradas (plana).
 */
export async function getAllSources(): Promise<SourceInfo[]> {
  try {
    const sources = await getBakalistBridgeSources();
    return sources.map((src) => ({
      id: String(src.id || src.sourceId),
      name: src.name,
      lang: src.lang,
      baseUrl: src.baseUrl,
      isLoaded: src.isLoaded !== false,
    }));
  } catch (error) {
    console.error('[BakalistBridge] getAllSources failed:', error);
    return [];
  }
}

/**
 * Verifica si una fuente específica está cargada.
 */
export async function isSourceLoaded(sourceId: number | string): Promise<boolean> {
  try {
    return await isBakalistBridgeSourceLoaded({ sourceId: String(sourceId) });
  } catch (error) {
    console.error('[BakalistBridge] isSourceLoaded failed:', error);
    return false;
  }
}

/**
 * Fuerza recarga de extensiones (después de instalar una nueva).
 */
export async function reloadExtensions(): Promise<{ totalExtensions: number; totalSources: number }> {
  try {
    const summary = await loadBakalistBridgeExtensions(true);
    return {
      totalExtensions: summary.loadedCount,
      totalSources: summary.sources.length,
    };
  } catch (error) {
    console.error('[BakalistBridge] reloadExtensions failed:', error);
    return { totalExtensions: 0, totalSources: 0 };
  }
}

/**
 * Busca mangas directamente usando el runtime nativo de la extensión.
 */
export async function searchInSource(
  sourceId: string | number,
  query: string,
  page = 1,
  packageName?: string,
): Promise<BakalistBridgeSearchResult | null> {
  try {
    return await searchBridgeSource({
      sourceId: String(sourceId),
      packageName,
      query,
      page,
    });
  } catch (error) {
    console.error('[BakalistBridge] searchInSource failed:', error);
    return null;
  }
}

/**
 * Obtiene detalles de un manga desde el runtime nativo.
 */
export async function getMangaDetails(
  sourceId: string | number,
  mangaUrl: string,
  mangaTitle = '',
  packageName?: string,
): Promise<BakalistBridgeMangaItem | null> {
  try {
    return await getBridgeMangaDetails({
      sourceId: String(sourceId),
      packageName,
      mangaUrl,
      mangaTitle,
    });
  } catch (error) {
    console.error('[BakalistBridge] getMangaDetails failed:', error);
    return null;
  }
}

/**
 * Obtiene la lista de capítulos desde el runtime nativo.
 */
export async function getChapterList(
  sourceId: string | number,
  mangaUrl: string,
  mangaTitle = '',
  packageName?: string,
): Promise<BakalistBridgeChaptersResult | null> {
  try {
    return await getBridgeChapterList({
      sourceId: String(sourceId),
      packageName,
      mangaUrl,
      mangaTitle,
    });
  } catch (error) {
    console.error('[BakalistBridge] getChapterList failed:', error);
    return null;
  }
}

/**
 * Obtiene la lista de páginas de un capítulo desde el runtime nativo.
 */
export async function getPageList(
  sourceId: string | number,
  chapterUrl: string,
  chapterName = '',
  packageName?: string,
): Promise<BakalistBridgePagesResult | null> {
  try {
    return await getBridgePageList({
      sourceId: String(sourceId),
      packageName,
      chapterUrl,
      chapterName,
    });
  } catch (error) {
    console.error('[BakalistBridge] getPageList failed:', error);
    return null;
  }
}

/**
 * Abre la Activity nativa de lectura vertical con Coil + OkHttp.
 */
export async function openNativeReader(params: {
  title: string;
  chapter: string;
  sourceName: string;
  pages: string[];
  headers?: Record<string, string>;
}): Promise<boolean> {
  try {
    return await openBridgeNativeReader(params);
  } catch (error) {
    console.error('[BakalistBridge] openNativeReader failed:', error);
    return false;
  }
}
