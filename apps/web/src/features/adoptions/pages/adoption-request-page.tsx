import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import type { AdoptionAnimalSnapshot, AnimalSpecies } from '@adoptafacil/contracts';
import { Button, EmptyState, buttonVariants, cn, useToast } from '@adoptafacil/ui';
import { PageContainer, PageHeader } from '../../_layout';
import { useApiClient } from '../../../shell/api';
import { SeasonGarland, useChristmas } from '../../../shell/season';
import { isProfileGateCancelled, useProfileGate } from '../../auth/components/profile-gate';
import { useSession } from '../../../shell/auth';
import { validateEmail, validateRequired } from '../../auth/validation';
import { createAdoptionRequest } from '../api/adoptions-api';
import {
  AdoptionConsentField,
  AdoptionWizardStepFields,
  wizardFieldId,
} from '../components/adoption-wizard-fields';
import { AdoptionWizardReview } from '../components/adoption-wizard-review';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  CloudCheckIcon,
  PawIcon,
  ShieldCheckIcon,
  StarIcon,
} from '../components/adoption-wizard-icons';
import styles from '../components/adoption-request-wizard.module.scss';
import {
  EMPTY_QUESTIONNAIRE,
  toQuestionnaireInput,
  validateQuestionnaire,
  type QuestionnaireDraft,
  type QuestionnaireField,
} from '../model/adoption-questionnaire-form';
import {
  REVIEW_STEP_INDEX,
  WIZARD_STEPS,
  clearDraft,
  draftHasAnswers,
  draftKey,
  errorsForStep,
  firstErrorInStep,
  firstInvalidStep,
  loadDraft,
  saveDraft,
  stepIndexOf,
  wizardErrors,
  type ContactDraft,
  type ContactField,
  type WizardErrors,
  type WizardField,
  type WizardStepId,
} from '../model/adoption-request-wizard';

interface AdoptionTarget {
  organizationId: string;
  animal: AdoptionAnimalSnapshot;
}

/**
 * Resolve the animal + owning org from navigation state or query params. In the
 * finished flow this comes from the PUBLIC animals catalog (M03 integration
 * point, `GET /public/organizations/:slug/animals`); until that endpoint exists,
 * the page simply consumes whatever the caller passed. Never fabricates data.
 */
function useAdoptionTarget(): AdoptionTarget | null {
  const location = useLocation();
  const [params] = useSearchParams();
  return useMemo(() => {
    const state = (location.state as { target?: AdoptionTarget } | null)?.target;
    if (state?.organizationId && state.animal?.animalId) return state;

    const organizationId = params.get('organizationId');
    const animalId = params.get('animalId');
    const name = params.get('name');
    const species = params.get('species') as AnimalSpecies | null;
    if (organizationId && animalId && name && species) {
      return {
        organizationId,
        animal: { animalId, name, species, photoUrl: params.get('photoUrl') ?? undefined },
      };
    }
    return null;
  }, [location.state, params]);
}

/** La foto llega por la URL: solo se pinta si es http(s) o una ruta propia. */
function safePhotoUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('/') && !url.startsWith('//')) return url;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

/** Título y frase de ánimo de cada paso. */
function stepCopy(id: WizardStepId, name: string): { title: string; lead: string } {
  switch (id) {
    case 'about':
      return {
        title: 'Empecemos por ti',
        lead: 'Confirma cómo te puede contactar la organización. Tu número de documento y tu dirección se toman de tu cuenta.',
      };
    case 'reference':
      return {
        title: '¿Quién te conoce bien?',
        lead: 'Preferiblemente un familiar que no viva contigo. Solo pedimos nombre, relación y teléfono; la organización podría llamarla para conocerte mejor.',
      };
    case 'home':
      return {
        title: `El hogar que espera a ${name}`,
        lead: `Así la organización sabe si ${name} va a estar a gusto donde vives.`,
      };
    case 'family':
      return {
        title: 'Tu familia y tu rutina',
        lead: 'Una adopción funciona cuando todo el hogar está de acuerdo y hay tiempo para compartir.',
      };
    case 'experience':
      return {
        title: 'Tu experiencia con animales',
        lead: 'No necesitas experiencia para adoptar: esto ayuda a la organización a saber cómo acompañarte.',
      };
    case 'motivation':
      return {
        title: `Tú y ${name}`,
        lead: 'Este es el paso más importante. No hay respuestas correctas, solo sinceras.',
      };
    case 'care':
      return {
        title: `Lo que ${name} va a necesitar`,
        lead: '¡Ya casi terminas! Unas preguntas sobre cuidados y gastos del día a día.',
      };
    case 'review':
      return {
        title: 'Revisa y envía',
        lead: 'Mira que todo esté bien; puedes editar cualquier paso. Los compromisos se firman después, en el contrato.',
      };
  }
}

