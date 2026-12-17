import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { FocusNav } from './components/FocusNav';
import { SignInDialog } from './components/SignInDialog';
import { WindowBoundary } from './components/WindowBoundary';
import './globals.css';
import { applyEditorHost } from './lib/host';

applyEditorHost();

/* the window's last resort: nothing in it can leave the window blank */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WindowBoundary>
      <FocusNav />
      <App />
      <SignInDialog />
    </WindowBoundary>
  </StrictMode>);

