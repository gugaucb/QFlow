import { useEffect, useMemo, useState } from 'react';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import { CelularView } from '../features/celular/CelularView.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { ApiRealtimeTransport } from '../transports/api-realtime-transport.js';
import { buscarSenhaPublica } from '../transports/publico-api.js';
import { ApiTransportError } from '../transports/transport-error.js';

interface STokenLocationState {
  organizacaoNome?: string;
  organizacaoSlug?: string;
  unidadeNome?: string;
  unidadeSlug?: string;
  unidadeLocale?: string | null;
}

export function STokenRoute() {
  const { token = '' } = useParams<{ token: string }>();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const routeState = (location.state as STokenLocationState | null) ?? null;
  const urlLangHint = searchParams.get('lang');

  const setConnectionStatus = useConnectionStore((s) => s.setStatus);
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const [organizacaoNome, setOrganizacaoNome] = useState<string | undefined>(
    routeState?.organizacaoNome,
  );
  const [organizacaoSlug, setOrganizacaoSlug] = useState<string | undefined>(
    routeState?.organizacaoSlug,
  );
  const [unidadeNome, setUnidadeNome] = useState<string | undefined>(
    routeState?.unidadeNome,
  );
  const [unidadeSlug, setUnidadeSlug] = useState<string | undefined>(
    routeState?.unidadeSlug,
  );
  const [unidadeLocale, setUnidadeLocale] = useState<string | null>(
    routeState?.unidadeLocale ?? null,
  );
  const [initialExpiredMotivo, setInitialExpiredMotivo] = useState<
    'expirado' | null
  >(null);

  const transport = useMemo(
    () =>
      new ApiRealtimeTransport({
        onStatusChange: (status) => setConnectionStatus(status),
        onClockSync: (_offset, serverNow) => syncFromServerNow(serverNow),
      }),
    [setConnectionStatus, syncFromServerNow],
  );

  useEffect(() => {
    return () => {
      transport.dispose();
    };
  }, [transport]);

  useEffect(() => {
    if (!token) {
      setInitialExpiredMotivo('expirado');
      return;
    }

    let cancelled = false;
    setInitialExpiredMotivo(null);

    void buscarSenhaPublica(token, { onClockSync: syncFromServerNow })
      .then((res) => {
        if (!cancelled) {
          setOrganizacaoNome(res.organizacao_nome);
          setOrganizacaoSlug(res.organizacao_slug);
          setUnidadeNome(res.unidade_nome);
          setUnidadeSlug(res.unidade_slug);
          if ('unidade_locale' in res && typeof res.unidade_locale === 'string') {
            setUnidadeLocale(res.unidade_locale);
          }
        }
      })
      .catch((err) => {
        if (
          !cancelled &&
          err instanceof ApiTransportError &&
          (err.code === 'TOKEN_EXPIRED' || err.status === 410)
        ) {
          setInitialExpiredMotivo('expirado');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token, syncFromServerNow]);

  return (
    <CelularView
      transport={transport}
      token={token}
      isRoot
      {...(organizacaoNome ? { organizacaoNome } : {})}
      {...(organizacaoSlug ? { organizacaoSlug } : {})}
      {...(unidadeNome ? { unidadeNome } : {})}
      {...(unidadeSlug ? { unidadeSlug } : {})}
      unidadeLocale={unidadeLocale}
      urlLangHint={urlLangHint}
      initialExpiredMotivo={initialExpiredMotivo}
    />
  );
}
