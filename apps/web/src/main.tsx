import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './styles/tokens.css';
import { AppRoutes } from './App.js';
import { I18nProvider } from './i18n/index.js';
import { getAppBasePath } from './lib/app-base.js';

const rootElement = document.getElementById('root');
const basename = getAppBasePath();
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <I18nProvider>
        <BrowserRouter {...(basename ? { basename } : {})}>
          <AppRoutes />
        </BrowserRouter>
      </I18nProvider>
    </StrictMode>,
  );
}
