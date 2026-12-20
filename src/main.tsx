import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { queryClient } from './lib/queryClient';
import { registerSW } from 'virtual:pwa-register';
import { initMalDeepLinkListener } from './services/mal-auth';
import './index.css';

initMalDeepLinkListener();

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    window.dispatchEvent(new CustomEvent('bakalist-sw-update'));
  },
  onOfflineReady() {
    console.log('[PWA] App lista para uso offline');
  },
});

window.addEventListener('bakalist-sw-apply', () => {
  void updateSW(true);
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
