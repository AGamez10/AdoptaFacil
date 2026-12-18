import { Link } from 'react-router-dom';
import { LostFoundKind, LostFoundStatus, type LostFoundReportPublic } from '@adoptafacil/contracts';
import { KIND_LABELS, reportTitle, whereAndWhen } from '../model/lost-found-view';

/** Color del sello por tipo (tokens de marca, nunca colores crudos). */
export const KIND_TONE: Record<LostFoundKind, string> = {
  [LostFoundKind.Lost]: 'bg-brand-coral text-brand-navy',
  [LostFoundKind.Found]: 'bg-brand-teal text-brand-navy',
};

export interface LostFoundCardProps {
  report: LostFoundReportPublic;
}

/**
 * Tarjeta de un aviso: foto grande (es lo que la gente reconoce), sello de
 * perdido/encontrado, zona y fecha. Nunca muestra el teléfono.
 */
export function LostFoundCard({ report }: LostFoundCardProps) {
  const photo = report.photos[0];
  const reunited = report.status === LostFoundStatus.Reunited;
  return (
    <article
      data-testid="lost-found-card"
      className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm transition hover:shadow-md"
    >
      <Link to={`/perdidos/${report.id}`} className="relative block aspect-[4/3] bg-muted">
        {photo ? (
          <img
            src={photo.url}
            alt={reportTitle(report)}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <span className="flex h-full items-center justify-center text-sm text-muted-foreground">
            Sin foto
          </span>
        )}
        <span
          className={`absolute left-3 top-3 rounded-md px-2 py-0.5 text-xs font-bold uppercase tracking-wide ${
            reunited ? 'bg-brand-gold text-brand-navy' : KIND_TONE[report.kind]
          }`}
        >
          {reunited ? '¡Volvió a casa!' : KIND_LABELS[report.kind]}
        </span>
      </Link>
      <div className="flex flex-1 flex-col gap-1 p-4">
        <h3 className="text-lg font-bold leading-tight">
          <Link to={`/perdidos/${report.id}`} className="hover:underline">
            {reportTitle(report)}
          </Link>
        </h3>
        <p className="text-sm text-muted-foreground">{whereAndWhen(report)}</p>
        <p className="line-clamp-2 text-sm">{report.description}</p>
        {report.publisher.type === 'organization' && report.publisher.slug && (
          <p className="mt-auto pt-2 text-xs font-semibold text-brand-teal-dark">
            Lo tiene {report.publisher.name}
          </p>
        )}
      </div>
    </article>
  );
}
