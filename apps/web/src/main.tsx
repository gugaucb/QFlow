import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './styles/tokens.css';
import { AppRoutes } from './App.js';
import { getAppBasePath } from './lib/app-base.js';

const rootElement = document.getElementById('root');
const basename = getAppBasePath();
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <BrowserRouter {...(basename ? { basename } : {})}>
        <AppRoutes />
      </BrowserRouter>
    </StrictMode>,
  );
}
