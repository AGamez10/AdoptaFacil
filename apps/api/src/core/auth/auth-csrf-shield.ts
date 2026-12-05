import type { NextFunction, Request, Response } from 'express';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** What an HTML form (or a no-preflight fetch) can send from another site. */
const SIMPLE_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'];

/**
 * Run-7 (login CSRF): another site could POST a form to `/auth/login` with the
 * attacker's credentials and leave THEIR session in the victim's browser (the
 * refresh cookie is SameSite=None in production), then the victim confirms
 * their own address on that account. The `auth` routes only ever speak JSON,
 * which a cross-site form cannot send without a CORS preflight; and a browser
 * that says the request is cross-site is refused outright.
 */
export function authCsrfShield(req: Request, res: Response, next: NextFunction): void {
  if (!UNSAFE.has(req.method)) return next();
  if (req.get('sec-fetch-site') === 'cross-site') {
    res.status(403).json({ statusCode: 403, message: 'Solicitud de otro sitio rechazada.' });
    return;
  }
  const type = (req.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (SIMPLE_TYPES.includes(type)) {
    res.status(415).json({ statusCode: 415, message: 'Envía la solicitud como JSON.' });
    return;
  }
  next();
}
