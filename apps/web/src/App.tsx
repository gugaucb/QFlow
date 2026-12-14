import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AdminRoute } from './routes/admin.js';
import { ConvitesRoute } from './routes/convites.js';
import { LoginRoute } from './routes/login.js';
import { MesaRoute } from './routes/mesa.js';
import { NocRoute } from './routes/noc.js';
import { OrgRoute } from './routes/org.js';
import { ParearRoute } from './routes/parear.js';
import { PlatformRoute } from './routes/platform.js';
import { STokenRoute } from './routes/s-token.js';
import { TotemRoute } from './routes/totem.js';
import { TvRoute } from './routes/tv.js';
import { USlugRoute } from './routes/u-slug.js';

const LazyDemoRoute = lazy(() => import('./routes/demo.js'));

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="/parear" element={<ParearRoute />} />
      <Route path="/login" element={<LoginRoute />} />
      <Route path="/convites/:token" element={<ConvitesRoute />} />

      <Route path="/totem" element={<TotemRoute />} />
      <Route path="/s/:token" element={<STokenRoute />} />
      <Route path="/u/:slug" element={<USlugRoute />} />
      <Route path="/mesa" element={<MesaRoute />} />
      <Route path="/tv" element={<TvRoute />} />
      <Route path="/noc" element={<NocRoute />} />
      <Route path="/admin" element={<AdminRoute />} />
      <Route path="/org" element={<OrgRoute />} />
      <Route path="/platform" element={<PlatformRoute />} />

      <Route
        path="/demo"
        element={
          <Suspense
            fallback={
              <div className="min-h-screen bg-[var(--qf-bg)] p-8 text-[var(--qf-ink)]">
                Carregando modo demonstração...
              </div>
            }
          >
            <LazyDemoRoute />
          </Suspense>
        }
      />

      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}
