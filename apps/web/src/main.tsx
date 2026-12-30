import '@gabiliz/forge-react/styles.css';
import './forge-theme.css';
import './app.css';
import { ThemeProvider } from '@gabiliz/forge-react/theme';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { App, routes } from './app.tsx';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <App router={createBrowserRouter(routes)} />
    </ThemeProvider>
  </StrictMode>,
);
