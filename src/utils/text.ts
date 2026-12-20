export function stripHtml(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
  return cleaned || undefined;
}

export function formatDateInt(year: number, month: number, day: number): number {
  return year * 10000 + month * 100 + day;
}

export function formatDateIntFromDate(date: Date): number {
  return formatDateInt(date.getFullYear(), date.getMonth() + 1, date.getDate());
}
