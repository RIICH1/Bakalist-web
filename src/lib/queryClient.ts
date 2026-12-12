import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30 * 60 * 1000, // 30 minutos antes de considerar datos obsoletos
      gcTime: 24 * 60 * 60 * 1000, // 24 horas en caché en memoria
      refetchOnWindowFocus: false, // Crítico: nunca recargar al volver desde otra app
      refetchOnReconnect: false,
      refetchOnMount: false,
      retry: 1,
    },
  },
});
