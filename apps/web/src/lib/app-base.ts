/// <reference types="vite/client" />

function normalizeBasePath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '/' || trimmed === './' || trimmed === '.') {
    return '';
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.replace(/\/+$/, '');
}

/**
 * Returns the deployed SPA base path without trailing slash (`''` for `/`, `/app` for `/app/`).
 *
 * Priority:
 * 1. `<base data-qflow-base href="/app/">` injected by the API static handler (any mount prefix).
 * 2. `import.meta.env.BASE_URL` for explicit `VITE_APP_BASE` builds or dev server.
 */
export function getAppBasePath(): string {
  if (typeof document !== 'undefined') {
    const baseElement = document.querySelector('base[data-qflow-base]');
    const href = baseElement?.getAttribute('href');
    if (href) {
      try {
        const reference = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
        return normalizeBasePath(new URL(href, reference).pathname);
      } catch {
        // fall through to build-time base
      }
    }
  }

  const raw = import.meta.env.BASE_URL;
  return typeof raw === 'string' ? normalizeBasePath(raw) : '';
}

/** Prefixes an app-absolute path (e.g. `/login`) with the SPA base path when non-root. */
export function withAppBase(path: string): string {
  const base = getAppBasePath();
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return base ? `${base}${normalized}` : normalized;
}
