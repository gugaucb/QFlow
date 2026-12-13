import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ConvitesRoute } from './routes/convites.js';
import { LoginRoute } from './routes/login.js';
import { ParearRoute } from './routes/parear.js';
import { SurfaceShell } from './routes/surface-shells.js';

const LazyDemoRoute = lazy(() => import('./routes/demo.js'));

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="/parear" element={<ParearRoute />} />
      <Route path="/login" element={<LoginRoute />} />
      <Route path="/convites/:token" element={<ConvitesRoute />} />

      <Route
        path="/totem"
        element={
          <SurfaceShell
            surface="totem"
            title="Totem de autoatendimento"
            description="Escolha sua fila para retirar sua senha."
          />
        }
      />
      <Route
        path="/s/:token"
        element={
          <SurfaceShell
            surface="celular"
            title="Meu acompanhamento"
            description="Acompanhe a posição da sua senha em tempo real."
          />
        }
      />
      <Route
        path="/u/:slug"
        element={
          <SurfaceShell
            surface="celular"
            title="Consultar senha"
            description="Informe sua senha e código verificador para acompanhar o atendimento."
          />
        }
      />
      <Route
        path="/mesa"
        element={
          <SurfaceShell
            surface="mesa"
            title="Painel da mesa"
            description="Operação da mesa de atendimento."
          />
        }
      />
      <Route
        path="/tv"
        element={
          <SurfaceShell
            surface="tv"
            title="TV de salão"
            description="Painel público de chamadas."
          />
        }
      />
      <Route
        path="/noc"
        element={
          <SurfaceShell
            surface="noc"
            title="NOC gerencial"
            description="Monitoramento operacional em tempo real da Unidade."
          />
        }
      />
      <Route
        path="/admin"
        element={
          <SurfaceShell
            surface="admin"
            title="Painel administrativo"
            description="Gestão operacional, filas, mesas e dispositivos da Unidade."
          />
        }
      />
      <Route
        path="/org"
        element={
          <SurfaceShell
            surface="admin"
            title="Organização"
            description="Visão consolidada das Unidades e usuários."
          />
        }
      />
      <Route
        path="/platform"
        element={
          <SurfaceShell
            surface="admin"
            title="Plataforma QFlow"
            description="Provisionamento de Organizações e convites."
          />
        }
      />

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
