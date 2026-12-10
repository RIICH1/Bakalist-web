import type { MangaOrigin } from './types';

export interface OriginSeriesInput {
  type?: string | null;
  publisher?: string | null;
  publishers?: string[];
  originalPublishers?: string[];
  publications?: string[];
  title?: string | null;
  seriesTitle?: string | null;
  alternativeTitles?: string[];
  genres?: string[];
  language?: string | null;
  origin?: MangaOrigin | null;
}

const KR_PUBLISHERS = [
  'naver',
  'kakao',
  'kakaopage',
  'daum',
  'lezhin',
  'toptoon',
  'toomics',
  'mootoon',
  'mrblue',
  "toyou's dream",
  'bomtoon',
  'ridibooks',
  'munpia',
  'joara',
  'line webtoon',
  'tappytoon',
  'kidari',
  'peanutoon',
  'ktoon',
  'bufftoon',
  'comico kr',
  'webtoon',
];

const TW_PUBLISHERS = [
  'tong li',
  'tongli',
  'sharp point',
  'kadokawa taiwan',
  'ching win',
  'taiwan tohan',
  'ever glory',
  'bw taiwan',
];

const CN_PUBLISHERS = [
  'bilibili',
  'tencent',
  'kuaikan',
  'ac.qq',
  'qidian',
  'jjwxc',
  'u17',
  'yunchuang',
  'xiaoxiang',
  '17k',
  'zongheng',
  'faloo',
  'manmanapp',
  'dongman',
  'dmzj',
  'weibo',
  'manhuatai',
  'zymk',
  'sfacg',
];

const JP_PUBLISHERS = [
  'shueisha',
  'kodansha',
  'shogakukan',
  'kadokawa',
  'media factory',
  'square enix',
  'akita shoten',
  'futabasha',
  'ascii media works',
  'hifumi shobo',
  'takeshobo',
  'leed',
  'ohzora',
  'wani magazine',
  'hakusensha',
  'houbunsha',
  'ichijinsha',
  'overlap',
  'alphapolis',
  'alpha polis',
  'shinchosha',
  'fujimi shobo',
  'hobby japan',
  'earth star',
  'to books',
  'sb creative',
  'micro magazine',
  'enterbrain',
  'mag garden',
  'tokuma shoten',
  'shonengahosha',
  'nihonbungeisha',
  'gentosha',
  'syosetsu',
  'kakuyomu',
  'shufu to seikatsu',
  'koei tecmo',
  'bunkasha',
  'libra',
  'compass',
  'jitsugyo no nihon',
];

function matchPublisherOrigin(text: string): MangaOrigin | null {
  const lower = text.toLowerCase();
  if (!lower.trim()) return null;
  if (KR_PUBLISHERS.some((p) => lower.includes(p))) return 'KR';
  if (TW_PUBLISHERS.some((p) => lower.includes(p))) return 'TW';
  if (CN_PUBLISHERS.some((p) => lower.includes(p))) return 'CN';
  if (JP_PUBLISHERS.some((p) => lower.includes(p))) return 'JP';
  return null;
}

function matchLanguageOrigin(lang?: string | null): MangaOrigin | null {
  const l = (lang ?? '').trim().toLowerCase();
  if (!l) return null;
  if (/\b(kr|kor|korean|coreano)\b/.test(l)) return 'KR';
  if (/\b(tw|taiwan|taiwanese)\b/.test(l)) return 'TW';
  if (/\b(cn|zh|chi|chinese|chino)\b/.test(l)) return 'CN';
  if (/\b(jp|ja|jpn|japanese|japon[eé]s)\b/.test(l)) return 'JP';
  if (/\b(en|eng|us|gb|uk|english|ingl[eé]s|oel|western|american)\b/.test(l)) return 'US';
  if (/\b(es|esp|spa|spanish|espa[nñ]ol)\b/.test(l)) return 'ES';
  if (/\b(fr|fra|fre|french|franc[eé]s)\b/.test(l)) return 'FR';
  if (/\b(id|ind|indonesian)\b/.test(l)) return 'ID';
  if (/\b(th|tha|thai|tailand[eé]s)\b/.test(l)) return 'TH';
  if (/\b(ph|fil|tl|filipino|tagalog)\b/.test(l)) return 'PH';
  return null;
}

