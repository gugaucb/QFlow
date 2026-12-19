import { Suspense, lazy, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AdminRoute, CanonicalAdminRoute } from './routes/admin.js';
import { ConvitesRoute } from './routes/convites.js';
import { LoginRoute } from './routes/login.js';
import { CanonicalMesaRoute, MesaRoute } from './routes/mesa.js';
import { CanonicalNocRoute, NocRoute } from './routes/noc.js';
import { OrgScopeLayout } from './routes/OrgScopeLayout.js';
import { CanonicalOrgRoute, OrgRoute } from './routes/org.js';
import { ParearRoute } from './routes/parear.js';
import { PlatformRoute } from './routes/platform.js';
import { STokenRoute } from './routes/s-token.js';
import { UnitUnavailableScreen } from './routes/ScopeFallbackScreens.js';
import { CanonicalTotemRoute, TotemRoute } from './routes/totem.js';
import { CanonicalTvRoute, TvRoute } from './routes/tv.js';
import { UnitScopeLayout } from './routes/UnitScopeLayout.js';
import { CanonicalPublicLookupRoute, USlugRoute } from './routes/u-slug.js';

const LazyDemoRoute = lazy(() => import('./routes/demo.js'));

export interface AppRoutesProps {
  /** Extra `<Route>` elements supplied by a private edition (e.g. billing screens). */
  readonly extraRoutes?: ReactNode;
}

export function AppRoutes({ extraRoutes }: AppRoutesProps = {}) {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="/parear" element={<ParearRoute />} />
      <Route path="/login" element={<LoginRoute />} />
      <Route path="/convites/:token" element={<ConvitesRoute />} />

      <Route path="/o/:orgSlug" element={<OrgScopeLayout />}>
        <Route path="org" element={<CanonicalOrgRoute />} />
        <Route path="u/:unitSlug" element={<UnitScopeLayout />}>
          <Route index element={<CanonicalPublicLookupRoute />} />
          <Route path="tv" element={<CanonicalTvRoute />} />
          <Route path="totem" element={<CanonicalTotemRoute />} />
          <Route path="mesa" element={<CanonicalMesaRoute />} />
          <Route path="noc" element={<CanonicalNocRoute />} />
          <Route path="admin" element={<CanonicalAdminRoute />} />
          <Route path="*" element={<UnitUnavailableScreen />} />
        </Route>
        <Route path="*" element={<UnitUnavailableScreen />} />
      </Route>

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

      {extraRoutes}
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}