/**
 * `/adopciones/solicitar` — postulación de adopción de una PERSONA autenticada
 * (§M04, RF10). Solicitud ESTÁNDAR: motivación + cuestionario de evaluación
 * (solicitante, hogar, experiencia, expectativas, recursos y autorización de
 * datos). Las cláusulas y compromisos NO van aquí: son del contrato, que se
 * genera al aprobar y toma de la solicitud lo que necesita. Mensaje mínimo argumentado; el backend impone unicidad (una
 * solicitud activa por animal) y el conflicto de interés (no adoptar de tu propia
 * organización). Dato personal bajo Ley 1581.
 *
 * Se presenta como un asistente por pasos (un tema por pantalla, progreso,
 * revisión final y borrador en la pestaña). Los campos, la validación y el
 * cuerpo del `POST /adoptions` son exactamente los del formulario estándar.
 */
export function AdoptionRequestPage() {
  const target = useAdoptionTarget();
  if (!target) {
    return (
      <PageContainer>
        <PageHeader title="Solicitar adopción" description="Postúlate para adoptar un animal." />
        <EmptyState
          title="Elige un animal desde el catálogo"
          description="Esta pantalla recibe el animal desde el catálogo público de la organización. Vuelve al catálogo y elige un animal para continuar."
        />
      </PageContainer>
    );
  }
  return (
    <AdoptionRequestWizard
      key={`${target.organizationId}:${target.animal.animalId}`}
      target={target}
    />
  );
}

