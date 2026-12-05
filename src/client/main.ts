import './ui/styles.css';
import { AuthClient } from './network/AuthClient.ts';
import { CharacterClient } from './network/CharacterClient.ts';
import { Application } from './ui/Application.ts';
import { mountApplication } from './ui/screens.ts';
import { gameplayRoute } from './ui/routes.ts';

const root = document.querySelector<HTMLElement>('#app')!;
const authenticated = import.meta.env.VITE_WS_AUTH === 'true';
const route = gameplayRoute(location.search, authenticated, import.meta.env.DEV);

const lifecycle = new AbortController();
let unmount: (() => void) | undefined;
function dispose() {
  lifecycle.abort();
  unmount?.();
  unmount = undefined;
}
window.addEventListener('pagehide', event => {
  if (!event.persisted) dispose();
}, { signal: lifecycle.signal });
import.meta.hot?.dispose(dispose);

if (route) {
  void import('./gameplay.ts').then(({ mountGameplay }) => {
    if (!lifecycle.signal.aborted) unmount = mountGameplay(route, root);
  }).catch(() => {
    if (lifecycle.signal.aborted) return;
    root.textContent = 'Không thể tải chế độ chơi. Hãy tải lại trang.';
    const back = document.createElement('a');
    back.href = location.pathname;
    back.textContent = 'Về trang chính';
    root.append(' ', back);
  });
} else {
  const auth = authenticated ? new AuthClient() : undefined;
  const application = new Application(auth, auth && new CharacterClient(auth));
  unmount = mountApplication(root, application, import.meta.env.DEV);
  void application.start();
}
