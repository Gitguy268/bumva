import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/800.css';
import '@fontsource/anton/400.css';
import '@fontsource/bebas-neue/400.css';
import '@fontsource/playfair-display/700.css';
import '@fontsource/playfair-display/700-italic.css';
import '@fontsource/caveat/700.css';
import '@fontsource/jetbrains-mono/500.css';
import { createRoot } from 'react-dom/client';
import { clearRasterCache } from './engine/raster.ts';
import { App } from './ui/App.tsx';
import { installApi } from './ui/api.ts';
import { boot, player } from './ui/app.ts';
import './ui/styles.css';

installApi();
createRoot(document.getElementById('root')!).render(<App />);

void boot().then(async () => {
  // Titles drawn before the web fonts arrived must be drawn again.
  await Promise.allSettled([...document.fonts].map((font) => font.load()));
  clearRasterCache();
  await player.refresh();
});

// Offline copy for the hosted site only; a worker on localhost would hijack the port for other apps.
if (import.meta.env.PROD && location.protocol === 'https:' && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('./sw.js');
}
