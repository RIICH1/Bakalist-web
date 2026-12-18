export interface MalUserAnimeEntry {
  malId: number;
  title: string;
  cover: string | null;
  type: string;
  episodes: number | null;
  mean: number;
  startDate?: string;
  endDate?: string;
  status: string;
  progress: number;
  score: number;
}

interface MalListApiResponse {
  username?: string | null;
  data?: {
    data?: Array<{
      node?: {
        id?: number;
        title?: string;
        main_picture?: { large?: string; medium?: string };
        media_type?: string;
        num_episodes?: number;
        mean?: number;
        start_date?: string;
        end_date?: string;
      };
      list_status?: {
        status?: string;
        score?: number;
        num_episodes_watched?: number;
      };
    }>;
  };
  error?: string;
}

export async function getMalUserList(): Promise<{
  username: string | null;
  entries: MalUserAnimeEntry[];
}> {
  const res = await fetch('/api/mal/list', { credentials: 'include' });
  const payload = (await res.json().catch(() => ({}))) as MalListApiResponse;
  if (!res.ok) {
    throw new Error(payload.error || `Error al leer lista de MAL (HTTP ${res.status})`);
  }

  const raw = Array.isArray(payload.data?.data) ? payload.data.data : [];
  const entries: MalUserAnimeEntry[] = [];

  for (const item of raw) {
    const node = item.node;
    if (!node?.id) continue;
    entries.push({
      malId: node.id,
      title: node.title || `MAL #${node.id}`,
      cover: node.main_picture?.large || node.main_picture?.medium || null,
      type: (node.media_type || 'tv').toUpperCase(),
      episodes: typeof node.num_episodes === 'number' && node.num_episodes > 0 ? node.num_episodes : null,
      mean: typeof node.mean === 'number' ? node.mean : 0,
      startDate: node.start_date,
      endDate: node.end_date,
      status: item.list_status?.status || 'watching',
      progress: item.list_status?.num_episodes_watched ?? 0,
      score: item.list_status?.score ?? 0,
    });
  }

  return {
    username: payload.username ?? null,
    entries,
  };
}

export async function updateMalProgress(malId: number, progress: number): Promise<void> {
  const res = await fetch('/api/mal/progress', {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      malId,
      progress: Math.max(0, Math.floor(progress)),
    }),
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(payload.error || `Error al actualizar MAL (HTTP ${res.status})`);
  }
}
