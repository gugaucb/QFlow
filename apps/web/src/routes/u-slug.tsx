import { useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { UnitLookupForm } from '../features/celular/UnitLookupForm.js';
import { useConnectionStore } from '../stores/connection-store.js';
import { consultarSenhaPorCodigo } from '../transports/publico-api.js';

export function USlugRoute() {
  const { slug = '' } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const syncFromServerNow = useConnectionStore((s) => s.syncFromServerNow);

  const handleLookup = useCallback(
    async (input: { codigo: string; codigo_verificador: string }) => {
      const normalizedSlug = slug.trim().toLowerCase();
      const res = await consultarSenhaPorCodigo(normalizedSlug, input, {
        onClockSync: syncFromServerNow,
      });
      navigate(`/s/${encodeURIComponent(res.token_publico)}`, {
        replace: true,
        state: { unidadeSlug: normalizedSlug },
      });
    },
    [slug, navigate, syncFromServerNow],
  );

  return <UnitLookupForm slug={slug} onLookup={handleLookup} />;
}
