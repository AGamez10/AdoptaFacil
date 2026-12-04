import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@adoptafacil/ui';
import { useApiClient } from '../../../shell/api/api-context';
import { useSession } from '../../../shell/auth';
import { AuthLayout } from '../components/auth-layout';
import { FormAlert } from '../components/form-alert';

type State = 'idle' | 'confirming' | 'confirmed' | 'invalid' | 'sending' | 'sent' | 'already';

/**
 * Auditoría run-final M5: confirma que la persona controla el correo de su
 * cuenta. Llega desde el enlace del correo (`/verificar-correo?token=…`, de un
 * solo uso). Sin token y con sesión, ofrece enviar un enlace nuevo. Solo un
 * correo verificado recibe los anuncios de las organizaciones.
 */
export function VerifyEmailPage() {
  const client = useApiClient();
  const { isAuthenticated } = useSession();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [state, setState] = useState<State>(token ? 'confirming' : 'idle');
  const started = useRef(false);

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    client
      .request('/auth/email-verification/confirm', { method: 'POST', json: { token } })
      .then(() => setState('confirmed'))
      .catch(() => setState('invalid'));
  }, [client, token]);

  const resend = async () => {
    setState('sending');
    try {
      const res = await client.request<{ alreadyVerified: boolean }>('/auth/email-verification', {
        method: 'POST',
      });
      setState(res.alreadyVerified ? 'already' : 'sent');
    } catch {
      setState('invalid');
    }
  };

  return (
    <AuthLayout
      title="Confirma tu correo"
      description="Así sabemos que este correo es tuyo."
      footer={
        <p>
          <Link to="/" className="font-medium text-primary hover:underline">
            Ir al inicio
          </Link>
        </p>
      }
    >
      {state === 'confirming' && <p>Confirmando tu correo…</p>}
      {state === 'confirmed' && (
        <FormAlert variant="success">Listo: tu correo quedó confirmado.</FormAlert>
      )}
      {state === 'already' && (
        <FormAlert variant="success">Tu correo ya estaba confirmado.</FormAlert>
      )}
      {state === 'sent' && (
        <FormAlert variant="success">
          Te enviamos un enlace nuevo. Ábrelo desde tu correo (caduca en 48 horas).
        </FormAlert>
      )}
      {state === 'invalid' && (
        <FormAlert>
          El enlace no es válido o expiró.
          {isAuthenticated
            ? ' Pide uno nuevo con el botón.'
            : ' Inicia sesión para pedir uno nuevo.'}
        </FormAlert>
      )}
      {isAuthenticated && (state === 'idle' || state === 'invalid' || state === 'sending') && (
        <Button type="button" onClick={() => void resend()} disabled={state === 'sending'}>
          Enviarme un enlace de confirmación
        </Button>
      )}
      {!isAuthenticated && state === 'idle' && (
        <p>
          <Link to="/login" className="font-medium text-primary hover:underline">
            Inicia sesión
          </Link>{' '}
          para pedir un enlace de confirmación.
        </p>
      )}
    </AuthLayout>
  );
}