function AdoptionRequestWizard({ target }: { target: AdoptionTarget }) {
  const client = useApiClient();
  const { user } = useSession();
  const { toast } = useToast();
  const profileGate = useProfileGate();
  const christmas = useChristmas();
  const name = target.animal.name;
  const photo = safePhotoUrl(target.animal.photoUrl);

  const storageKey = draftKey(user?.id ?? 'anon', target.organizationId, target.animal.animalId);
  const [initial] = useState(() => {
    const draft = loadDraft(storageKey);
    return draft && draftHasAnswers(draft) ? draft : null;
  });

  const [contact, setContact] = useState<ContactDraft>(() => ({
    fullName: initial?.fullName || user?.name || '',
    email: initial?.email || user?.email || '',
    phone: initial?.phone ?? '',
    message: initial?.message ?? '',
  }));
  const [questionnaire, setQuestionnaire] = useState<QuestionnaireDraft>(
    () => initial?.questionnaire ?? EMPTY_QUESTIONNAIRE,
  );
  const [step, setStep] = useState(initial?.step ?? 0);
  const [maxStep, setMaxStep] = useState(initial?.maxStep ?? 0);
  const [restored, setRestored] = useState(Boolean(initial));
  const [touched, setTouched] = useState<ReadonlySet<WizardField>>(() => new Set());
  const [attempted, setAttempted] = useState<ReadonlySet<number>>(() => new Set());
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const submittingRef = useRef(false);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<WizardField | 'heading' | null>(null);

  const errors = wizardErrors(contact, validateQuestionnaire(questionnaire), {
    fullName: validateRequired(contact.fullName, 'El nombre completo'),
    email: validateEmail(contact.email),
  });
  const visibleErrors: WizardErrors = {};
  for (const [field, message] of Object.entries(errors) as Array<[WizardField, string]>) {
    if (touched.has(field) || attempted.has(stepIndexOf(field))) visibleErrors[field] = message;
  }

  const current = WIZARD_STEPS[step]!;
  const isReview = step === REVIEW_STEP_INDEX;
  const copy = stepCopy(current.id, name);
  const progress = Math.round(((step + 1) / WIZARD_STEPS.length) * 100);

  // Si llegó aquí con "Editar" desde el resumen y los demás pasos están
  // listos, "Continuar" lo devuelve al resumen en vez de recorrer todo otra vez.
  const returnsToReview =
    !isReview &&
    maxStep === REVIEW_STEP_INDEX &&
    WIZARD_STEPS.every(
      (_, i) =>
        i === step || i === REVIEW_STEP_INDEX || Object.keys(errorsForStep(i, errors)).length === 0,
    );

  // --- Borrador (sessionStorage, ver `adoption-request-wizard.ts`) -----------
  useEffect(() => {
    if (done) return;
    const draft = { ...contact, questionnaire, step, maxStep };
    if (!draftHasAnswers(draft)) return;
    const timer = window.setTimeout(() => {
      if (saveDraft(storageKey, draft)) setSavedAt(Date.now());
    }, 500);
    return () => window.clearTimeout(timer);
  }, [contact, questionnaire, step, maxStep, storageKey, done]);

  // --- Foco al cambiar de paso ----------------------------------------------
  const focusField = useCallback((field: WizardField) => {
    const el = document.getElementById(wizardFieldId(field));
    if (!el) return;
    el.scrollIntoView?.({ block: 'center' });
    const target = el.matches('fieldset')
      ? (el.querySelector<HTMLInputElement>('input:checked') ?? el.querySelector('input'))
      : el;
    target?.focus({ preventScroll: true });
  }, []);

  const firstRender = useRef(true);
  useLayoutEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const pending = pendingFocus.current;
    pendingFocus.current = null;
    if (pending && pending !== 'heading') {
      focusField(pending);
      return;
    }
    mainRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    headingRef.current?.focus({ preventScroll: true });
  }, [step, done, focusField]);

  const goTo = (index: number, focus: WizardField | 'heading' = 'heading') => {
    const next = Math.min(Math.max(index, 0), REVIEW_STEP_INDEX);
    pendingFocus.current = focus;
    setStep(next);
    setMaxStep((m) => Math.max(m, next));
  };

  const markAttempted = (indices: number[]) =>
    setAttempted((prev) => new Set([...prev, ...indices]));

  const onBlurField = (field: WizardField) =>
    setTouched((prev) => (prev.has(field) ? prev : new Set(prev).add(field)));

  const onContactChange = (field: ContactField, value: string) =>
    setContact((prev) => ({ ...prev, [field]: value }));

  const updateQuestionnaire = <K extends QuestionnaireField>(
    field: K,
    value: QuestionnaireDraft[K],
  ) => setQuestionnaire((prev) => ({ ...prev, [field]: value }));

  const startOver = () => {
    clearDraft(storageKey);
    setContact({ fullName: user?.name ?? '', email: user?.email ?? '', phone: '', message: '' });
    setQuestionnaire(EMPTY_QUESTIONNAIRE);
    setTouched(new Set());
    setAttempted(new Set());
    setRestored(false);
    setSavedAt(null);
    setMaxStep(0);
    goTo(0);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;

    if (!isReview) {
      const pending = firstErrorInStep(step, errors);
      if (pending) {
        markAttempted([step]);
        // Espera a que se pinten los errores para mover el foco.
        window.setTimeout(() => focusField(pending), 0);
        return;
      }
      goTo(returnsToReview ? REVIEW_STEP_INDEX : step + 1);
      return;
    }

    markAttempted(WIZARD_STEPS.map((_, i) => i));
    const invalidStep = firstInvalidStep(errors);
    if (invalidStep !== -1) {
      const field = firstErrorInStep(invalidStep, errors)!;
      if (invalidStep === step) window.setTimeout(() => focusField(field), 0);
      else goTo(invalidStep, field);
      toast({
        title: 'Faltan respuestas',
        description:
          invalidStep === step
            ? 'Para enviar la solicitud necesitamos tu autorización.'
            : `Revisa el paso «${WIZARD_STEPS[invalidStep]!.label}» antes de enviar.`,
        variant: 'destructive',
      });
      return;
    }
    void submit();
  };

  const submit = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      // Si faltan datos del perfil se piden en una ventana y la MISMA solicitud
      // (con lo que ya escribió) se envía sola al guardarlos.
      await profileGate.run(
        () =>
          createAdoptionRequest(client, {
            animalId: target.animal.animalId,
            organizationId: target.organizationId,
            animalSnapshot: target.animal,
            applicant: {
              fullName: contact.fullName.trim(),
              email: contact.email.trim(),
              phone: contact.phone.trim() || undefined,
            },
            message: contact.message.trim(),
            questionnaire: toQuestionnaireInput(questionnaire),
          }),
        'Para solicitar la adopción necesitamos tu teléfono, documento de identidad y dirección.',
      );
      clearDraft(storageKey);
      pendingFocus.current = 'heading';
      setDone(true);
      toast({ title: 'Solicitud enviada', description: 'La organización la revisará pronto.' });
    } catch (error) {
      if (isProfileGateCancelled(error)) return;
      const status = (error as { status?: number }).status;
      toast({
        title: 'No se pudo enviar la solicitud',
        description:
          status === 409
            ? 'Ya tienes una solicitud activa para este animal.'
            : status === 403
              ? 'No puedes postular a un animal de tu propia organización.'
              : 'Tus respuestas siguen aquí. Inténtalo de nuevo.',
        variant: 'destructive',
      });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const stepErrorCount = Object.keys(errorsForStep(step, visibleErrors)).length;

  return (
    <PageContainer>
      <PageHeader
        title="Solicitar adopción"
        description={`Postulación para adoptar a ${name}. Toma unos 8 minutos y puedes volver atrás cuando quieras.`}
      />
      <div className={styles.wizard}>
        <aside className={styles.side} aria-label={`Sobre ${name}`}>
          <div className={styles.pet}>
            <div className={styles.pet__photo}>
              {photo ? (
                <img src={photo} alt="" loading="lazy" decoding="async" />
              ) : (
                <span className={styles.pet__placeholder} aria-hidden="true">
                  <PawIcon />
                </span>
              )}
              <SeasonGarland />
            </div>
            <div className={styles.pet__body}>
              <p className={styles.pet__eyebrow}>Postulación de adopción</p>
              <p className={styles.pet__name}>{name}</p>
              {christmas && (
                <p className={styles.pet__season}>
                  <StarIcon /> Esta Navidad, {name} puede estrenar hogar.
                </p>
              )}
            </div>
          </div>
          {!done && (
            <nav aria-label="Pasos de la solicitud" className={styles.steps}>
              <ol>
                {WIZARD_STEPS.map((s, i) => {
                  const complete = Object.keys(errorsForStep(i, errors)).length === 0;
                  const status =
                    i === step
                      ? 'current'
                      : i <= maxStep
                        ? complete
                          ? 'done'
                          : 'visited'
                        : 'pending';
                  const reachable = i <= maxStep && i !== step;
                  return (
                    <li key={s.id} className={styles.steps__item} data-status={status}>
                      <button
                        type="button"
                        className={styles.steps__button}
                        disabled={!reachable}
                        aria-current={i === step ? 'step' : undefined}
                        onClick={() => goTo(i)}
                      >
                        <span className={styles.steps__dot} aria-hidden="true">
                          {status === 'done' ? <CheckIcon /> : i + 1}
                        </span>
                        <span>{s.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </nav>
          )}
          <p className={styles.trust}>
            <ShieldCheckIcon />
            <span>
              Solo la organización que publica a {name} ve tus respuestas, y solo para evaluar esta
              adopción.
            </span>
          </p>
        </aside>

        <div ref={mainRef} className={styles.main}>
          {done ? (
            <section className={cn(styles.card, styles.success)} aria-labelledby="adoption-done">
              <span className={styles.success__badge} aria-hidden="true">
                <CheckIcon />
              </span>
              <h2 id="adoption-done" ref={headingRef} tabIndex={-1} className={styles.card__title}>
                ¡Solicitud registrada!
              </h2>
              <p className={styles.card__lead}>
                Tu solicitud para adoptar a {name} quedó en estado «Nuevas». La organización te
                contactará al evaluarla.
                {christmas && ' Gracias por pensar en darle un hogar esta Navidad.'}
              </p>
              <ol className={styles.next}>
                <li>
                  <strong>La organización revisa tus respuestas.</strong> Puede llamar a tu
                  referencia para conocerte mejor.
                </li>
                <li>
                  <strong>Te contacta para una entrevista o visita.</strong> Verás cada cambio en
                  «Mis solicitudes».
                </li>
                <li>
                  <strong>Si aprueba, firmas el contrato desde tu cuenta.</strong> Ahí se pactan los
                  compromisos y el seguimiento.
                </li>
              </ol>
              <div className={styles.success__actions}>
                <Link to="/mis-solicitudes" className={buttonVariants({ size: 'lg' })}>
                  Ver mis solicitudes
                </Link>
                <Link to="/adoptar" className={buttonVariants({ variant: 'outline', size: 'lg' })}>
                  Conocer más animales
                </Link>
              </div>
            </section>
          ) : (
            <form className={styles.card} onSubmit={handleSubmit} noValidate>
              <div className={styles.progress}>
                <div className={styles.progress__row}>
                  <span className={styles.progress__step}>
                    Paso {step + 1} de {WIZARD_STEPS.length}
                    <span className={styles.progress__label}> · {current.label}</span>
                  </span>
                  {savedAt && (
                    <span className={styles.progress__saved}>
                      <CloudCheckIcon /> Borrador guardado
                    </span>
                  )}
                </div>
                <div
                  className={styles.progress__track}
                  role="progressbar"
                  aria-label="Avance de la solicitud"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress}
                  aria-valuetext={`Paso ${step + 1} de ${WIZARD_STEPS.length}: ${current.label}`}
                >
                  <span style={{ width: `${progress}%` }} />
                </div>
              </div>

              <div key={current.id} className={styles.card__body}>
                <h2 ref={headingRef} tabIndex={-1} className={styles.card__title}>
                  {copy.title}
                </h2>
                <p className={styles.card__lead}>{copy.lead}</p>

                {restored && (
                  <div className={styles.notice} role="status">
                    <span>Recuperamos las respuestas que dejaste en esta pestaña.</span>
                    <button type="button" className={styles.notice__action} onClick={startOver}>
                      Empezar de cero
                    </button>
                  </div>
                )}

                {isReview ? (
                  <div className={styles.stack}>
                    <AdoptionWizardReview
                      contact={contact}
                      draft={questionnaire}
                      animalName={name}
                      onEdit={(i) => goTo(i)}
                    />
                    <div className={styles.consent}>
                      <h3 className={styles.consent__title}>Tus datos</h3>
                      <AdoptionConsentField
                        checked={questionnaire.dataProcessingAuthorized}
                        onChange={(v) => {
                          updateQuestionnaire('dataProcessingAuthorized', v);
                          onBlurField('dataProcessingAuthorized');
                        }}
                        error={visibleErrors.dataProcessingAuthorized}
                      />
                    </div>
                  </div>
                ) : (
                  <AdoptionWizardStepFields
                    stepId={current.id as Exclude<WizardStepId, 'review'>}
                    animalName={name}
                    contact={contact}
                    draft={questionnaire}
                    errors={visibleErrors}
                    onContactChange={onContactChange}
                    onChange={updateQuestionnaire}
                    onBlurField={onBlurField}
                  />
                )}
              </div>

              <div className={styles.actions}>
                {stepErrorCount > 0 && (
                  <p className={styles.actions__hint}>
                    {stepErrorCount === 1
                      ? 'Te falta 1 respuesta en este paso.'
                      : `Te faltan ${stepErrorCount} respuestas en este paso.`}
                  </p>
                )}
                <div className={styles.actions__row}>
                  {step > 0 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => goTo(step - 1)}
                      disabled={submitting}
                    >
                      <ArrowLeftIcon /> Atrás
                    </Button>
                  ) : (
                    <span />
                  )}
                  <Button type="submit" size="lg" disabled={submitting}>
                    {isReview ? (
                      submitting ? (
                        'Enviando…'
                      ) : (
                        'Enviar solicitud'
                      )
                    ) : returnsToReview ? (
                      'Guardar y volver al resumen'
                    ) : (
                      <>
                        Continuar <ArrowRightIcon />
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
      {profileGate.dialog}
    </PageContainer>
  );
}
