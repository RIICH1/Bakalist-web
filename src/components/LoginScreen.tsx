import React, { useState } from 'react';
import { Loader2, LogIn, Sparkles } from 'lucide-react';
import { loginDemo, loginWithCredentials } from '../api';
import type { UserProfile } from '../types';

export function LoginScreen({
  onAuthenticated,
}: {
  onAuthenticated: (user: UserProfile) => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!username.trim() || !password.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const { user } = await loginWithCredentials(username.trim(), password);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión');
    } finally {
      setLoading(false);
    }
  }

  async function handleDemo() {
    setLoading(true);
    setError(null);
    try {
      const { user } = await loginDemo();
      onAuthenticated(user);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0B0F1A] px-6">
      <div className="w-full max-w-sm rounded-2xl border border-white/[0.06] bg-[#1A2233] p-6 shadow-2xl">
        <div className="text-center">
          <h1 className="text-3xl font-extrabold tracking-tight text-[#2D5BFF]">BakaList</h1>
          <p className="mt-1 text-xs text-[#8A93A6]">
            Tracker MangaUpdates · Modo RPG · Lector
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#8A93A6]">Usuario</label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Tu usuario de MangaUpdates"
              className="mt-1 w-full rounded-xl border border-white/10 bg-[#0B0F1A] px-3.5 py-2.5 text-sm text-white placeholder-[#5F6B80] outline-none focus:border-[#2D5BFF]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#8A93A6]">Contraseña</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="mt-1 w-full rounded-xl border border-white/10 bg-[#0B0F1A] px-3.5 py-2.5 text-sm text-white placeholder-[#5F6B80] outline-none focus:border-[#2D5BFF]"
            />
          </div>

          <button
            type="submit"
            disabled={loading || !username.trim() || !password.trim()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#2D5BFF] py-2.5 text-sm font-semibold text-white transition hover:bg-[#254CE0] disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
            Entrar
          </button>
        </form>

        <div className="mt-4 border-t border-white/[0.06] pt-4">
          <button
            type="button"
            disabled={loading}
            onClick={handleDemo}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#8B5CF6]/40 bg-[#8B5CF6]/15 py-2.5 text-sm font-semibold text-[#C4B5FD] transition hover:bg-[#8B5CF6]/25"
          >
            <Sparkles className="h-4 w-4" />
            Entrar en modo Demo (@RIICHI)
          </button>
        </div>

        {error && <p className="mt-3 text-center text-xs text-[#EF4444]">{error}</p>}
      </div>
    </div>
  );
}
