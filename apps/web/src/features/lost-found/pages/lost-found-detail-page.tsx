import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  LOST_FOUND_FLAG_REASONS,
  LostFoundFlagReason,
  LostFoundStatus,
  type LostFoundContact,
  type LostFoundReportPublic,
} from '@adoptafacil/contracts';
import { Button, EmptyState, Skeleton, useToast } from '@adoptafacil/ui';
import { ApiError, useApiClient } from '../../../shell/api';
import { useSession } from '../../../shell/auth';
import { PublicFooter, PublicNavbar } from '../../../shell/layout';
import { getPublicLostFound } from '../api/public-lost-found';
import { AntiScamNotice } from '../components/anti-scam-notice';
import { KIND_TONE } from '../components/lost-found-card';
import { posterBlob } from '../lib/poster';
import {
  FLAG_REASON_LABELS,
  KIND_LABELS,
  SPECIES_LABELS,
  reportTitle,
  shareText,
  whatsappChatUrl,
  whatsappShareUrl,
  whereAndWhen,
} from '../model/lost-found-view';

type LoadState = 'loading' | 'ready' | 'missing' | 'error';

/**
 * `/perdidos/:id` — ficha pública de un aviso. Fotos, señas, zona y cómo
 * ayudar. El teléfono solo aparece con sesión (y queda registrado quién lo
 * vio); el aviso anti-estafa siempre está a la vista. Compartir por WhatsApp
 * o descargar el cartel no requiere cuenta: entre más se comparta, mejor.
 */
