import { useId, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  LOST_FOUND_MAX_PHOTOS,
  LostFoundKind,
  type CreateLostFoundReportInput,
  type LostFoundPhotoUpload,
  type LostFoundReport,
  type PetSpecies,
} from '@adoptafacil/contracts';
import { Button, Input, useToast } from '@adoptafacil/ui';
import { PageContainer, PageHeader } from '../../_layout';
import { ApiError, useApiClient } from '../../../shell/api';
import { useSession } from '../../../shell/auth';
import { DEPARTMENTS, citiesForDepartment } from '../../org/data/colombian-locations';
import { AntiScamNotice } from '../components/anti-scam-notice';
import { PHOTO_ACCEPT, PHOTO_MAX_INPUT_MB, preparePhoto } from '../lib/prepare-photo';
import { SPECIES_LABELS, todayInColombia } from '../model/lost-found-view';

export interface PublishForm {
  kind: LostFoundKind;
  species: PetSpecies;
  petName: string;
  description: string;
  privateDetail: string;
  department: string;
  city: string;
  neighborhood: string;
  happenedOn: string;
  contactName: string;
  contactPhone: string;
  consent: boolean;
}

export function toReportPayload(
  form: PublishForm,
  photos: LostFoundPhotoUpload[],
): CreateLostFoundReportInput {
  return {
    kind: form.kind,
    species: form.species,
    ...(form.petName.trim() ? { petName: form.petName.trim() } : {}),
    description: form.description.trim(),
    ...(form.privateDetail.trim() ? { privateDetail: form.privateDetail.trim() } : {}),
    department: form.department,
    city: form.city.trim(),
    neighborhood: form.neighborhood.trim(),
    happenedOn: form.happenedOn,
    ...(photos.length ? { photoRefs: photos.map((p) => p.storageRef) } : {}),
    contactName: form.contactName.trim(),
    contactPhone: form.contactPhone.trim(),
    consent: true,
  };
}

const selectClass =
  'block w-full rounded-lg border border-input bg-background px-3 py-2 font-normal';
const labelClass = 'block space-y-1 text-sm font-semibold';

/**
 * `/perdidos/publicar` (con sesión): publicar un aviso en un minuto, desde el
 * celular. Pide solo lo necesario, explica qué se publica y qué no, y limpia
 * las fotos antes de subirlas.
 */