function matchTitleOrigin(titles: string[]): MangaOrigin | null {
  const joined = titles.filter(Boolean).join(' ').trim();
  if (!joined) return null;

  // Explicit bracket/paren language/country markers e.g. [KR], (KR), (Novel - KR), [CN], [JP]
  if (/(?:\[|\(|\b)(?:KR|Korean|Manhwa)(?:\]|\)|\b)/i.test(joined)) return 'KR';
  if (/(?:\[|\(|\b)(?:TW|Taiwanese)(?:\]|\)|\b)/i.test(joined)) return 'TW';
  if (/(?:\[|\(|\b)(?:CN|ZH|Chinese|Manhua)(?:\]|\)|\b)/i.test(joined)) return 'CN';
  if (/(?:\[|\(|\b)(?:JP|JA|Japanese|Manga)(?:\]|\)|\b)/i.test(joined)) return 'JP';
  if (/(?:\[|\(|\b)(?:EN|US|UK|OEL|English)(?:\]|\)|\b)/i.test(joined)) return 'US';
  if (/(?:\[|\(|\b)(?:ES|ESP|Spanish)(?:\]|\)|\b)/i.test(joined)) return 'ES';
  if (/(?:\[|\(|\b)(?:FR|French)(?:\]|\)|\b)/i.test(joined)) return 'FR';
  if (/(?:\[|\(|\b)(?:ID|Indonesian)(?:\]|\)|\b)/i.test(joined)) return 'ID';
  if (/(?:\[|\(|\b)(?:TH|Thai)(?:\]|\)|\b)/i.test(joined)) return 'TH';
  if (/(?:\[|\(|\b)(?:PH|Filipino)(?:\]|\)|\b)/i.test(joined)) return 'PH';

  // Unicode script heuristics on title/alternativeTitles
  const hasHangul = /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/.test(joined);
  if (hasHangul) return 'KR';

  const hasKana = /[\u3040-\u309F\u30A0-\u30FF\uFF66-\uFF9F]/.test(joined);
  if (hasKana) return 'JP';

  const hasHanzi = /[\u4E00-\u9FFF]/.test(joined);
  if (hasHanzi) return 'CN';

  return null;
}

export function getOriginFlag(series: OriginSeriesInput | null | undefined): MangaOrigin {
  if (!series) return 'UNKNOWN';

  const rawType = (series.type ?? '').trim().toLowerCase();
  const publisherBlob = [
    series.publisher ?? '',
    ...(series.originalPublishers ?? []),
    ...(series.publishers ?? []),
    ...(series.publications ?? []),
  ]
    .filter(Boolean)
    .join(' ');
  const titles = [
    series.seriesTitle ?? '',
    series.title ?? '',
    ...(series.alternativeTitles ?? []),
  ];

  // 1. Strict priority on `type` / format first (case-insensitive)
  if (rawType.includes('manhwa')) return 'KR';
  if (rawType.includes('taiwan')) return 'TW';
  if (rawType.includes('manhua')) return 'CN';
  if (
    rawType === 'oel' ||
    rawType.includes('oel') ||
    rawType.includes('western') ||
    rawType.includes('american') ||
    rawType.includes('english')
  ) {
    return 'US';
  }
  if (rawType.includes('filipino')) return 'PH';
  if (rawType.includes('indonesian')) return 'ID';
  if (rawType.includes('thai')) return 'TH';
  if (rawType.includes('french') || rawType.includes('français')) return 'FR';
  if (rawType.includes('spanish') || rawType.includes('español')) return 'ES';
  if (rawType.includes('manga') || rawType.includes('doujinshi')) return 'JP';

  // 2. For `Novel` or missing/other format: language -> publisher -> title markers/scripts -> genres -> cached origin
  const byLang = matchLanguageOrigin(series.language);
  if (byLang) return byLang;

  const byPub = matchPublisherOrigin(publisherBlob);
  if (byPub) return byPub;

  const byTitle = matchTitleOrigin(titles);
  if (byTitle) return byTitle;

  const genreText = (series.genres ?? []).join(' ').toLowerCase();
  if (genreText.includes('manhwa')) return 'KR';
  if (genreText.includes('manhua')) return 'CN';

  if (series.origin && series.origin !== 'UNKNOWN') {
    return series.origin;
  }

  return 'UNKNOWN';
}

export function getOriginLabel(origin: MangaOrigin): string {
  switch (origin) {
    case 'JP':
      return 'Japón';
    case 'KR':
      return 'Corea del Sur';
    case 'CN':
      return 'China';
    case 'TW':
      return 'Taiwán';
    case 'US':
      return 'OEL / Inglés';
    case 'ES':
      return 'Español';
    case 'FR':
      return 'Francés';
    case 'ID':
      return 'Indonesia';
    case 'TH':
      return 'Tailandia';
    case 'PH':
      return 'Filipinas';
    default:
      return 'Origen desconocido';
  }
}
