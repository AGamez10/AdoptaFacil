import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApiClient } from '../../../shell/api/api-context';
import { useSession } from '../../../shell/auth';

/**
 * Auditoría run-final M5: aviso discreto mientras el correo de la cuenta no
 * esté confirmado (sin confirmar, no recibe los anuncios de las
 * organizaciones). Si `/auth/me` no responde, no muestra nada.
 */
export function VerifyEmailNotice() {
  const client = useApiClient();
  const { isAuthenticated } = useSession();
  const [unverified, setUnverified] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) return;
    let alive = true;
    client
      .request<{ emailVerified?: boolean }>('/auth/me')
      .then((me) => {
        if (alive) setUnverified(me?.emailVerified === false);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client, isAuthenticated]);

  if (!unverified) return null;
  return (
    <div role="status" className="border-b border-border bg-muted px-4 py-2 text-sm">
      Confirma tu correo para recibir avisos de las organizaciones.{' '}
      <Link to="/verificar-correo" className="font-medium text-primary hover:underline">
        Confirmar ahora
      </Link>
    </div>
  );
}