export function LostFoundDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const client = useApiClient();
  const { user } = useSession();
  const { toast } = useToast();
  const [report, setReport] = useState<LostFoundReportPublic | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [photoIndex, setPhotoIndex] = useState(0);
  const [contact, setContact] = useState<LostFoundContact | null>(null);
  const [contactError, setContactError] = useState<string | null>(null);
  const [loadingContact, setLoadingContact] = useState(false);
  const [posterBusy, setPosterBusy] = useState(false);
  const [showFlag, setShowFlag] = useState(false);
  const [flagReason, setFlagReason] = useState<LostFoundFlagReason>(LostFoundFlagReason.Scam);
  const [flagNote, setFlagNote] = useState('');
  const [flagDone, setFlagDone] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    getPublicLostFound(id, controller.signal)
      .then((found) => {
        setReport(found);
        setState(found ? 'ready' : 'missing');
      })
      .catch(() => {
        if (!controller.signal.aborted) setState('error');
      });
    return () => controller.abort();
  }, [id]);

  const pageUrl = typeof window !== 'undefined' ? `${window.location.origin}/perdidos/${id}` : '';

  const revealContact = async () => {
    setLoadingContact(true);
    setContactError(null);
    try {
      setContact(await client.request<LostFoundContact>(`/lost-found/${id}/contact`));
    } catch (error) {
      setContactError(
        error instanceof ApiError && error.status === 429
          ? 'Has visto muchos contactos seguidos. Intenta de nuevo en un rato.'
          : 'Este aviso ya no recibe contactos.',
      );
    } finally {
      setLoadingContact(false);
    }
  };

  const downloadPoster = async () => {
    if (!report) return;
    setPosterBusy(true);
    try {
      const blob = await posterBlob(report, pageUrl);
      const file = new File([blob], `aviso-${report.id.slice(0, 8)}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: shareText(report, pageUrl) });
      } else {
        const href = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = href;
        link.download = file.name;
        link.click();
        URL.revokeObjectURL(href);
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        toast({
          title: 'No se pudo crear el cartel',
          description: 'Comparte el enlace por ahora.',
        });
      }
    } finally {
      setPosterBusy(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(pageUrl);
      toast({ title: 'Enlace copiado' });
    } catch {
      toast({ title: 'No se pudo copiar', description: pageUrl });
    }
  };

  const sendFlag = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await client.request(`/lost-found/${id}/flag`, {
        method: 'POST',
        json: { reason: flagReason, ...(flagNote.trim() ? { note: flagNote.trim() } : {}) },
      });
      setFlagDone(true);
      setShowFlag(false);
    } catch (error) {
      const message =
        error instanceof ApiError && (error.status === 409 || error.status === 403)
          ? error.message
          : 'No se pudo enviar el reporte. Intenta de nuevo.';
      toast({ title: 'Reporte', description: message });
    }
  };

  const loginLink = (label: string) => (
    <Link
      to="/login"
      state={{ from: location }}
      className="inline-block rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground hover:bg-primary/90"
    >
      {label}
    </Link>
  );

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <PublicNavbar />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
        <Link to="/perdidos" className="text-sm font-semibold text-primary hover:underline">
          ← Todos los avisos
        </Link>

        {state === 'loading' && <Skeleton className="mt-4 h-96 w-full rounded-2xl" />}
        {state === 'error' && (
          <EmptyState title="No se pudo cargar" description="Inténtalo de nuevo en un momento." />
        )}
        {state === 'missing' && (
          <EmptyState
            title="Este aviso ya no está publicado"
            description="Puede que haya vencido o que quien lo publicó lo haya cerrado."
          />
        )}

        {state === 'ready' && report && (
          <article data-testid="lost-found-detail" className="mt-4 grid gap-8 lg:grid-cols-2">
            <div className="space-y-3">
              <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-muted">
                {report.photos[photoIndex] ? (
                  <img
                    src={report.photos[photoIndex].url}
                    alt={reportTitle(report)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="flex h-full items-center justify-center text-muted-foreground">
                    Sin foto
                  </span>
                )}
              </div>
              {report.photos.length > 1 && (
                <div className="flex gap-2">
                  {report.photos.map((photo, index) => (
                    <button
                      key={photo.storageRef}
                      type="button"
                      onClick={() => setPhotoIndex(index)}
                      aria-label={`Ver foto ${index + 1}`}
                      aria-pressed={index === photoIndex}
                      className={`h-20 w-20 overflow-hidden rounded-lg border-2 ${
                        index === photoIndex ? 'border-primary' : 'border-transparent'
                      }`}
                    >
                      <img src={photo.url} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-5">
              <header className="space-y-2">
                {report.status === LostFoundStatus.Reunited ? (
                  <span className="inline-block rounded-md bg-brand-gold px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-brand-navy">
                    ¡Volvió a casa!
                  </span>
                ) : (
                  <span
                    className={`inline-block rounded-md px-2 py-0.5 text-xs font-bold uppercase tracking-wide ${KIND_TONE[report.kind]}`}
                  >
                    {KIND_LABELS[report.kind]}
                  </span>
                )}
                <h1 className="text-3xl font-extrabold tracking-tight">{reportTitle(report)}</h1>
                <p className="font-semibold text-muted-foreground">{whereAndWhen(report)}</p>
              </header>

              <section>
                <h2 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">
                  Señas
                </h2>
                <p className="mt-1 whitespace-pre-line">{report.description}</p>
                <p className="mt-2 text-sm text-muted-foreground">
                  {SPECIES_LABELS[report.species]} · {report.department}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Publicado por{' '}
                  {report.publisher.type === 'organization' && report.publisher.slug ? (
                    <Link to={`/o/${report.publisher.slug}`} className="font-semibold underline">
                      {report.publisher.name}
                    </Link>
                  ) : (
                    report.publisher.name
                  )}
                </p>
              </section>

              {report.status === LostFoundStatus.Reunited ? (
                <section className="rounded-2xl bg-brand-gold/15 p-5">
                  <p className="text-lg font-bold">¡Este animal ya está en casa!</p>
                  <p className="mt-1 text-sm">
                    Gracias a todas las personas que compartieron el aviso.
                  </p>
                </section>
              ) : (
                <section className="space-y-3 rounded-2xl border border-border bg-card p-5">
                  <h2 className="text-lg font-bold">
                    {report.kind === 'lost' ? '¿Lo has visto?' : '¿Es tuyo?'}
                  </h2>
                  {!user && (
                    <>
                      <p className="text-sm text-muted-foreground">
                        Para proteger a las familias de estafas, el contacto solo se muestra a
                        personas con cuenta. Crearla es gratis.
                      </p>
                      {loginLink('Ingresa para ver el contacto')}
                    </>
                  )}
                  {user && !contact && (
                    <>
                      <p className="text-sm text-muted-foreground">
                        Quien publicó podrá saber qué cuenta vio su teléfono.
                      </p>
                      <Button type="button" onClick={revealContact} disabled={loadingContact}>
                        {loadingContact ? 'Cargando…' : 'Ver contacto'}
                      </Button>
                      {contactError && <p className="text-sm text-destructive">{contactError}</p>}
                    </>
                  )}
                  {user && contact && (
                    <div data-testid="lost-found-contact" className="space-y-2">
                      <p className="font-semibold">{contact.contactName}</p>
                      <div className="flex flex-wrap gap-2">
                        <a
                          href={`tel:${contact.contactPhone.replace(/[^\d+]/g, '')}`}
                          className="rounded-xl border-2 border-border px-4 py-2 font-semibold hover:border-primary/60"
                        >
                          Llamar al {contact.contactPhone}
                        </a>
                        <a
                          href={whatsappChatUrl(contact.contactPhone)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-xl bg-primary px-4 py-2 font-semibold text-primary-foreground hover:bg-primary/90"
                        >
                          Escribir por WhatsApp
                        </a>
                      </div>
                    </div>
                  )}
                  <AntiScamNotice />
                </section>
              )}

              <section className="space-y-2">
                <h2 className="text-lg font-bold">Ayuda a compartir</h2>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={whatsappShareUrl(shareText(report, pageUrl))}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-xl bg-primary px-4 py-2 font-semibold text-primary-foreground hover:bg-primary/90"
                  >
                    Compartir por WhatsApp
                  </a>
                  <button
                    type="button"
                    onClick={downloadPoster}
                    disabled={posterBusy}
                    className="rounded-xl border-2 border-border px-4 py-2 font-semibold hover:border-primary/60 disabled:opacity-60"
                  >
                    {posterBusy ? 'Creando cartel…' : 'Descargar cartel'}
                  </button>
                  <button
                    type="button"
                    onClick={copyLink}
                    className="rounded-xl border-2 border-border px-4 py-2 font-semibold hover:border-primary/60"
                  >
                    Copiar enlace
                  </button>
                </div>
              </section>

              <section className="border-t border-border pt-4 text-sm">
                {flagDone ? (
                  <p className="text-muted-foreground">Gracias. Revisaremos este aviso.</p>
                ) : !user ? (
                  <p className="text-muted-foreground">
                    ¿Algo no está bien?{' '}
                    <Link to="/login" state={{ from: location }} className="underline">
                      Ingresa para reportar este aviso
                    </Link>
                    .
                  </p>
                ) : !showFlag ? (
                  <button
                    type="button"
                    onClick={() => setShowFlag(true)}
                    className="font-semibold text-muted-foreground underline"
                  >
                    Reportar este aviso
                  </button>
                ) : (
                  <form onSubmit={sendFlag} className="space-y-2" aria-label="Reportar aviso">
                    <label htmlFor="flag-reason" className="block font-semibold">
                      ¿Qué pasa con este aviso?
                    </label>
                    <select
                      id="flag-reason"
                      value={flagReason}
                      onChange={(event) => setFlagReason(event.target.value as LostFoundFlagReason)}
                      className="block w-full rounded-lg border border-input bg-background px-3 py-2"
                    >
                      {LOST_FOUND_FLAG_REASONS.map((reason) => (
                        <option key={reason} value={reason}>
                          {FLAG_REASON_LABELS[reason]}
                        </option>
                      ))}
                    </select>
                    <label htmlFor="flag-note" className="block font-semibold">
                      Detalle (opcional)
                    </label>
                    <textarea
                      id="flag-note"
                      value={flagNote}
                      maxLength={300}
                      onChange={(event) => setFlagNote(event.target.value)}
                      className="block w-full rounded-lg border border-input bg-background px-3 py-2"
                      rows={2}
                    />
                    <div className="flex gap-2">
                      <Button type="submit">Enviar reporte</Button>
                      <Button type="button" variant="outline" onClick={() => setShowFlag(false)}>
                        Cancelar
                      </Button>
                    </div>
                  </form>
                )}
              </section>
            </div>
          </article>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
