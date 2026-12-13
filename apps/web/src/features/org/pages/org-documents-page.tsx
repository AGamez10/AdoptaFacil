import { Fragment, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  DocumentStatus,
  DocumentType,
  FormalizationState,
  Role,
  type DocumentPrefill,
  type FormalizationStatus,
  type Organization,
  type OrganizationDocument,
  type UploadOrganizationDocumentFileResult,
  type VerificationLevel,
} from '@adoptafacil/contracts';
import {
  Badge,
  type BadgeProps,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Skeleton,
  useToast,
} from '@adoptafacil/ui';
import { PageContainer, PageHeader } from '../../_layout';
import { useApiClient } from '../../../shell/api';
import { useSession } from '../../../shell/auth';
import { MissingDocumentHelp } from '../../guide/components/missing-document-help';
import { OnboardingHelpCard } from '../../guide/components/onboarding-help-card';
import { DocumentTypeIcon, UploadCloudIcon } from '../components/document-icons';
import { TextField } from '../components/profile-fields';
import { PrivateFileViewer } from '../../../lib/private-file-viewer';
import { DOCUMENT_ACCEPT, LEGAL_DOCUMENT_MAX_FILE_MB, validateUpload } from '../lib/storage';
import styles from './org-documents-page.module.scss';
import { dateBounds, dateError } from '../../../lib/date-rules';

const DOC_TYPES = Object.values(DocumentType) as DocumentType[];

/** Documentos de los que se pueden leer NIT y razón social para el perfil. */
const PREFILL_TYPES: readonly DocumentType[] = [
  DocumentType.Rut,
  DocumentType.ExistenceRepresentationCertificate,
];

const TYPE_LABELS: Record<DocumentType, string> = {
  [DocumentType.ExistenceRepresentationCertificate]:
    'Certificado de existencia y representación legal',
  [DocumentType.Rut]: 'RUT',
  [DocumentType.LegalRepresentativeId]: 'Documento del representante legal',
  [DocumentType.Other]: 'Otro documento',
};

const STATUS_LABELS: Record<DocumentStatus, string> = {
  [DocumentStatus.Pending]: 'Pendiente',
  [DocumentStatus.UnderReview]: 'En revisión',
  [DocumentStatus.Observed]: 'Observado',
  [DocumentStatus.Approved]: 'Aprobado',
  [DocumentStatus.Rejected]: 'Rechazado',
  [DocumentStatus.Expired]: 'Vencido',
};

// FSD v3.5 Sección A.3: OBSERVADO comunica "corregible, casi listo" (amarillo)
// — DISTINTO de RECHAZADO, "empieza de nuevo" (rojo). Compartir el mismo tono
// pierde la señal de si hay que editar o reemplazar por completo.
const STATUS_BADGE_VARIANT: Record<DocumentStatus, BadgeProps['variant']> = {
  [DocumentStatus.Pending]: 'warning',
  [DocumentStatus.UnderReview]: 'warning',
  [DocumentStatus.Observed]: 'warning',
  [DocumentStatus.Approved]: 'success',
  [DocumentStatus.Rejected]: 'destructive',
  [DocumentStatus.Expired]: 'destructive',
};

/** Prefijo del motivo por estado (FSD A.3) — el motivo siempre visible en el
 *  cuerpo de la tarjeta, nunca oculto tras un clic. */
const STATUS_NOTE_PREFIX: Partial<Record<DocumentStatus, string>> = {
  [DocumentStatus.Observed]: 'Necesita corrección',
  [DocumentStatus.Rejected]: 'Rechazado — no es válido para este requisito',
};

const STATUS_NOTE_CLASS: Partial<Record<DocumentStatus, string>> = {
  [DocumentStatus.Observed]: 'doc-card__note--warning',
};

/** Acción disponible por estado (FSD A.3): "Subsanar" (corregir lo mismo) es
 *  un verbo distinto de "Cargar documento nuevo" (empezar de cero) — la
 *  organización necesita saber cuál de los dos está haciendo. */
