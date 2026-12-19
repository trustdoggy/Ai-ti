import { boot } from './app.js';

boot().catch((err) => {
  // Keep the page usable even if boot fails: show the error on screen.
  console.error(err);
  const pre = document.createElement('pre');
  pre.style.cssText = 'margin:24px auto;max-width:900px;padding:16px;border-radius:12px;background:#fbe9e7;color:#741414;white-space:pre-wrap;';
  pre.textContent = `Handnote could not start: ${err?.message || err}`;
  document.body.appendChild(pre);
});
