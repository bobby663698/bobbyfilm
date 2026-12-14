/**
 * The app's window: Editor's editor, as the open-source Editor is (its App, unchanged), and the chat in the column
 * Editor leaves for it (lib/host.ts `panel`). One page, one theme, one layer of dialogs over both.
 */
import { host } from './bridge';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from 'bobbyfilm/editor-ui/App.tsx';
import { FocusNav } from 'bobbyfilm/editor-ui/components/FocusNav.tsx';
import { SignInDialog } from 'bobbyfilm/editor-ui/components/SignInDialog.tsx';
import { applyEditorHost } from 'bobbyfilm/editor-ui/lib/host.ts';
import { mountChat } from '../chat/src/mount';
import { CanvasModelPicker, canvasWritingModel } from '../chat/src/components/ModelPopover';
import './shell.css';
import '../chat/src/chat.css';

host.canvasWriting = { Picker: CanvasModelPicker, selection: canvasWritingModel };
applyEditorHost();
createRoot(document.getElementById('root')!).render(<StrictMode><FocusNav /><App /><SignInDialog /></StrictMode>);
void mountChat(document.getElementById('bf-chat')!);
