export type GameplayRoute = 'offline' | 'guest' | 'characterDev';

export function gameplayRoute(search: string, authenticated: boolean, development: boolean): GameplayRoute | undefined {
  const query = new URLSearchParams(search);
  if (query.get('mode') === 'offline') return 'offline';
  if (!authenticated && query.get('mode') === 'guest') return 'guest';
  if (authenticated && development && query.has('characterDev')) return 'characterDev';
}
