import { Link, useParams } from 'react-router-dom';
import { EmptyState } from '@adoptafacil/ui';
import { useSeo } from '../../../seo/seo';
import { PublicFooter, PublicNavbar } from '../../../shell/layout';
import { LegalMarkdown } from '../components/legal-markdown';
import { getLegalContent } from '../model/legal-content';
import { legalPath } from '../model/legal-path';

/**
 * Página pública de un documento legal: `/legal/:slug` muestra solo la versión
 * vigente (la aprobada). Las versiones anteriores no se listan; siguen
 * disponibles únicamente por enlace directo `/legal/:slug/:version` (correos
 * de aceptación y "Mis autorizaciones"), para releer exactamente lo que cada
 * persona aceptó. Sin sesión.
 */
export function LegalDocumentPage() {
  const { slug = '', version } = useParams();
  const content = getLegalContent(slug, version);
  // Una versión anterior no se indexa y apunta a la vigente como canónica.
  useSeo({
    title: content?.descriptor.title ?? 'Documento legal',
    path: legalPath(slug),
    noindex: !content || !content.isCurrent,
  });

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <PublicNavbar />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6">
        {content ? (
          <article className="space-y-6">
            <p className="text-xs text-muted-foreground">
              <Link to="/legal" className="underline underline-offset-2">
                Legal
              </Link>{' '}
              · Versión {content.version}
              {content.isCurrent ? ' (vigente)' : ''}
            </p>
            {!content.isCurrent && (
              <p role="note" className="rounded-md border border-border bg-muted p-3 text-sm">
                Esta versión ya no está vigente; se conserva solo como registro de lo que se aceptó.{' '}
                <Link to={legalPath(slug)} className="underline underline-offset-2">
                  Ver la versión vigente
                </Link>
                .
              </p>
            )}
            <LegalMarkdown markdown={content.markdown} />
          </article>
        ) : (
          <EmptyState
            title="Documento no encontrado"
            description="Revisa la lista de documentos legales de AdoptaFácil."
          />
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
