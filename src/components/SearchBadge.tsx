import React from 'react';

export function SearchBadge({ count }: { count: number }) {
  if (count <= 0) return null;

  return (
    <span
      title={`${count} ${count === 1 ? 'búsqueda en curso' : 'búsquedas en curso'}`}
      className="absolute -top-1.5 -right-2 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#2D5BFF] px-1 text-[9px] font-bold tabular-nums text-white ring-2 ring-[#0B0F1A]"
    >
      {count > 9 ? '9+' : count}
    </span>
  );
}
