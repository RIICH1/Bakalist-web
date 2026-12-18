const COUNTRY_FLAGS: Record<string, string> = {
  JP: '🇯🇵',
  KR: '🇰🇷',
  CN: '🇨🇳',
  TW: '🇹🇼',
  US: '🇺🇸',
  AR: '🇦🇷',
  MX: '🇲🇽',
  CL: '🇨🇱',
  ES: '🇪🇸',
  FR: '🇫🇷',
  GB: '🇬🇧',
};

export function getCountryFlag(code: string | undefined | null): string {
  if (!code) return '🌐';
  return COUNTRY_FLAGS[code.toUpperCase()] || '🌐';
}

export function getRegionLabel(code: string | undefined | null): string {
  const upper = (code || 'AR').toUpperCase();
  const labels: Record<string, string> = {
    AR: 'Argentina (AR)',
    MX: 'México (MX)',
    CL: 'Chile (CL)',
    ES: 'España (ES)',
    US: 'Estados Unidos (US)',
  };
  return labels[upper] || upper;
}
