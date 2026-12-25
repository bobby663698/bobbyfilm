import './page.css';
import { installBridge } from './bridge';

/* the bridge must be on the page before the chat's modules read it (app-bridge.ts reads window.bobbyfilmDesktop as it loads) */
installBridge();

void (async () => {
  const { mountChat } = await import('../src/mount');
  await mountChat(document.getElementById('bf-chat')!);
})();
