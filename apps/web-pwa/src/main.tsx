import React from 'react';
import ReactDOM from 'react-dom/client';
import { MeetingApp } from '@meeting-ast/ui';
import './index.css';

// Register offline + COOP/COEP Service Worker for PWA & SharedArrayBuffer support
if ('serviceWorker' in navigator && !window.meetingDesktop?.isElectron) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./coep-sw.js').catch((err) => {
      console.warn('Service Worker registration skipped:', err);
    });
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MeetingApp modelsBaseUrl="./models" wasmBaseUrl="./wasm" />
  </React.StrictMode>
);
