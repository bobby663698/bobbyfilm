/** Settings and the real model picker share a native bridge fixture; no inference is sent. */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { AgentsSection } from '../../../packages/bobbyfilm/editor/ui/src/components/settings/AgentsSection';
import { ModelPopover } from '../chat/src/components/ModelPopover';
import { setLanguage } from '../chat/src/i18n';
import '../shell/shell.css';
import '../chat/src/chat.css';

setLanguage(localStorage.getItem('bobbyfilm.language') ?? 'en');
createRoot(document.getElementById('root')!).render(
  <div style={{ padding: 24, maxWidth: 900 }}>
    <AgentsSection />
    <div className="bf-chat mt-6" data-model-picker><ModelPopover agent="bobbyfilm" /></div>
    <div id="bf-chat-layer" className="bf-chat" />
  </div>,
);
