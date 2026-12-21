import { useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Film,
  Star,
  Users,
  X,
} from 'lucide-react';

export interface ModalTabItem<T extends string = string> {
  id: T;
  label: string;
}

export function ModalHeader<T extends string>({
  countryFlag,
  title,
  tabs,
  activeTab,
  onTabChange,
  onClose,
  actions,
}: {
  countryFlag?: ReactNode;
  title: string;
  tabs?: Array<ModalTabItem<T>>;
  activeTab?: T;
  onTabChange?: (tab: T) => void;
  onClose: () => void;
  actions?: ReactNode;
}) {
  return (
    <>
      <header className="flex items-center gap-2 border-b border-white/[0.06] bg-[#0B0F1A] px-3 py-3">
        <button
          type="button"
          onClick={onClose}
          aria-label="Volver"
          className="rounded-lg p-1.5 text-white hover:bg-[#1A2233]"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {countryFlag}
          <h2 className="truncate text-base font-bold text-white">{title}</h2>
        </div>
        {actions}
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar"
          className="rounded-lg p-1.5 text-[#8A93A6] hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
      </header>

      {tabs && tabs.length > 0 && activeTab && onTabChange && (
        <div
          className="grid border-b border-white/[0.06] bg-[#0B0F1A]"
          style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={`py-2.5 text-xs font-semibold tabular-nums transition ${
                activeTab === tab.id
                  ? 'border-b-2 border-[#2D5BFF] text-white'
                  : 'text-[#8A93A6] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export function ModalHero({
  cover,
  title,
  subtitle,
  score,
  scoreVotes,
  ranking,
  latestLabel,
  watchers,
  watchersLabel = 'viendo',
  actionSlot,
}: {
  cover?: string | null;
  title: string;
  subtitle?: string;
  score?: number | null;
  scoreVotes?: number | null;
  ranking?: number | null;
  latestLabel?: string | null;
  watchers?: number | null;
  watchersLabel?: string;
  actionSlot?: ReactNode;
}) {
  return (
    <div className="flex gap-4">
      {cover ? (
        <img
          src={cover}
          alt={title}
          loading="eager"
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-48 w-32 shrink-0 rounded-xl border border-white/10 bg-[#1A2233] object-cover shadow-xl"
        />
      ) : (
        <div className="flex h-48 w-32 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#1A2233] text-[#8B5CF6] shadow-xl">
          <Film className="h-10 w-10 opacity-70" />
        </div>
      )}

      <div className="min-w-0 flex-1 space-y-2">
        <h3 className="text-lg font-extrabold leading-snug text-white">{title}</h3>
        {subtitle && <p className="text-xs text-[#8A93A6]">{subtitle}</p>}

        <div className="flex flex-wrap items-center gap-1.5">
          {score != null && score > 0 && (
            <div className="inline-flex items-center gap-1 rounded-lg bg-[#1A2233] px-2.5 py-1 text-xs font-bold text-[#FFB800]">
              <Star className="h-3.5 w-3.5 fill-[#FFB800]" />
              {score.toFixed(2)}
              {scoreVotes != null && scoreVotes > 0 ? (
                <span className="font-normal text-[#8A93A6]">
                  ({scoreVotes.toLocaleString()} votos)
                </span>
              ) : null}
            </div>
          )}
          {ranking != null && ranking > 0 && (
            <span className="rounded-lg bg-[#1A2233] px-2.5 py-1 text-xs font-semibold text-[#6EA8FF]">
              Rank #{ranking}
            </span>
          )}
          {latestLabel && (
            <span className="rounded-lg bg-[#1A2233] px-2.5 py-1 text-xs font-semibold text-white">
              {latestLabel}
            </span>
          )}
          {watchers != null && watchers > 0 && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#1A2233] px-2.5 py-1 text-xs text-[#8A93A6]">
              <Users className="h-3 w-3 text-[#6EA8FF]" />
              {watchers.toLocaleString()} {watchersLabel}
            </span>
          )}
        </div>

        {actionSlot}
      </div>
    </div>
  );
}

export function Section({
  title,
  icon,
  children,
  collapsible = true,
  defaultOpen = true,
  card = true,
}: {
  title: string;
  icon?: ReactNode;
  children: ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  card?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const header = (
    <div className="flex w-full items-center justify-between gap-2 text-left">
      <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#8A93A6]">
        {icon}
        <span>{title}</span>
      </h4>
      {collapsible &&
        (open ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0 text-[#8A93A6]" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8A93A6]" />
        ))}
    </div>
  );

  return (
    <section
      className={
        card ? 'rounded-xl border border-white/[0.06] bg-[#1A2233] p-4' : 'space-y-2'
      }
    >
      {collapsible ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="w-full"
          aria-expanded={open}
        >
          {header}
        </button>
      ) : (
        header
      )}
      {open && <div className={card ? 'mt-2.5' : ''}>{children}</div>}
    </section>
  );
}

export function Chip({
  label,
  sublabel,
  variant = 'solid',
}: {
  label: string;
  sublabel?: string;
  variant?: 'solid' | 'outline';
}) {
  if (variant === 'outline') {
    return (
      <span className="rounded-lg border border-white/[0.06] bg-[#1A2233]/80 px-2.5 py-1 text-[11px] text-[#B8C0D2]">
        {label}
        {sublabel ? <span className="ml-1 text-[#6EA8FF]">{sublabel}</span> : null}
      </span>
    );
  }
  return (
    <span className="rounded-full bg-[#0B0F1A] px-2.5 py-1 text-xs text-white">
      {label}
      {sublabel ? <span className="ml-1 text-[#6EA8FF]">{sublabel}</span> : null}
    </span>
  );
}

export function StatCard({
  label,
  value,
  current,
  previous,
  delta,
}: {
  label: string;
  value?: string | number | null;
  current?: number | null;
  previous?: number | null;
  delta?: number | null;
}) {
  const computedDelta =
    delta !== undefined
      ? delta
      : current != null && previous != null
        ? previous - current
        : null;
  const displayValue =
    value !== undefined && value !== null
      ? String(value)
      : current != null
        ? `#${current}`
        : '—';

  return (
    <div className="rounded-lg bg-[#0B0F1A] px-2.5 py-2">
      <p className="text-[10px] font-medium text-[#8A93A6]">{label}</p>
      <div className="mt-0.5 flex items-baseline gap-1.5">
        <span className="text-xs font-bold text-white tabular-nums">{displayValue}</span>
        {computedDelta != null && computedDelta !== 0 && (
          <span
            className={`text-[10px] font-semibold tabular-nums ${
              computedDelta > 0 ? 'text-[#34D399]' : 'text-[#F87171]'
            }`}
          >
            {computedDelta > 0 ? `+${computedDelta}` : computedDelta}
          </span>
        )}
      </div>
    </div>
  );
}

export function RecommendationCard({
  cover,
  title,
  badge,
  onClick,
}: {
  cover?: string | null;
  title: string;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-24 shrink-0 text-left transition hover:opacity-90"
    >
      {cover ? (
        <img
          src={cover}
          alt={title}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-36 w-24 rounded-xl border border-white/10 bg-[#0B0F1A] object-cover"
        />
      ) : (
        <div className="flex h-36 w-24 items-center justify-center rounded-xl border border-white/10 bg-[#0B0F1A] text-[#8B5CF6]">
          <Film className="h-6 w-6 opacity-60" />
        </div>
      )}
      <p className="mt-1 line-clamp-2 text-[11px] font-medium leading-snug text-white">
        {title}
      </p>
      {badge && <p className="mt-0.5 truncate text-[10px] text-[#6EA8FF]">{badge}</p>}
    </button>
  );
}

export function DetailRow({ label, value }: { label: string; value?: string | number | null }) {
  return (
    <div className="flex items-start justify-between gap-3 text-xs">
      <span className="shrink-0 text-[#8A93A6]">{label}:</span>
      <span className="text-right font-medium text-white">
        {value !== undefined && value !== null && String(value).trim() !== ''
          ? value
          : 'N/A'}
      </span>
    </div>
  );
}
