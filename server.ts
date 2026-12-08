import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SEED_MY_LIST,
  SEED_RANKING,
  SEED_RELEASES,
  SEED_SERIES,
  getSeedSeriesDetail,
} from './src/mockData.ts';
import type {
  MangaOrigin,
  MyListItem,
  RankingItem,
  ReleaseItem,
  SeriesDetail,
  SeriesItem,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const UPSTREAM_BASE = (process.env.API_BASE_URL || 'https://bakalist.onrender.com').replace(/\/+$/, '');
const PORT = 3000;

const KR_PUBLISHERS = ['naver', 'lezhin', 'daum', 'toomics', 'mootoon', 'mrblue', "toyou's dream", 'bomtoon', 'kakao', 'line webtoon'];
const JP_PUBLISHERS = ['shueisha', 'kodansha', 'shogakukan', 'takeshobo', 'akita shoten', 'leed', 'ohzora', 'wani magazine', 'square enix', 'futabasha'];
const CN_PUBLISHERS = ['tencent', 'kuaikan', 'bilibili', 'yunchuang', 'xiaoxiang'];

function inferOrigin(publisher?: string | null, extra: string[] = []): MangaOrigin {
  const joined = [publisher ?? '', ...extra].join(' ').toLowerCase();
  if (KR_PUBLISHERS.some((p) => joined.includes(p))) return 'KR';
  if (JP_PUBLISHERS.some((p) => joined.includes(p))) return 'JP';
  if (CN_PUBLISHERS.some((p) => joined.includes(p))) return 'CN';
  return 'UNKNOWN';
}

function resolveCoverUrl(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null;
  if (raw.startsWith('/api/demo-cover/')) return raw;
  if (raw.startsWith('/api/cover')) return raw;
  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    return `/api/cover?url=${encodeURIComponent(raw)}`;
  }
  return `${raw.startsWith('/') ? '' : '/'}${raw}`;
}

async function fetchUpstream(pathname: string, init?: RequestInit, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${UPSTREAM_BASE}${pathname}`, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function renderDemoCoverSvg(id: string, title: string, accent: string): string {
  const safeTitle = title.replace(/[<>&"']/g, '').slice(0, 26);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420" viewBox="0 0 300 420">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1A2233"/>
      <stop offset="100%" stop-color="#0B0F1A"/>
    </linearGradient>
  </defs>
  <rect width="300" height="420" fill="url(#g)"/>
  <circle cx="240" cy="70" r="90" fill="${accent}" fill-opacity="0.18"/>
  <circle cx="50" cy="340" r="110" fill="#2D5BFF" fill-opacity="0.14"/>
  <rect x="20" y="20" width="260" height="380" rx="14" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>
  <text x="32" y="64" fill="#6EA8FF" font-family="system-ui,sans-serif" font-size="14" font-weight="700">BAKALIST · #${id}</text>
  <text x="32" y="220" fill="#FFFFFF" font-family="system-ui,sans-serif" font-size="22" font-weight="800">${safeTitle}</text>
  <rect x="32" y="346" width="92" height="28" rx="8" fill="${accent}" fill-opacity="0.9"/>
  <text x="48" y="365" fill="#FFFFFF" font-family="system-ui,sans-serif" font-size="12" font-weight="700">MANGA</text>
</svg>`;
}

