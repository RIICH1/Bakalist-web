import type { AnimeRecord } from '../types/anime';
import type { AnnAnime } from '../services/ann-api';
import { AnimeInfoModal } from './AnimeInfoModal';

export function AnimeDetailModal({
  anime,
  record,
  onClose,
  skipAnnFetch = false,
  externalUrl,
}: {
  anime: AnnAnime;
  record?: AnimeRecord;
  onClose: () => void;
  skipAnnFetch?: boolean;
  externalUrl?: string;
}) {
  return (
    <AnimeInfoModal
      anime={anime}
      record={record}
      onClose={onClose}
      skipAnnFetch={skipAnnFetch}
      externalUrl={externalUrl}
    />
  );
}
