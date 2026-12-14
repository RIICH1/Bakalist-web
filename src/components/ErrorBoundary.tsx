import React from 'react';
import { AlertTriangle, Home, RefreshCw } from 'lucide-react';
import { useAppStore } from '../store/appStore';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Error inesperado al renderizar la pantalla.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[Crash]', error, info.componentStack);
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleResetHome = () => {
    try {
      useAppStore.getState().resetNavigationState();
    } catch {
      // Ignore store reset errors
    }
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#0B0F1A] p-4 text-white">
          <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#1A2233] p-6 text-center shadow-2xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#EF4444]/15 text-[#F87171]">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h1 className="mt-4 text-lg font-bold text-white">Algo salió mal</h1>
            <p className="mt-2 text-xs leading-relaxed text-[#8A93A6]">
              La pantalla encontró un error inesperado y se detuvo para evitar un bloqueo completo.
            </p>
            {this.state.errorMessage && (
              <p className="mt-3 rounded-lg border border-white/[0.06] bg-[#0B0F1A] px-3 py-2 text-[11px] break-words text-[#FCA5A5]">
                {this.state.errorMessage}
              </p>
            )}
            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#2D5BFF] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#254CE0]"
              >
                <RefreshCw className="h-4 w-4" />
                Reintentar
              </button>
              <button
                type="button"
                onClick={this.handleResetHome}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#0B0F1A] px-4 py-2.5 text-xs font-semibold text-[#C7D0E0] transition hover:text-white"
              >
                <Home className="h-4 w-4" />
                Volver al inicio
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