function renderDemoPageSvg(seriesId: string, chapter: string, page: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1180" viewBox="0 0 800 1180">
  <rect width="800" height="1180" fill="#111827"/>
  <rect x="30" y="30" width="740" height="340" rx="10" fill="#1A2233" stroke="#2D5BFF" stroke-opacity="0.45" stroke-width="2"/>
  <rect x="30" y="395" width="355" height="360" rx="10" fill="#1A2233" stroke="#8B5CF6" stroke-opacity="0.45" stroke-width="2"/>
  <rect x="415" y="395" width="355" height="360" rx="10" fill="#1A2233" stroke="#6EA8FF" stroke-opacity="0.45" stroke-width="2"/>
  <rect x="30" y="780" width="740" height="360" rx="10" fill="#1A2233" stroke="rgba(255,255,255,0.15)" stroke-width="2"/>
  <text x="400" y="210" text-anchor="middle" fill="#FFFFFF" font-family="system-ui,sans-serif" font-size="32" font-weight="700">Serie #${seriesId} · Capítulo ${chapter}</text>
  <text x="400" y="585" text-anchor="middle" fill="#8A93A6" font-family="system-ui,sans-serif" font-size="24">Página ${page} de 8</text>
  <text x="400" y="965" text-anchor="middle" fill="#6EA8FF" font-family="system-ui,sans-serif" font-size="20">Modo Lector BakaList</text>
</svg>`;
}

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/demo-cover/:id', (req, res) => {
    const id = req.params.id;
    const found = SEED_SERIES.find((s) => String(s.seriesId) === id);
    const title = found?.title ?? `Serie ${id}`;
    const accent = found?.origin === 'KR' ? '#8B5CF6' : found?.origin === 'CN' ? '#EF4444' : '#2D5BFF';
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(renderDemoCoverSvg(id, title, accent));
  });

  app.get('/api/demo-page/:seriesId/:chapter/:page', (req, res) => {
    res.setHeader('Content-Type', 'image/svg+xml');
    res.send(renderDemoPageSvg(req.params.seriesId, req.params.chapter, req.params.page));
  });

  app.get('/api/cover', async (req, res) => {
    const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    const targetUrl = typeof req.query.url === 'string' && req.query.url.startsWith('http')
      ? req.query.url
      : `${UPSTREAM_BASE}/api/cover${query}`;
    try {
      const upstream = await fetch(targetUrl, {
        headers: { Referer: 'https://www.mangaupdates.com/' },
      });
      if (!upstream.ok) {
        res.status(upstream.status).end();
        return;
      }
      const ct = upstream.headers.get('content-type') || 'image/jpeg';
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch {
      res.status(404).end();
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const upstream = await fetchUpstream('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body),
      });
      const text = await upstream.text();
      res.status(upstream.status).type('application/json').send(text);
    } catch {
      res.json({
        sessionToken: 'demo-token',
        user: {
          user_id: 31877332839,
          username: req.body?.username || 'RIICHI',
          avatar: null,
        },
      });
    }
  });

  app.get('/api/web/releases', async (req, res) => {
    const page = Number(req.query.page ?? 0) || 0;
    try {
      const upstream = await fetchUpstream(`/api/releases?page=${page}`);
      if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
      const json = (await upstream.json()) as {
        results?: Array<{
          record?: { id?: number; title?: string; chapter?: string; groups?: Array<{ name?: string }>; time_added?: { timestamp?: number }; release_date?: string };
          series_details?: { series_id?: number; type?: string; original_publisher?: string; serialized_in?: Array<{ publisher_name?: string }>; bayesian_rating?: number; completed?: boolean; genres?: string[] };
          cover?: { original?: string; thumb?: string };
        }>;
      };
      const results: ReleaseItem[] = (json.results ?? []).map((entry, idx) => {
        const rec = entry.record ?? {};
        const det = entry.series_details ?? {};
        const ts = rec.time_added?.timestamp;
        const publishedAt = ts
          ? new Date(ts > 1_000_000_000_000 ? ts : ts * 1000).toISOString()
          : rec.release_date || new Date().toISOString();
        const origin = inferOrigin(
          det.original_publisher,
          (det.serialized_in ?? []).map((x) => x.publisher_name ?? ''),
        );
        return {
          id: rec.id ?? 10000 + idx,
          seriesId: det.series_id ?? 0,
          title: rec.title ?? 'Sin título',
          seriesTitle: rec.title ?? 'Sin título',
          chapter: rec.chapter ?? null,
          publishedAt,
          origin,
          type: det.type ?? 'Manga',
          groupName: rec.groups?.[0]?.name ?? null,
          publisher: det.original_publisher ?? null,
          completed: Boolean(det.completed),
          rating: det.bayesian_rating ?? null,
          coverUrl: resolveCoverUrl(entry.cover?.original ?? entry.cover?.thumb),
          genres: Array.isArray(det.genres) ? det.genres : [],
        };
      });
      res.json({ results });
    } catch {
      res.json({ results: SEED_RELEASES });
    }
  });

  app.post('/api/web/series/search', async (req, res) => {
    try {
      const upstream = await fetchUpstream('/api/series/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body ?? { page: 1, perpage: 100 }),
      });
      if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
      const json = (await upstream.json()) as {
        results?: Array<{
          record?: {
            series_id: number;
            title?: string;
            image?: string | { url?: { original?: string; thumb?: string } };
            type?: string;
            genres?: Array<{ genre?: string }>;
            latest_chapter?: string;
            bayesian_rating?: number;
            rating_votes?: number;
            year?: string;
            completed?: boolean;
            licensed?: boolean;
            original_publisher?: string;
          };
        }>;
      };
      const results: SeriesItem[] = (json.results ?? [])
        .map((r) => r.record)
        .filter((r): r is NonNullable<typeof r> => Boolean(r))
        .map((r) => {
          const img = typeof r.image === 'string' ? r.image : r.image?.url?.original ?? r.image?.url?.thumb ?? null;
          return {
            seriesId: r.series_id,
            title: r.title ?? 'Sin título',
            coverUrl: resolveCoverUrl(img),
            type: r.type ?? 'Manga',
            origin: inferOrigin(r.original_publisher),
            year: r.year ?? null,
            publisher: r.original_publisher ?? null,
            genres: (r.genres ?? []).map((g) => g.genre).filter((g): g is string => Boolean(g)),
            categories: [],
            latestChapter: r.latest_chapter ?? null,
            bayesianRating: r.bayesian_rating ?? null,
            ratingVotes: r.rating_votes ?? null,
            status: r.completed ? 'COMPLETED' : 'ONGOING',
            completed: Boolean(r.completed),
            licensed: Boolean(r.licensed),
          };
        });
      res.json({ results });
    } catch {
      const q = String(req.body?.search ?? '').trim().toLowerCase();
      const filtered = q
        ? SEED_SERIES.filter((s) => s.title.toLowerCase().includes(q) || s.genres.some((g) => g.toLowerCase().includes(q)))
        : SEED_SERIES;
      res.json({ results: filtered });
    }
  });

  app.get('/api/web/ranking', async (req, res) => {
    const mode = String(req.query.mode ?? 'weekly');
    try {
      const upstream = await fetchUpstream(`/api/ranking?mode=${encodeURIComponent(mode)}`);
      if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
      const json = (await upstream.json()) as {
        results?: Array<{
          series_id?: number;
          rank?: number;
          previous_rank?: number;
          title?: string;
          type?: string;
          genres?: string[];
          bayesian_average?: number;
          total_votes?: number;
          reading_count?: number;
          cover?: { original?: string; thumb?: string };
          publishers?: string[];
          magazines?: string[];
        }>;
      };
      const results: RankingItem[] = (json.results ?? [])
        .filter((r) => Boolean(r.series_id))
        .map((r, idx) => ({
          seriesId: r.series_id as number,
          rank: r.rank ?? idx + 1,
          previousRank: r.previous_rank ?? null,
          title: r.title ?? 'Sin título',
          coverUrl: resolveCoverUrl(r.cover?.original ?? r.cover?.thumb),
          origin: inferOrigin(r.publishers?.[0]),
          isNovel: r.type === 'Novel',
          genres: r.genres ?? [],
          type: r.type ?? 'Manga',
          publishers: r.publishers ?? [],
          magazines: r.magazines ?? [],
          rating: r.bayesian_average ?? null,
          votes: r.total_votes ?? null,
          readingCount: r.reading_count ?? null,
        }));
      res.json({ results });
    } catch {
      res.json({ results: SEED_RANKING });
    }
  });

  app.get('/api/web/series/:id', async (req, res) => {
    const id = Number(req.params.id);
    try {
      const upstream = await fetchUpstream(`/api/series/${id}`);
      if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
      const data = (await upstream.json()) as {
        series?: {
          series_id: number;
          title?: string;
          image?: string | { url?: { original?: string; thumb?: string } };
          description?: string;
          type?: string;
          year?: string;
          status?: string;
          status_in_country_of_origin?: string;
          completed?: boolean;
          licensed?: boolean;
          bayesian_rating?: number;
          rating_votes?: number;
          rank?: { year?: number; week?: number };
          latest_chapter?: string;
          genres?: Array<{ genre?: string }>;
          categories?: Array<{ category?: string }>;
          authors?: Array<{ name?: string; type?: string }>;
          publishers?: Array<{ publisher_name?: string }>;
          publications?: Array<{ publication_name?: string }>;
          associated?: Array<{ title?: string }>;
          related_series?: Array<{ related_series_id?: number; related_series_name?: string; relation_type?: string }>;
          original_publisher?: string;
        };
        groups?: { group_list?: Array<{ name?: string }> };
        comments?: Array<{ record?: { subject?: string; content?: string; author?: { name?: string }; time_added?: { as_string?: string } } }>;
      };
      const s = data.series;
      if (!s) throw new Error('Missing series');
      const img = typeof s.image === 'string' ? s.image : s.image?.url?.original ?? s.image?.url?.thumb ?? null;
      const detail: SeriesDetail = {
        seriesId: s.series_id,
        title: s.title ?? 'Sin título',
        coverUrl: resolveCoverUrl(img),
        origin: inferOrigin(s.original_publisher ?? s.publishers?.[0]?.publisher_name),
        description: s.description ?? null,
        type: s.type ?? null,
        year: s.year ?? null,
        status: s.status ?? s.status_in_country_of_origin ?? null,
        completed: Boolean(s.completed),
        licensed: Boolean(s.licensed),
        bayesianRating: s.bayesian_rating ?? null,
        ratingVotes: s.rating_votes ?? null,
        rank: s.rank?.year ?? s.rank?.week ?? null,
        latestChapter: s.latest_chapter ?? null,
        genres: (s.genres ?? []).map((g) => g.genre).filter((g): g is string => Boolean(g)),
        tags: (s.categories ?? []).map((c) => c.category).filter((c): c is string => Boolean(c)),
        authors: (s.authors ?? []).map((a) => (a.type ? `${a.name} (${a.type})` : a.name ?? '')).filter(Boolean),
        publishers: (s.publishers ?? []).map((p) => p.publisher_name).filter((p): p is string => Boolean(p)),
        publications: (s.publications ?? []).map((p) => p.publication_name).filter((p): p is string => Boolean(p)),
        alternativeTitles: (s.associated ?? []).map((a) => a.title).filter((t): t is string => Boolean(t)),
        related: (s.related_series ?? [])
          .filter((r) => Boolean(r.related_series_id && r.related_series_name))
          .map((r) => ({ id: r.related_series_id as number, title: r.related_series_name as string, relation: r.relation_type ?? '' })),
        groups: (data.groups?.group_list ?? []).map((g) => g.name).filter((n): n is string => Boolean(n)),
        comments: (data.comments ?? [])
          .map((c) => c.record)
          .filter((r): r is NonNullable<typeof r> => Boolean(r))
          .map((r) => ({
            subject: r.subject ?? '',
            author: r.author?.name ?? 'Anónimo',
            date: r.time_added?.as_string ?? '',
            content: r.content ?? '',
          })),
      };
      res.json(detail);
    } catch {
      res.json(getSeedSeriesDetail(id));
    }
  });

  app.get('/api/web/mylist', async (req, res) => {
    const auth = req.headers.authorization;
    if (!auth || auth === 'Bearer demo-token') {
      res.json({ items: SEED_MY_LIST });
      return;
    }
    try {
      const listsRes = await fetchUpstream('/api/lists', { headers: { Authorization: auth } });
      if (listsRes.status === 401) {
        res.status(401).json({ error: 'Session expired' });
        return;
      }
      if (!listsRes.ok) throw new Error(`HTTP ${listsRes.status}`);
      const lists = (await listsRes.json()) as Array<{ list_id: number; type?: string }>;
      const items: MyListItem[] = [];
      for (const l of lists) {
        const searchRes = await fetchUpstream(`/api/lists/${l.list_id}/search`, {
          method: 'POST',
          headers: { Authorization: auth, 'Content-Type': 'application/json' },
          body: JSON.stringify({ page: 1, perpage: 100 }),
        });
        if (!searchRes.ok) continue;
        const searchData = (await searchRes.json()) as {
          results?: Array<{
            metadata?: { series?: { series_id: number; title?: string; image?: string; type?: string; genres?: Array<{ genre?: string }>; latest_chapter?: string; bayesian_rating?: number; original_publisher?: string } };
            record?: { series?: { id?: number; title?: string }; status?: { chapter?: string | number; volume?: string | number } };
            user_rating?: number;
          }>;
        };
        const mapStatus = (t?: string) => {
          const v = (t ?? '').toLowerCase();
          if (v === 'read' || v === 'reading') return 'READING';
          if (v === 'complete' || v === 'completed') return 'COMPLETED';
          if (v === 'hold' || v === 'on_hold') return 'ON_HOLD';
          if (v === 'unfinished' || v === 'dropped') return 'DROPPED';
          if (v === 'wish' || v === 'wishlist') return 'PLANNED';
          return 'TO_READ';
        };
        for (const entry of searchData.results ?? []) {
          const s = entry.metadata?.series;
          const sid = s?.series_id ?? entry.record?.series?.id;
          if (!sid) continue;
          items.push({
            id: `${l.list_id}-${sid}`,
            listId: l.list_id,
            seriesId: sid,
            title: s?.title ?? entry.record?.series?.title ?? 'Sin título',
            coverUrl: resolveCoverUrl(typeof s?.image === 'string' ? s.image : null),
            origin: inferOrigin(s?.original_publisher),
            type: s?.type ?? 'Manga',
            genres: (s?.genres ?? []).map((g) => g.genre).filter((g): g is string => Boolean(g)),
            ratingMangaUpdates: s?.bayesian_rating ?? null,
            myRating: entry.user_rating ?? null,
            statusInMyList: mapStatus(l.type),
            readChapters: Number(entry.record?.status?.chapter ?? 0) || 0,
            totalChapters: s?.latest_chapter ? Number(s.latest_chapter) || null : null,
            readVolumes: Number(entry.record?.status?.volume ?? 0) || 0,
            updatedAt: Date.now(),
          });
        }
      }
      res.json({ items });
    } catch {
      res.json({ items: SEED_MY_LIST });
    }
  });

  app.post('/api/lists/series/update', async (req, res) => {
    const auth = req.headers.authorization;
    if (!auth || auth === 'Bearer demo-token') {
      res.json({ ok: true });
      return;
    }
    try {
      const upstream = await fetchUpstream('/api/lists/series/update', {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body),
      });
      res.status(upstream.status).json({ ok: upstream.ok });
    } catch {
      res.json({ ok: true });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BakaList web server running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