export function PublishLostFoundPage() {
  const client = useApiClient();
  const navigate = useNavigate();
  const { user } = useSession();
  const { toast } = useToast();
  const cityListId = useId();
  const [form, setForm] = useState<PublishForm>(() => ({
    kind: LostFoundKind.Lost,
    species: 'dog',
    petName: '',
    description: '',
    privateDetail: '',
    department: '',
    city: '',
    neighborhood: '',
    happenedOn: todayInColombia(),
    contactName: (user?.name ?? '').trim().split(/\s+/)[0] ?? '',
    contactPhone: '',
    consent: false,
  }));
  const [photos, setPhotos] = useState<LostFoundPhotoUpload[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof PublishForm>(key: K, value: PublishForm[K]) =>
    setForm((previous) => ({ ...previous, [key]: value }));

  const lost = form.kind === LostFoundKind.Lost;

  const onPhotos = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []).slice(
      0,
      LOST_FOUND_MAX_PHOTOS - photos.length,
    );
    event.target.value = '';
    if (!files.length) return;
    setUploading(true);
    setError(null);
    try {
      for (const original of files) {
        if (original.size > PHOTO_MAX_INPUT_MB * 1024 * 1024) {
          setError(`Una foto supera ${PHOTO_MAX_INPUT_MB} MB.`);
          continue;
        }
        const file = await preparePhoto(original);
        const body = new FormData();
        body.append('file', file, file.name);
        const uploaded = await client.request<LostFoundPhotoUpload>('/lost-found/photos', {
          method: 'POST',
          body,
        });
        setPhotos((previous) => [...previous, uploaded].slice(0, LOST_FOUND_MAX_PHOTOS));
      }
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 400
          ? 'No pudimos usar esa foto. Prueba con otra en JPG o PNG.'
          : 'No se pudo subir la foto. Revisa tu conexión e intenta de nuevo.',
      );
    } finally {
      setUploading(false);
    }
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!form.consent) {
      setError('Necesitamos tu autorización para publicar el aviso.');
      return;
    }
    setSaving(true);
    try {
      const created = await client.request<LostFoundReport>('/lost-found', {
        method: 'POST',
        json: toReportPayload(form, photos),
      });
      toast({
        title: 'Aviso publicado',
        description: 'Compártelo por WhatsApp: así llega más rápido a tu barrio.',
      });
      navigate(`/perdidos/${created.id}`);
    } catch (err) {
      setError(
        err instanceof ApiError && (err.status === 409 || err.status === 403)
          ? err.message
          : err instanceof ApiError && err.status === 429
            ? 'Has intentado publicar muchas veces seguidas. Espera un rato.'
            : 'Revisa los datos del formulario e intenta de nuevo.',
      );
    } finally {
      setSaving(false);
    }
  };

  const cities = citiesForDepartment(form.department);

  return (
    <PageContainer>
      <PageHeader
        title="Publicar un aviso"
        description="Gratis. Se publica de inmediato y vence en 30 días (puedes renovarlo)."
      />
      <form onSubmit={onSubmit} className="max-w-2xl space-y-6" noValidate>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">¿Qué pasó?</legend>
          <div className="grid grid-cols-2 gap-2">
            {[
              { value: LostFoundKind.Lost, label: 'Se me perdió' },
              { value: LostFoundKind.Found, label: 'Encontré uno' },
            ].map((option) => (
              <label
                key={option.value}
                className={`cursor-pointer rounded-xl border-2 px-4 py-3 text-center font-semibold ${
                  form.kind === option.value ? 'border-primary bg-primary/10' : 'border-border'
                }`}
              >
                <input
                  type="radio"
                  name="kind"
                  value={option.value}
                  checked={form.kind === option.value}
                  onChange={() => set('kind', option.value)}
                  className="sr-only"
                />
                {option.label}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelClass}>
            <span>Especie</span>
            <select
              value={form.species}
              onChange={(event) => set('species', event.target.value as PetSpecies)}
              className={selectClass}
            >
              {(['dog', 'cat', 'other'] as PetSpecies[]).map((value) => (
                <option key={value} value={value}>
                  {SPECIES_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
          <label className={labelClass}>
            <span>{lost ? 'Nombre' : 'Nombre (si tiene placa)'} (opcional)</span>
            <Input
              value={form.petName}
              maxLength={60}
              onChange={(event) => set('petName', event.target.value)}
            />
          </label>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-semibold">
            Fotos ({photos.length}/{LOST_FOUND_MAX_PHOTOS})
          </p>
          <p className="text-xs text-muted-foreground">
            Una foto clara de frente ayuda muchísimo. Les quitamos la ubicación GPS antes de
            publicarlas.
          </p>
          <div className="flex flex-wrap gap-2">
            {photos.map((photo) => (
              <div key={photo.storageRef} className="relative h-24 w-24">
                <img src={photo.url} alt="" className="h-full w-full rounded-lg object-cover" />
                <button
                  type="button"
                  onClick={() =>
                    setPhotos((previous) =>
                      previous.filter((p) => p.storageRef !== photo.storageRef),
                    )
                  }
                  aria-label="Quitar foto"
                  className="absolute -right-2 -top-2 h-7 w-7 rounded-full bg-card text-sm font-bold shadow"
                >
                  ×
                </button>
              </div>
            ))}
            {photos.length < LOST_FOUND_MAX_PHOTOS && (
              <label className="flex h-24 w-24 cursor-pointer items-center justify-center rounded-lg border-2 border-dashed border-border text-center text-xs font-semibold hover:border-primary/60">
                {uploading ? 'Subiendo…' : '+ Agregar foto'}
                <input
                  type="file"
                  accept={PHOTO_ACCEPT}
                  multiple
                  disabled={uploading}
                  onChange={onPhotos}
                  className="sr-only"
                  aria-label="Agregar fotos"
                />
              </label>
            )}
          </div>
        </div>

        <label className={labelClass}>
          <span>Señas para reconocerlo</span>
          <textarea
            value={form.description}
            maxLength={600}
            rows={3}
            required
            placeholder="Color, tamaño, collar, si es asustadizo…"
            onChange={(event) => set('description', event.target.value)}
            className={selectClass}
          />
        </label>

        <label className={labelClass}>
          <span>Señal particular (no se publica)</span>
          <Input
            value={form.privateDetail}
            maxLength={300}
            placeholder="Ej.: una mancha en la panza, una cicatriz"
            onChange={(event) => set('privateDetail', event.target.value)}
          />
          <span className="block text-xs font-normal text-muted-foreground">
            Solo tú la ves. Pídesela a quien te contacte: si no la conoce, puede ser una estafa.
          </span>
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelClass}>
            <span>Departamento</span>
            <select
              value={form.department}
              required
              onChange={(event) => set('department', event.target.value)}
              className={selectClass}
            >
              <option value="">Elige…</option>
              {DEPARTMENTS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          <label className={labelClass}>
            <span>Ciudad o municipio</span>
            <Input
              value={form.city}
              list={cityListId}
              maxLength={80}
              required
              onChange={(event) => set('city', event.target.value)}
            />
            <datalist id={cityListId}>
              {cities.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
          <label className={labelClass}>
            <span>Barrio o zona</span>
            <Input
              value={form.neighborhood}
              maxLength={120}
              required
              placeholder="Ej.: Laureles, cerca al parque"
              onChange={(event) => set('neighborhood', event.target.value)}
            />
            <span className="block text-xs font-normal text-muted-foreground">
              No escribas la dirección exacta de tu casa.
            </span>
          </label>
          <label className={labelClass}>
            <span>{lost ? 'Día en que se perdió' : 'Día en que lo encontraste'}</span>
            <Input
              type="date"
              value={form.happenedOn}
              max={todayInColombia()}
              required
              onChange={(event) => set('happenedOn', event.target.value)}
            />
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelClass}>
            <span>Tu nombre</span>
            <Input
              value={form.contactName}
              maxLength={80}
              required
              onChange={(event) => set('contactName', event.target.value)}
            />
          </label>
          <label className={labelClass}>
            <span>Celular o WhatsApp</span>
            <Input
              type="tel"
              inputMode="tel"
              value={form.contactPhone}
              maxLength={20}
              required
              placeholder="300 123 4567"
              onChange={(event) => set('contactPhone', event.target.value)}
            />
            <span className="block text-xs font-normal text-muted-foreground">
              No queda a la vista: solo lo ven personas con cuenta, y sabrás quién lo vio. Al cerrar
              el aviso lo borramos.
            </span>
          </label>
        </div>

        <AntiScamNotice compact />

        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            checked={form.consent}
            onChange={(event) => set('consent', event.target.checked)}
            className="mt-1 h-4 w-4"
          />
          <span>
            Autorizo a AdoptaFácil a publicar este aviso (fotos, señas y zona) y a mostrar mi nombre
            y celular solo a personas con cuenta, para ayudar a{' '}
            {lost ? 'encontrar a mi mascota' : 'encontrar a su familia'}. Puedo cerrarlo cuando
            quiera. Ver la{' '}
            <Link to="/legal/politica-de-datos" className="underline">
              política de tratamiento de datos
            </Link>
            .
          </span>
        </label>

        {error && (
          <p role="alert" className="text-sm font-semibold text-destructive">
            {error}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={saving || uploading}>
            {saving ? 'Publicando…' : 'Publicar aviso'}
          </Button>
          <Link
            to="/mis-avisos"
            className="rounded-lg px-4 py-2 font-semibold text-muted-foreground hover:underline"
          >
            Ver mis avisos
          </Link>
        </div>
      </form>
    </PageContainer>
  );
}
