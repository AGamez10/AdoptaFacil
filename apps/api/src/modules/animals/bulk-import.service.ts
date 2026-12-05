import * as ExcelJS from 'exceljs';
import { assertXlsxExpandsWithin, XlsxTooLargeError } from './xlsx-guard';
import { readSheetInSandbox, type SheetCell } from './xlsx-sandbox';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import type {
  AnimalBreed,
  AnimalSpecies,
  BulkImportResultDto,
  BulkImportRowError,
  CreateAnimalInput,
} from '@adoptafacil/contracts';
import { AuditService } from '../../core/audit/audit.service';
import { TenantContextService } from '../../core/tenant/tenant-context.service';
import { AnimalsService } from './animals.service';
import {
  BULK_IMPORT_HEADERS,
  BULK_IMPORT_MAX_ROWS,
  bulkImportRowSchema,
  mapSexLabel,
  mapSizeLabel,
  mapSpeciesLabel,
  parseTagsCell,
} from './bulk-import.schemas';

const EXAMPLE_ROW = [
  'Firulais',
  'Perro',
  'Labrador Retriever',
  'Macho',
  'Mediano',
  '2023-05-10',
  'Rescatado en buen estado de salud, muy sociable.',
  'Juguetón, Cariñoso',
];

const FIELD_LABELS: Record<string, string> = {
  name: 'Nombre',
  species: 'Especie',
  sex: 'Sexo',
  size: 'Tamaño',
  breedName: 'Raza',
  birthDate: 'Fecha de nacimiento',
  description: 'Descripción',
  tags: 'Etiquetas',
};

/**
 * Bulk import of animals from an .xlsx file (S2-04B-1, RF07). Reuses
 * `AnimalsService.create` per valid row — same breed/tenant rules, same
 * per-animal audit trail — instead of re-implementing creation. A parse
 * failure on one row never aborts the file (§restricciones: "validación no
 * bloqueante"); it's reported and the rest keep processing.
 */
@Injectable()
export class BulkImportService {
  constructor(
    private readonly tenant: TenantContextService,
    private readonly audit: AuditService,
    private readonly animals: AnimalsService,
  ) {}

  private requireOrgId(): string {
    const organizationId = this.tenant.getOrganizationId();
    if (!organizationId) {
      throw new ForbiddenException('Missing tenant context');
    }
    return organizationId;
  }

  /** `.xlsx` template with the expected columns + one example row. */
  async generateTemplate(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Animales');
    sheet.addRow([...BULK_IMPORT_HEADERS]);
    sheet.getRow(1).font = { bold: true };
    sheet.addRow(EXAMPLE_ROW);
    sheet.columns.forEach((column) => {
      column.width = 24;
    });
    // exceljs ships its own `Buffer` type alias that doesn't structurally match
    // @types/node's in this TS version, despite being a real Node Buffer at
    // runtime — narrow the type, not the value.
    const buffer = await workbook.xlsx.writeBuffer();
    return buffer as unknown as Buffer;
  }