const UPDATE_BUTTON_LABEL: Record<DocumentStatus, string> = {
  [DocumentStatus.Pending]: 'Actualizar',
  [DocumentStatus.UnderReview]: 'Actualizar',
  [DocumentStatus.Observed]: 'Subsanar',
  [DocumentStatus.Approved]: 'Actualizar',
  [DocumentStatus.Rejected]: 'Cargar documento nuevo',
  [DocumentStatus.Expired]: 'Cargar documento nuevo',
};

/** Card border/background per status — dashed+muted for "sin subir" is handled
 *  separately (no document yet). */
const STATUS_CARD_CLASSES: Record<DocumentStatus, string> = {
  [DocumentStatus.Pending]: styles['doc-card--pending'],
  [DocumentStatus.UnderReview]: styles['doc-card--under_review'],
  [DocumentStatus.Observed]: styles['doc-card--observed'],
  [DocumentStatus.Approved]: styles['doc-card--approved'],
  [DocumentStatus.Rejected]: styles['doc-card--rejected'],
  [DocumentStatus.Expired]: styles['doc-card--expired'],
};

/** Formatea un instante UTC en hora de Colombia para la UI. */
function formatCO(iso?: string): string {
  return iso ? new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota' }) : '—';
}

/**
 * Informal y En proceso (rescatista u hogar de paso): la "cédula del
 * representante legal" es la de la PERSONA RESPONSABLE, y es lo que activa las
 * donaciones en línea (decisión del dueño, 2026-12-12). Se nombra así y va
 * primero, con su propio paso guiado.
 */
const RESPONSIBLE_ID_LABEL = 'Cédula de la persona responsable';

function isNotFormalized(state: FormalizationState | null): boolean {
  return state === FormalizationState.Informal || state === FormalizationState.EnProceso;
}

/** Lo que falta con la cédula del responsable para activar donaciones. */
function responsibleIdStep(
  doc: OrganizationDocument | undefined,
): 'upload' | 'fix' | 'in_review' | 'done' {
  if (!doc) return 'upload';
  switch (doc.status) {
    case DocumentStatus.Approved:
      return 'done';
    case DocumentStatus.Pending:
    case DocumentStatus.UnderReview:
      return 'in_review';
    default:
      return 'fix';
  }
}

/** The first REAL document type still blocking the next verification level —
 *  `blockedBy` can also contain a `formalization:<state>` sentinel (a
 *  non-document gate, see `verification.ts`), which this filters out. `undefined`
 *  when nothing is blocking (topped out) or the only blocker is formalization. */
function nextRequiredDocumentType(blockedBy: string[] | undefined): DocumentType | undefined {
  return blockedBy?.find((t): t is DocumentType => t in TYPE_LABELS);
}

/** The current (highest-version) document per type, or `undefined` when a type
 *  has never been uploaded. Older versions stay in `documents` (history) but are
 *  not the card's representative. */
function latestByType(
  documents: OrganizationDocument[],
): Partial<Record<DocumentType, OrganizationDocument>> {
  const latest: Partial<Record<DocumentType, OrganizationDocument>> = {};
  for (const doc of documents) {
    const current = latest[doc.type];
    if (!current || doc.version > current.version) {
      latest[doc.type] = doc;
    }
  }
  return latest;
}

/** `/organizacion/documentos` — gestión documental (RF03). Owner/Administrator
 *  suben/renuevan; Owner/Administrator/ReadOnlyAuditor consultan. El vencimiento
 *  se refleja en el estado (Vencido) y en el nivel de verificación.
 *
 *  Pulido UX (T-D04): grid de tarjetas por tipo de documento (una por cada
 *  `DocumentType`) con estado visual, en vez de un dropdown genérico + lista
 *  plana. La subida sigue exactamente el mismo endpoint/flujo de antes — solo
 *  cambia cómo se elige el tipo (preseleccionado por la tarjeta en la que se
 *  hace clic) y dónde vive el formulario (un diálogo). */
