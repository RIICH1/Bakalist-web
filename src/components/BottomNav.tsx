import React from 'react';
import {
  CalendarDays,
  Hourglass,
  LayoutGrid,
  List,
  Newspaper,
  Search,
  Swords,
  Trophy,
  Tv,
  UserCircle2,
} from 'lucide-react';
import type { AppMode } from '../hooks/useMode';
import type { TopDestination } from '../types';
import { SearchBadge } from './SearchBadge';

export type AnimeTabId =
  | 'added'
  | 'discover'
  | 'calendar'
  | 'rpg'
  | 'upcoming'
  | 'ranking'
  | 'account';

const NAV_ITEMS: Array<{
  id: TopDestination;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'releases', label: 'Releases', icon: Newspaper },
  { id: 'database', label: 'Database', icon: LayoutGrid },
  { id: 'mylist', label: 'MyList', icon: List },
  { id: 'rpg', label: 'RPG', icon: Swords },
  { id: 'ranking', label: 'Ranking', icon: Trophy },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
  { id: 'account', label: 'Account', icon: UserCircle2 },
];

const ANIME_NAV_ITEMS: Array<{
  id: AnimeTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'added', label: 'Added', icon: Tv },
  { id: 'discover', label: 'Discover', icon: Search },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
  { id: 'rpg', label: 'RPG', icon: Swords },
  { id: 'upcoming', label: 'Upcoming', icon: Hourglass },
  { id: 'ranking', label: 'Ranking', icon: Trophy },
  { id: 'account', label: 'Account', icon: UserCircle2 },
];

export function BottomNav({
  mode = 'manga',
  current,
  animeCurrent = 'added',
  hasAppUpdate = false,
  pendingExtUpdatesCount = 0,
  activeSearchesCount = 0,
  onSelect,
  onSelectAnime,
}: {
  mode?: AppMode;
  current: TopDestination;
  animeCurrent?: AnimeTabId;
  hasAppUpdate?: boolean;
  pendingExtUpdatesCount?: number;
  activeSearchesCount?: number;
  onSelect: (dest: TopDestination) => void;
  onSelectAnime?: (tab: AnimeTabId) => void;
}) {
  const isAnime = mode === 'anime';

  return (
    <nav className="fixed right-0 bottom-0 left-0 z-40 border-t border-white/[0.06] bg-[#0B0F1A]/95 backdrop-blur-md">
      <div className="mx-auto grid h-[70px] max-w-4xl grid-cols-7 items-center px-1">
        {isAnime
          ? ANIME_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              if (item.id === 'rpg') {
                const active = animeCurrent === 'rpg';
                return (
                  <div key={`anime-${item.id}`} className="flex flex-col items-center justify-center">
                    <button
                      type="button"
                      onClick={() => onSelectAnime?.('rpg')}
                      aria-label="RPG"
                      className={`-mt-5 flex h-13 w-13 items-center justify-center rounded-full bg-[#8B5CF6] text-white shadow-lg shadow-[#8B5CF6]/40 transition hover:scale-105 ${
                        active ? 'ring-2 ring-white/80' : ''
                      }`}
                    >
                      <Icon className="h-6 w-6" />
                    </button>
                  </div>
                );
              }
              const active = animeCurrent === item.id;
              const showBadge =
                item.id === 'account' && (hasAppUpdate || pendingExtUpdatesCount > 0);
              return (
                <button
                  key={`anime-${item.id}`}
                  type="button"
                  onClick={() => onSelectAnime?.(item.id)}
                  className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 transition ${
                    active ? 'text-[#8B5CF6]' : 'text-white/60 hover:text-white'
                  }`}
                >
                  <div className="relative">
                    <Icon className="h-5 w-5" />
                    {item.id === 'account' && activeSearchesCount > 0 ? (
                      <SearchBadge count={activeSearchesCount} />
                    ) : (
                      showBadge && (
                        <span
                          title={
                            pendingExtUpdatesCount > 0
                              ? `${pendingExtUpdatesCount} actualizaciones de extensiones pendientes`
                              : 'Nueva actualización disponible'
                          }
                          className="absolute -top-0.5 -right-1 h-2 w-2 rounded-full bg-[#EF4444] ring-2 ring-[#0B0F1A]"
                        />
                      )
                    )}
                  </div>
                  <span className="text-[10px] font-medium">{item.label}</span>
                </button>
              );
            })
          : NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              if (item.id === 'rpg') {
                const active = current === 'rpg';
                return (
                  <div key={`manga-${item.id}`} className="flex flex-col items-center justify-center">
                    <button
                      type="button"
                      onClick={() => onSelect('rpg')}
                      aria-label="RPG"
                      className={`-mt-5 flex h-13 w-13 items-center justify-center rounded-full bg-[#8B5CF6] text-white shadow-lg shadow-[#8B5CF6]/40 transition hover:scale-105 ${
                        active ? 'ring-2 ring-white/80' : ''
                      }`}
                    >
                      <Icon className="h-6 w-6" />
                    </button>
                  </div>
                );
              }
              const active = current === item.id;
              const showBadge =
                item.id === 'account' && (hasAppUpdate || pendingExtUpdatesCount > 0);
              return (
                <button
                  key={`manga-${item.id}`}
                  type="button"
                  onClick={() => onSelect(item.id)}
                  className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 transition ${
                    active ? 'text-[#8B5CF6]' : 'text-white/60 hover:text-white'
                  }`}
                >
                  <div className="relative">
                    <Icon className="h-5 w-5" />
                    {item.id === 'account' && activeSearchesCount > 0 ? (
                      <SearchBadge count={activeSearchesCount} />
                    ) : (
                      showBadge && (
                        <span
                          title={
                            pendingExtUpdatesCount > 0
                              ? `${pendingExtUpdatesCount} actualizaciones de extensiones pendientes`
                              : 'Nueva actualización disponible'
                          }
                          className="absolute -top-0.5 -right-1 h-2 w-2 rounded-full bg-[#EF4444] ring-2 ring-[#0B0F1A]"
                        />
                      )
                    )}
                  </div>
                  <span className="text-[10px] font-medium">{item.label}</span>
                </button>
              );
            })}
      </div>
    </nav>
  );
}