  private parseBirthDate(value: unknown): { iso?: string; invalid: boolean } {
    if (value === undefined || value === null || value === '') {
      return { invalid: false };
    }
    const date = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(date.getTime())) {
      return { invalid: true };
    }
    return { iso: date.toISOString(), invalid: false };
  }

  /** Parse + validate + create. Never throws for a bad ROW — only for a bad
   *  FILE (unreadable, wrong shape, over the row cap). */
  async importFile(actorUserId: string, buffer: Buffer): Promise<BulkImportResultDto> {
    const organizationId = this.requireOrgId();

    try {
      assertXlsxExpandsWithin(buffer);
    } catch (error) {
      if (error instanceof XlsxTooLargeError) {
        throw new BadRequestException(
          'El archivo es demasiado grande una vez descomprimido. Usa la plantilla y máximo ' +
            `${BULK_IMPORT_MAX_ROWS} filas.`,
        );
      }
      throw new BadRequestException(
        'Archivo no válido. Sube un archivo .xlsx generado con la plantilla.',
      );
    }

    // Run-9 R9-01/R9-02: ExcelJS reads the untrusted file in an isolated
    // worker with its own small heap (see xlsx-sandbox.ts). Only known
    // columns come back, so a spoofed "organization_id" column is never read.
    const sheet = await readSheetInSandbox(buffer);
    if (sheet.kind === 'too_large') {
      throw new BadRequestException(
        'El archivo es demasiado grande una vez descomprimido. Usa la plantilla y máximo ' +
          `${BULK_IMPORT_MAX_ROWS} filas.`,
      );
    }
    if (sheet.kind === 'invalid') {
      throw new BadRequestException(
        'Archivo no válido. Sube un archivo .xlsx generado con la plantilla.',
      );
    }
    if (sheet.kind === 'no_sheet') {
      throw new BadRequestException('El archivo no tiene ninguna hoja.');
    }

    // Only rows with something in them count (the worker walks the rows the
    // file really has, run-5 H2, and stops keeping them past the cap).
    if (sheet.totalRows > BULK_IMPORT_MAX_ROWS) {
      throw new BadRequestException(
        `El archivo tiene ${sheet.totalRows} filas; el máximo permitido por ` +
          `importación es ${BULK_IMPORT_MAX_ROWS}.`,
      );
    }

    const breedCache = new Map<AnimalSpecies, AnimalBreed[]>();
    const loadBreeds = async (species: AnimalSpecies): Promise<AnimalBreed[]> => {
      const cached = breedCache.get(species);
      if (cached) return cached;
      const rows = await this.animals.listBreeds(species);
      breedCache.set(species, rows);
      return rows;
    };

    const errors: BulkImportRowError[] = [];
    let created = 0;

    for (const { r, cells } of sheet.rows) {
      const cell = (header: string): SheetCell | undefined => cells[header];

      const speciesLabel = cell('Especie');
      const species = mapSpeciesLabel(speciesLabel);
      if (!species) {
        errors.push({
          row: r,
          field: 'Especie',
          message: 'Especie no reconocida (usa Perro, Gato u Otro).',
        });
        continue;
      }

      const { iso: birthDate, invalid: invalidDate } = this.parseBirthDate(
        cell('Fecha de nacimiento'),
      );
      if (invalidDate) {
        errors.push({ row: r, field: 'Fecha de nacimiento', message: 'Fecha inválida.' });
        continue;
      }

      const candidate = {
        name: String(cell('Nombre') ?? '').trim(),
        species,
        sex: mapSexLabel(cell('Sexo')) ?? 'unknown',
        size: mapSizeLabel(cell('Tamaño')) ?? 'medium',
        breedName: String(cell('Raza') ?? '').trim() || undefined,
        birthDate,
        description: String(cell('Descripción') ?? '').trim() || undefined,
        tags: parseTagsCell(cell('Etiquetas')),
      };

      const parsed = bulkImportRowSchema.safeParse(candidate);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const field = String(issue.path[0] ?? '');
        errors.push({
          row: r,
          field: FIELD_LABELS[field] ?? field,
          message: issue.message,
        });
        continue;
      }

      // Breed referenced by NAME (the spreadsheet has no internal ids) — must
      // already exist in the org's catalog. TODO(client): today an unknown
      // breed REJECTS the row; auto-creating it instead is the alternative,
      // left parametrizable per the spec until the client decides.
      let breedId: string | undefined;
      if (parsed.data.breedName) {
        const breeds = await loadBreeds(species);
        const match = breeds.find(
          (b) => b.name.toLowerCase() === parsed.data.breedName!.toLowerCase(),
        );
        if (!match) {
          errors.push({
            row: r,
            field: 'Raza',
            message: `La raza "${parsed.data.breedName}" no existe en el catálogo de la organización.`,
          });
          continue;
        }
        breedId = match.id;
      }

      const input: CreateAnimalInput = {
        name: parsed.data.name,
        species: parsed.data.species,
        sex: parsed.data.sex,
        size: parsed.data.size,
        ...(breedId ? { breedId } : {}),
        ...(parsed.data.birthDate ? { birthDate: parsed.data.birthDate } : {}),
        ...(parsed.data.description ? { description: parsed.data.description } : {}),
        ...(parsed.data.tags && parsed.data.tags.length > 0 ? { tags: parsed.data.tags } : {}),
      };

      try {
        await this.animals.create(actorUserId, input);
        created += 1;
      } catch (error) {
        errors.push({
          row: r,
          message: error instanceof Error ? error.message : 'No se pudo crear el animal.',
        });
      }
    }

    await this.audit.record({
      organizationId,
      actorUserId,
      action: 'animal.bulk_import_completed',
      entityType: 'animal_bulk_import',
      metadata: { totalRows: sheet.totalRows, created, failed: errors.length },
    });

    return { totalRows: sheet.totalRows, created, failed: errors.length, errors };
  }
}
