import './zod-jitless.ts';
import { createRoot } from 'react-dom/client';
import { Router } from 'wouter';
import { App } from './app.tsx';
import { loadFonts } from './fonts.ts';

loadFonts();

const root = document.getElementById('root');
if (root === null) throw new Error('#root is missing from index.html');
createRoot(root).render(
  <Router base="/ui">
    <App />
  </Router>,
);
