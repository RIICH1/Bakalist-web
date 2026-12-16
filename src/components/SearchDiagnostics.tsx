import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, Terminal, Trash2 } from 'lucide-react';
import {
  clearSearchDiagnosticLogs,
  formatSearchDiagnosticLogsForCopy,
  useSearchDiagnosticLogs,
  type DiagnosticLogEntry,
} from '../services/search-diagnostics';

interface SearchDiagnosticsProps {
  logs?: DiagnosticLogEntry[];
  onClear?: () => void;
}

export function SearchDiagnostics({ logs: propLogs, onClear }: SearchDiagnosticsProps) {
  const storeLogs = useSearchDiagnosticLogs();
  const logs = propLogs ?? storeLogs;
  const handleClear = onClear ?? clearSearchDiagnosticLogs;

  const [isOpen, setIsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  const errorCount = useMemo(
    () => logs.filter((entry) => entry.level === 'error').length,
    [logs],
  );
  const warnCount = useMemo(
    () => logs.filter((entry) => entry.level === 'warn').length,
    [logs],
  );

  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [logs.length, isOpen]);

  async function handleCopy(e: React.MouseEvent) {
    e.stopPropagation();
    const text = formatSearchDiagnosticLogsForCopy(logs);
    if (!text) return;

    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }

    if (!ok) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        ok = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        ok = false;
      }
    }

    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  }

  if (logs.length === 0) {
    return null;
  }

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#1A2233] text-xs">
      <div className="flex min-h-[40px] flex-wrap items-center justify-between gap-2 px-3 py-2 select-none">
        <button
          type="button"
          onClick={() => setIsOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {isOpen ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8A93A6]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#8A93A6]" />
          )}
          <Terminal className="h-3.5 w-3.5 shrink-0 text-[#6EA8FF]" />
          <span className="font-semibold text-[#E2E8F0]">
            Diagnóstico ({logs.length} {logs.length === 1 ? 'evento' : 'eventos'})
          </span>
          {errorCount > 0 && (
            <span className="rounded bg-[#EF4444]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#FCA5A5]">
              {errorCount} {errorCount === 1 ? 'error' : 'errores'}
            </span>
          )}
          {errorCount === 0 && warnCount > 0 && (
            <span className="rounded bg-[#FFB800]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#FFB800]">
              {warnCount} avisos
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-lg bg-[#0B0F1A] px-2 py-1 text-[10px] font-semibold text-[#6EA8FF] hover:text-white"
          >
            {copied ? <Check className="h-3 w-3 text-[#00D68F]" /> : <Copy className="h-3 w-3" />}
            {copied ? 'Copiado' : 'Copiar'}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsOpen(false);
              handleClear();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#0B0F1A] px-2 py-1 text-[10px] font-semibold text-[#8A93A6] transition-colors hover:border-[#EF4444]/40 hover:text-[#FCA5A5]"
          >
            <Trash2 className="h-3 w-3" />
            Limpiar
          </button>
        </div>
      </div>

      {isOpen && (
        <div
          ref={listRef}
          className="max-h-64 overflow-y-auto border-t border-white/[0.06] bg-[#0B0F1A] p-2.5 font-mono text-[11px] leading-relaxed"
        >
          <div className="space-y-1">
            {logs.map((log) => {
              const time = new Date(log.timestamp).toLocaleTimeString('es-ES', {
                hour12: false,
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              });
              const colorClass =
                log.level === 'error'
                  ? 'text-[#FCA5A5]'
                  : log.level === 'warn'
                    ? 'text-[#FFB800]'
                    : 'text-[#B8C0D2]';
              return (
                <div key={log.id} className={`break-words ${colorClass}`}>
                  <span className="text-[#5F6B80]">[{time}]</span>{' '}
                  <span>{log.message}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
