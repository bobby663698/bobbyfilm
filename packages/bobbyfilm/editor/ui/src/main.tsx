import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { FocusNav } from './components/FocusNav';
import { SignInDialog } from './components/SignInDialog';
import './globals.css';
import { applyEditorHost } from './lib/host';

applyEditorHost();

createRoot(document.getElementById('root')!).render(<StrictMode><FocusNav /><App /><SignInDialog /></StrictMode>);