export function OrgDocumentsPage() {
  const client = useApiClient();
  const { hasRole } = useSession();
  const canManage = hasRole(Role.Owner) || hasRole(Role.Administrator);
  const { toast } = useToast();

  const [documents, setDocuments] = useState<OrganizationDocument[]>([]);
  const [verification, setVerification] = useState<VerificationLevel | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploadType, setUploadType] = useState<DocumentType | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [expiresAt, setExpiresAt] = useState('');
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState<OrganizationDocument | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [prefill, setPrefill] = useState<DocumentPrefill | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [formalState, setFormalState] = useState<FormalizationState | null>(null);

  const load = async (): Promise<void> => {
    const [docs, level] = await Promise.all([
      client.request<OrganizationDocument[]>('/org/documents'),
      client.request<VerificationLevel>('/org/documents/verification'),
    ]);
    setDocuments(docs);
    setVerification(level);
  };

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [docs, level] = await Promise.all([
          client.request<OrganizationDocument[]>('/org/documents'),
          client.request<VerificationLevel>('/org/documents/verification'),
        ]);
        if (active) {
          setDocuments(docs);
          setVerification(level);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [client]);

  // Estado formal: solo cambia cómo se nombra y se guía la cédula. Si no se
  // puede leer, la página se ve como antes.
  useEffect(() => {
    let active = true;
    client
      .request<FormalizationStatus>('/org/formalization')
      .then((status) => active && setFormalState(status?.state ?? null))
      .catch(() => active && setFormalState(null));
    return () => {
      active = false;
    };
  }, [client]);

  // Enlace directo desde Formalización y los avisos: `?subir=rut` abre la
  // subida de ese documento en cuanto carga la página.
  const requestedType = searchParams.get('subir');
  useEffect(() => {
    if (!requestedType || loading) return;
    if (canManage && (DOC_TYPES as string[]).includes(requestedType)) {
      setUploadType(requestedType as DocumentType);
    }
    setSearchParams(
      (params) => {
        params.delete('subir');
        return params;
      },
      { replace: true },
    );
  }, [requestedType, loading, canManage, setSearchParams]);

  const openUpload = (type: DocumentType): void => {
    setUploadType(type);
    setFile(null);
    setExpiresAt('');
  };

  const closeUpload = (): void => {
    setUploadType(null);
    setFile(null);
    setExpiresAt('');
  };

  const submit = async (): Promise<void> => {
    if (!uploadType) return;
    if (!file) {
      toast({
        title: 'Archivo requerido',
        description: 'Selecciona un archivo (PDF o imagen).',
        variant: 'warning',
      });
      return;
    }
    const invalid = validateUpload(file, DOCUMENT_ACCEPT, LEGAL_DOCUMENT_MAX_FILE_MB);
    if (invalid) {
      toast({ title: 'Archivo no válido', description: invalid, variant: 'warning' });
      return;
    }
    const expiresError = dateError('documentExpires', expiresAt);
    if (expiresError) {
      toast({ title: 'Fecha no válida', description: expiresError, variant: 'warning' });
      return;
    }
    setSaving(true);
    try {
      // Una sola llamada: el servidor valida el tipo real del archivo y que sea
      // el documento elegido (un certificado subido como RUT se rechaza con un
      // mensaje que dice qué parece y dónde va).
      const form = new FormData();
      form.append('type', uploadType);
      if (expiresAt) form.append('expiresAt', new Date(expiresAt).toISOString());
      form.append('file', file, file.name);
      const result = await client.request<UploadOrganizationDocumentFileResult>(
        '/org/documents/file',
        { method: 'POST', body: form },
      );
      closeUpload();
      await load();
      if (result.prefill && hasProfileData(result.prefill)) {
        setPrefill(result.prefill);
      }
      toast({
        title: result.check.result === 'unreadable' ? 'Documento recibido' : 'Documento subido',
        description: result.check.message,
        variant: result.check.result === 'unreadable' ? 'warning' : 'success',
      });
    } catch (error) {
      // El diálogo queda abierto para elegir otro archivo.
      toast({
        title: 'No pudimos guardar el documento',
        description: error instanceof Error ? error.message : 'Inténtalo de nuevo.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  /** Lee el RUT o el certificado de Cámara en el servidor y ofrece llenar el
   *  perfil. Nada se guarda sin que la persona lo confirme. */
  const readForProfile = async (documentId: string, quiet = false): Promise<void> => {
    setReading(documentId);
    try {
      const result = await client.request<DocumentPrefill>(`/org/documents/${documentId}/prefill`);
      if (hasProfileData(result)) {
        setPrefill(result);
      } else if (!quiet) {
        toast({
          title: result.readable
            ? 'No encontramos datos seguros para tu perfil'
            : 'No pudimos leer el archivo',
          description: result.readable
            ? 'El equipo lo revisa a mano. Puedes escribir los datos en tu perfil.'
            : 'Parece una foto o un escaneo. Sube el PDF que descargas de la DIAN o la Cámara y lo leemos solos.',
          variant: 'warning',
        });
      }
    } catch {
      if (!quiet) {
        toast({ title: 'No pudimos leer el documento', variant: 'warning' });
      }
    } finally {
      setReading(null);
    }
  };

  const applyPrefill = async (): Promise<void> => {
    if (!prefill) return;
    setSaving(true);
    try {
      // La ubicación se guarda completa: se mezcla con la actual para no borrar
      // lo que el documento no trae (p. ej. el país).
      const current = prefill.location
        ? await client.request<Organization | null>('/org/profile')
        : null;
      await client.request('/org/profile', {
        method: 'PUT',
        json: {
          ...(prefill.nit ? { nit: prefill.nit } : {}),
          ...(prefill.legalName ? { legalName: prefill.legalName } : {}),
          ...(prefill.location
            ? { location: { ...(current?.location ?? {}), ...prefill.location } }
            : {}),
        },
      });
      setPrefill(null);
      toast({
        title: 'Perfil actualizado',
        description: 'Usamos los datos de tu documento.',
        variant: 'success',
      });
    } catch (error) {
      toast({
        title: 'No se pudo actualizar el perfil',
        description: error instanceof Error ? error.message : 'Inténtalo de nuevo.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const byType = latestByType(documents);
  const notFormalized = isNotFormalized(formalState);
  const labelFor = (type: DocumentType): string =>
    notFormalized && type === DocumentType.LegalRepresentativeId
      ? RESPONSIBLE_ID_LABEL
      : TYPE_LABELS[type];
  const idStep = notFormalized
    ? responsibleIdStep(byType[DocumentType.LegalRepresentativeId])
    : 'done';
  // Sin formalizar, la cédula del responsable va primero en la grilla.
  const docTypes = notFormalized
    ? [
        DocumentType.LegalRepresentativeId,
        ...DOC_TYPES.filter((t) => t !== DocumentType.LegalRepresentativeId),
      ]
    : DOC_TYPES;
  const showFriendlyVerificationHint =
    verification !== null && verification.level === 0 && documents.length === 0;
  const nextDocType = verification ? nextRequiredDocumentType(verification.blockedBy) : undefined;
  const remainingDocCount = verification?.blockedBy?.filter((t) => t in TYPE_LABELS).length ?? 0;

  return (
    <PageContainer>
      <PageHeader
        title="Documentos"
        description="Gestión documental con versionamiento y niveles de verificación."
      />
      {loading && <Skeleton className="h-64 w-full" />}
      {!loading && (
        <div className="space-y-6">
          {idStep !== 'done' && (
            <Card data-testid="responsible-id-step">
              <CardContent className="pt-6">
                <div className={styles['next-step']}>
                  <div>
                    <p className={styles['next-step__title']}>
                      {idStep === 'in_review'
                        ? 'Estamos revisando la cédula de la persona responsable'
                        : idStep === 'fix'
                          ? 'Siguiente paso: corrige la cédula de la persona responsable'
                          : 'Siguiente paso: sube la cédula de la persona responsable'}
                    </p>
                    <p className={styles['next-step__description']}>
                      {idStep === 'in_review'
                        ? 'Cuando la aprobemos, se activan tus donaciones en línea. Te avisamos por correo.'
                        : 'Como tu organización aún no está formalizada, las donaciones llegan a la cuenta de Mercado Pago de la persona responsable. Con su cédula aprobada se activan; no necesitas RUT ni Cámara de Comercio para esto.'}
                    </p>
                  </div>
                  {canManage && idStep !== 'in_review' && (
                    <Button
                      size="sm"
                      onClick={() => openUpload(DocumentType.LegalRepresentativeId)}
                      data-testid="responsible-id-upload"
                    >
                      {idStep === 'fix' ? 'Subir de nuevo' : 'Subir cédula'}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
          {verification && (
            <Card>
              <CardHeader>
                <CardTitle>Nivel de verificación</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {showFriendlyVerificationHint ? (
                  <>
                    <p className={styles['verification-hint']}>
                      Sube tus documentos para iniciar la verificación. 0% completado.
                    </p>
                    {canManage && <OnboardingHelpCard />}
                  </>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge>{verification.label ?? `Nivel ${verification.level}`}</Badge>
                      {/* FSD v3.5 A.1: "% completado" — derivado EXCLUSIVAMENTE de
                          documentos aprobados/vigentes por `computeVerificationLevel`,
                          nunca escrito a mano en el frontend. */}
                      <span className={styles['verification-hint']}>
                        {verification.percentComplete ?? 0}% completado
                      </span>
                    </div>
                    {verification.blockedBy && verification.blockedBy.length > 0 && (
                      <p className={styles['verification-hint']}>
                        Para el nivel {verification.nextLevel} faltan (o están vencidos):{' '}
                        {verification.blockedBy
                          .map((t) => (t in TYPE_LABELS ? labelFor(t as DocumentType) : t))
                          .join(', ')}
                        .
                      </p>
                    )}
                  </>
                )}

                {/* FSD v3.5 A.2: CTA "Siguiente paso" — el título/copy sale de
                    TYPE_LABELS (config de requisitos ya existente), nunca
                    hardcodeado. Ausente cuando lo único bloqueando es un piso de
                    formalización (sin documento concreto que subir aquí) o cuando
                    no hay nada bloqueando. */}
                {/* Un solo "Siguiente paso" a la vez: sin formalizar, primero la cédula. */}
                {nextDocType && canManage && idStep === 'done' && (
                  <div className={styles['next-step']}>
                    <div>
                      <p className={styles['next-step__title']}>
                        Siguiente paso: sube {labelFor(nextDocType)}
                      </p>
                      <p className={styles['next-step__description']}>
                        {remainingDocCount > 1
                          ? `Te falta este documento (y ${remainingDocCount - 1} más) para el nivel ${verification.nextLevel}.`
                          : `Te falta este documento para el nivel ${verification.nextLevel}.`}
                      </p>
                    </div>
                    <Button size="sm" onClick={() => openUpload(nextDocType)}>
                      Subir documento
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <div className={styles['doc-grid']}>
            {docTypes.map((type) => {
              const doc = byType[type];
              return (
                <Card
                  key={type}
                  className={doc ? STATUS_CARD_CLASSES[doc.status] : styles['doc-card--empty']}
                >
                  <CardContent className="space-y-3 p-4">
                    <div className={styles['doc-card__header']}>
                      <DocumentTypeIcon
                        type={type}
                        className={cn('h-6 w-6', styles['doc-card__icon'])}
                      />
                      <span className={styles['doc-card__label']}>{labelFor(type)}</span>
                    </div>

                    {doc ? (
                      <>
                        <div className={styles['doc-card__meta']}>
                          <Badge variant={STATUS_BADGE_VARIANT[doc.status]}>
                            {STATUS_LABELS[doc.status]}
                          </Badge>
                          <span className={styles['doc-card__version']}>v{doc.version}</span>
                        </div>
                        {doc.expiresAt && (
                          <p className={styles['doc-card__expiry']}>
                            Vence: {formatCO(doc.expiresAt)}
                          </p>
                        )}
                        {doc.reviewNote && (
                          <p
                            className={cn(
                              styles['doc-card__note'],
                              STATUS_NOTE_CLASS[doc.status] &&
                                styles[STATUS_NOTE_CLASS[doc.status]!],
                            )}
                          >
                            {STATUS_NOTE_PREFIX[doc.status] ?? 'Motivo'}: {doc.reviewNote}
                          </p>
                        )}
                        <div className={styles['doc-card__actions']}>
                          <Button size="sm" variant="outline" onClick={() => setViewing(doc)}>
                            Ver documento
                          </Button>
                          {canManage && (
                            <Button size="sm" variant="outline" onClick={() => openUpload(type)}>
                              {UPDATE_BUTTON_LABEL[doc.status]}
                            </Button>
                          )}
                          {canManage && PREFILL_TYPES.includes(type) && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={reading === doc.id}
                              onClick={() => void readForProfile(doc.id)}
                            >
                              {reading === doc.id ? 'Leyendo…' : 'Llenar mi perfil'}
                            </Button>
                          )}
                        </div>
                      </>
                    ) : canManage ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openUpload(type)}
                          className={styles['doc-card__upload-btn']}
                        >
                          <UploadCloudIcon className="h-6 w-6" />
                          Sin subir
                        </button>
                        {/* Ola 3 (F20, anexo #4): ayuda proactiva si aún no lo tiene. */}
                        <MissingDocumentHelp type={type} />
                      </>
                    ) : (
                      <p className={styles['doc-card__empty-text']}>Sin subir</p>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      <Dialog open={uploadType !== null} onOpenChange={(open) => !open && closeUpload()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {uploadType ? `Subir ${labelFor(uploadType)}` : 'Subir documento'}
            </DialogTitle>
            <DialogDescription>
              El tipo de documento ya está seleccionado. Arrastra tu archivo aquí o haz clic para
              seleccionarlo.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className={styles['upload-field']}>
              <label htmlFor="doc-file" className={styles['upload-field__label']}>
                Archivo (PDF o imagen, máx. {LEGAL_DOCUMENT_MAX_FILE_MB} MB)
              </label>
              <input
                id="doc-file"
                type="file"
                accept={DOCUMENT_ACCEPT.join(',')}
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className={styles['upload-field__input']}
              />
              {file && (
                <p className={styles['upload-field__selected']}>Seleccionado: {file.name}</p>
              )}
            </div>
            <TextField
              id="doc-expires"
              label="Vence (opcional)"
              type="date"
              value={expiresAt}
              {...dateBounds('documentExpires')}
              onChange={setExpiresAt}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeUpload}>
              Cancelar
            </Button>
            <Button disabled={saving} onClick={() => void submit()}>
              {saving ? 'Subiendo…' : 'Subir'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <PrivateFileViewer
        storageRef={viewing?.storageRef ?? null}
        title={viewing ? `${labelFor(viewing.type)} · v${viewing.version}` : ''}
        onClose={() => setViewing(null)}
      />
      <Dialog open={prefill !== null} onOpenChange={(open) => !open && setPrefill(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Leímos tu documento</DialogTitle>
            <DialogDescription>
              ¿Usamos estos datos en tu perfil? Así coinciden con lo que revisa el equipo.
            </DialogDescription>
          </DialogHeader>
          <dl className={styles['prefill']}>
            {prefill?.nit && (
              <>
                <dt>NIT</dt>
                <dd>{prefill.nit}</dd>
              </>
            )}
            {prefill?.legalName && (
              <>
                <dt>Razón social</dt>
                <dd>{prefill.legalName}</dd>
              </>
            )}
            {prefill?.location?.address && (
              <>
                <dt>Dirección</dt>
                <dd>{prefill.location.address}</dd>
              </>
            )}
            {(prefill?.location?.city || prefill?.location?.department) && (
              <>
                <dt>Ciudad</dt>
                <dd>
                  {[prefill.location.city, prefill.location.department]
                    .filter((v, i, all) => v && all.indexOf(v) === i)
                    .join(', ')}
                </dd>
              </>
            )}
          </dl>
          {prefill?.details && prefill.details.length > 0 && (
            <div className={styles['prefill-details']}>
              <p>También leímos (no cambia tu perfil):</p>
              <dl className={styles['prefill']}>
                {prefill.details.map((d) => (
                  <Fragment key={d.key}>
                    <dt>{d.label}</dt>
                    <dd>{d.value}</dd>
                  </Fragment>
                ))}
              </dl>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPrefill(null)}>
              Ahora no
            </Button>
            <Button disabled={saving} onClick={() => void applyPrefill()}>
              {saving ? 'Guardando…' : 'Usar en mi perfil'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}

/** Solo se ofrece llenar el perfil con datos que la lectura dio por seguros. */
function hasProfileData(p: DocumentPrefill): boolean {
  return !!(p.nit || p.legalName || p.location?.address || p.location?.city);
}
