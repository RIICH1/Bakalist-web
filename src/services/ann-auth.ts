// ANN does not expose a public authentication/login API.
// Credentials saved in Settings stay local on the device so the user can keep them
// handy and open their MyAnime profile directly in the browser.

export const ANN_LOGIN_HONEST_NOTE =
  'ANN no tiene API de login pública. Guardamos tus credenciales solo en este dispositivo para que las tengas a mano y puedas abrir tu perfil de MyAnime directamente. No sincronizamos listas automáticamente.';

export function getAnnMyAnimeUrl(username: string): string | null {
  const clean = username.trim();
  if (!clean) return null;
  return `https://www.animenewsnetwork.com/MyAnime/?user=${encodeURIComponent(clean)}`;
}
