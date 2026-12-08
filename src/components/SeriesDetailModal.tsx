import React, { useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, ExternalLink, Plus, Star, X } from 'lucide-react';
import { fetchSeriesDetail, fetchSourceChapters } from '../api';
import type { ChapterInfo, MyListItem, SeriesDetail } from '../types';
import { MangaCover, OriginFlag } from './Common';

export function SeriesDetailModal({
  seriesId,
  myListItem,
  onClose,
  onAddToList,
  onIncrementChapter,
  onOpenReader,
  onSelectRelated,
}: {
  seriesId: number;
  myListItem?: MyListItem;
  onClose: () => void;
  onAddToList: (detail: SeriesDetail) => void;
  onIncrementChapter: (item: MyListItem) => void;
  onOpenReader: (seriesId: number, title: string, chapter: number, sourceId: string) => void;
  onSelectRelated: (id: number) => void;
}) {
  const [detail, setDetail] = useState<SeriesDetail | null>(null);
  const [chapters, setChapters] = useState<ChapterInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'info' | 'sources'>('info');

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([fetchSeriesDetail(seriesId), fetchSourceChapters(seriesId)])
      .then(([d, ch]) => {
        if (!active) return;
        setDetail(d);
        setChapters(ch);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [seriesId]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0B0F1A]">
      <header className="flex items-center gap-2 border-b border-white/[0.06] bg-[#0B0F1A] px-3 py-3">
        <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-white hover:bg-[#1A2233]">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {detail && <OriginFlag origin={detail.origin} />}
          <h2 className="truncate text-base font-bold text-white">{detail?.title ?? 'Detalle'}</h2>
        </div>
        <a
          href={`https://www.mangaupdates.com/series.html?id=${seriesId}`}
          target="_blank"
          rel="noreferrer"
          className="rounded-lg p-1.5 text-[#8A93A6] hover:text-white"
          aria-label="Abrir en MangaUpdates"
        >
          <ExternalLink className="h-4 w-4" />
        </a>
        <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-[#8A93A6] hover:text-white">
          <X className="h-5 w-5" />
        </button>
      </header>

      <div className="grid grid-cols-2 border-b border-white/[0.06] bg-[#0B0F1A]">
        <button
          type="button"
          onClick={() => setTab('info')}
          className={`py-2.5 text-xs font-semibold ${
            tab === 'info' ? 'border-b-2 border-[#2D5BFF] text-white' : 'text-[#8A93A6]'
          }`}
        >
          Información
        </button>
        <button
          type="button"
          onClick={() => setTab('sources')}
          className={`py-2.5 text-xs font-semibold ${
            tab === 'sources' ? 'border-b-2 border-[#2D5BFF] text-white' : 'text-[#8A93A6]'
          }`}
        >
          Fuentes ({chapters.length})
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {loading || !detail ? (
          <div className="py-16 text-center text-sm text-[#8A93A6]">Cargando detalle...</div>
        ) : tab === 'info' ? (
          <div className="mx-auto max-w-2xl space-y-5 pb-10">
            <div className="flex gap-4">
              <MangaCover url={detail.coverUrl} title={detail.title} className="h-44 w-32 shadow-xl" />
              <div className="min-w-0 flex-1 space-y-2">
                <h3 className="text-lg font-extrabold text-white">{detail.title}</h3>
                <p className="text-xs text-[#8A93A6]">
                  {detail.type ?? 'Manga'} · {detail.year ?? '—'} · {detail.status ?? 'En curso'}
                </p>
                {detail.bayesianRating != null && (
                  <div className="inline-flex items-center gap-1 rounded-lg bg-[#1A2233] px-2.5 py-1 text-xs font-bold text-[#FFB800]">
                    <Star className="h-3.5 w-3.5 fill-[#FFB800]" />
                    {detail.bayesianRating.toFixed(2)}
                    {detail.ratingVotes ? (
                      <span className="font-normal text-[#8A93A6]">({detail.ratingVotes} votos)</span>
                    ) : null}
                  </div>
                )}
                {myListItem ? (
                  <div className="space-y-1.5 pt-1">
                    <p className="text-xs font-semibold text-[#6EA8FF]">
                      En tu lista: Cap. {myListItem.readChapters}
                      {myListItem.totalChapters ? ` / ${myListItem.totalChapters}` : ''}
                    </p>
                    <button
                      type="button"
                      onClick={() => onIncrementChapter(myListItem)}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#2D5BFF] px-3.5 py-2 text-xs font-bold text-white"
                    >
                      <Plus className="h-3.5 w-3.5" />1 Capítulo
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => onAddToList(detail)}
                    className="mt-1 inline-flex items-center gap-1 rounded-xl bg-[#2D5BFF] px-3.5 py-2 text-xs font-bold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Añadir a Mi Lista
                  </button>
                )}
              </div>
            </div>

            {detail.genres.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {detail.genres.map((g) => (
                  <span key={g} className="rounded-full bg-[#1A2233] px-2.5 py-1 text-xs text-white">
                    {g}
                  </span>
                ))}
              </div>
            )}

            {detail.description && (
              <div className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#8A93A6]">Sinopsis</h4>
                <p className="mt-2 text-sm leading-relaxed text-white/90">{detail.description}</p>
              </div>
            )}

            {detail.authors.length > 0 && (
              <div className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-4 text-xs">
                <p className="text-[#8A93A6]">
                  Autores: <span className="text-white">{detail.authors.join(', ')}</span>
                </p>
                {detail.publishers.length > 0 && (
                  <p className="mt-1 text-[#8A93A6]">
                    Editorial: <span className="text-white">{detail.publishers.join(', ')}</span>
                  </p>
                )}
              </div>
            )}

            {detail.related.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#8A93A6]">
                  Series relacionadas
                </h4>
                <div className="space-y-1.5">
                  {detail.related.map((rel) => (
                    <button
                      key={rel.id}
                      type="button"
                      onClick={() => onSelectRelated(rel.id)}
                      className="flex w-full items-center justify-between rounded-xl border border-white/[0.06] bg-[#1A2233] px-3.5 py-2.5 text-left text-xs hover:border-[#2D5BFF]"
                    >
                      <span className="font-semibold text-white">{rel.title}</span>
                      <span className="text-[#6EA8FF]">{rel.relation}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-2xl space-y-2 pb-10">
            {chapters.map((ch) => (
              <button
                key={ch.number}
                type="button"
                onClick={() => onOpenReader(detail.seriesId, detail.title, ch.number, ch.sourceId)}
                className="flex w-full items-center justify-between rounded-xl border border-white/[0.06] bg-[#1A2233] px-4 py-3 text-left transition hover:border-[#2D5BFF]"
              >
                <div>
                  <p className="text-sm font-bold text-white">{ch.title}</p>
                  <p className="text-xs text-[#8A93A6]">
                    {ch.group} · {ch.date}
                  </p>
                </div>
                <BookOpen className="h-4 w-4 text-[#6EA8FF]" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
