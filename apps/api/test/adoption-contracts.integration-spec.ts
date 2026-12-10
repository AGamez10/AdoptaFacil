import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import {
  NOTIFICATION_PORT,
  type NotificationMessage,
} from '../src/core/notifications/notification.port';
import { AdoptionContractCopyService } from '../src/modules/adoptions/adoption-contract-copy.service';
import { purgeOrganizations } from './support/cleanup';
import { completeTestProfile } from './support/profile';
import { approveTestOrganization } from './support/organization-status';
import { LEGAL_PERSON, LEGAL_ORG } from './support/legal';
import { VALID_ADOPTION_QUESTIONNAIRE } from './support/adoption-questionnaire';

/** A minimal but genuinely valid 1x1 PNG — `embedPng` must accept it. Same
 *  constant already used by `legal-representative`/`volunteering` specs. */
const SIGNATURE_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

/** Otra imagen PNG válida (2x2), distinta de la anterior — para registrar un
 *  representante legal NUEVO y comprobar que el contrato ya firmado conserva
 *  la firma de quien firmó. */
const SECOND_SIGNATURE_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGPgEpHTMLJhcAuISsmrAAAPGAMNu2WgUwAAAABJRU5ErkJggg==';

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const binaryParser = (res: any, cb: (err: Error | null, body: Buffer) => void): void => {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

/**
 * M04 adoption CONTRACT + REAL legal text + REAL signatures (T-028b, RF11,
 * nuevo requerimiento): after a request is APPROVED, the owning org generates
 * the contract (auto-filled with data the system already has: org NIT/
 * domicilio, animal raza/sexo/edad, adoptante cédula/domicilio), fills in the
 * NEW fields (peso, estado de salud), the REPRESENTATIVE signs first — reusing
 * the org's already-registered legal representative signature (requerimiento
 * #16), never drawing a new one — only THEN can the contract be sent to the
 * adopter, who signs by drawing/uploading their own signature image. Sealed
 * (hash, immutable) once both have signed; downloadable as a real PDF at any
 * point. Verifies role gating, the sign-order gate, immutability, audit, and
 * cross-org isolation (RLS + gating).
 */
describe('Adoption contracts (M04: contract + signature, nuevo requerimiento)', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const admin = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const orgIds: string[] = [];
  const password = 'password-1234';
  const longMessage = 'Tengo hogar y experiencia; quiero adoptar responsablemente a este animal.';

  let refugeToken = '';
  let refugeOrgId = '';
  const personEmail = `t028b-p-${randomUUID()}@test.local`;
  let personToken = '';
  let personUserId = '';
  let otherToken = '';
  let otherOrgId = '';
  const refugeEmail = `t028b-refuge-${randomUUID()}@test.local`;
  // Correos "enviados": se reemplaza el NotificationPort por un registrador.
  const sentEmails: NotificationMessage[] = [];
  const contractCopies = (): NotificationMessage[] =>
    sentEmails.filter((m) => m.subject.startsWith('Copia firmada'));
  let animalId = '';
  let requestId = '';
  let contractId = '';
  let orgSignerId = '';
  let adopterSignerId = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(NOTIFICATION_PORT)
      .useValue({
        send: async (message: NotificationMessage) => {
          sentEmails.push(message);
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    server = app.getHttpServer();

    const refuge = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: 'Refugio Contrato',
        displayName: 'Owner Refugio',
        email: refugeEmail,
        password,
      })
      .expect(201);
    refugeToken = refuge.body.tokens.accessToken;
    refugeOrgId = refuge.body.user.organizationId;
    await approveTestOrganization(admin, refugeOrgId);
    orgIds.push(refugeOrgId);

    // Auto-rellenado: NIT + domicilio de la organización.
    await request(server)
      .put('/org/profile')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({
        nit: `900${randomUUID().replace(/\D/g, '').slice(0, 6)}-1`,
        location: {
          country: 'Colombia',
          department: 'Cundinamarca',
          city: 'Bogotá',
          address: 'Calle 1 # 2-3',
        },
      })
      .expect(200);

    // Representante legal — requerimiento #16; la firma del contrato lo reutiliza.
    await request(server)
      .post('/org/legal-representative')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({
        role: 'legal_representative',
        fullName: 'María Fernanda Gómez',
        documentType: 'cedula_ciudadania',
        documentNumber: '52.741.900',
        position: 'Directora ejecutiva',
        signatureBase64: SIGNATURE_PNG,
        signatureContentType: 'image/png',
      })
      .expect(201);

    const person = await request(server)
      .post('/auth/register/person')
      .send({
        ...LEGAL_PERSON,
        displayName: 'Persona Adoptante',
        email: personEmail,
        password,
      })
      .expect(201);
    personToken = person.body.tokens.accessToken;
    personUserId = person.body.user.id;
    orgIds.push(person.body.user.organizationId);
    // Auto-rellenado: cédula + domicilio del adoptante.
    await completeTestProfile(admin, personUserId);

    const other = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: 'Otro Refugio',
        displayName: 'Owner Otro',
        email: `t028b-other-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    otherToken = other.body.tokens.accessToken;
    otherOrgId = other.body.user.organizationId;
    orgIds.push(otherOrgId);

    const animal = await request(server)
      .post('/animals')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({
        name: 'Firulais',
        species: 'dog',
        sex: 'male',
        size: 'medium',
        approximateAgeMonths: 24,
      })
      .expect(201);
    animalId = animal.body.id;

    // Person applies, org drives the request to `approved`.
    const req = await request(server)
      .post('/adoptions')
      .set('Authorization', `Bearer ${personToken}`)
      .send({
        animalId,
        organizationId: refugeOrgId,
        animalSnapshot: { animalId, name: 'Firulais', species: 'dog' },
        applicant: { fullName: 'Persona Adoptante', email: 'adoptante@test.local' },
        message: longMessage,
        questionnaire: VALID_ADOPTION_QUESTIONNAIRE,
      })
      .expect(201);
    requestId = req.body.id;

    await request(server)
      .post(`/adoptions/${requestId}/transitions`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ targetStatus: 'in_review' })
      .expect(201);
    await request(server)
      .post(`/adoptions/${requestId}/transitions`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ targetStatus: 'approved', reason: 'Perfil idóneo' })
      .expect(201);
  });

  afterAll(async () => {
    await purgeOrganizations(admin, orgIds);
    await admin.$disconnect();
    await app.close();
  });

  it('generates the contract in draft, auto-filled with data the system already has', async () => {
    const res = await request(server)
      .post('/adoptions/contracts')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ requestId })
      .expect(201);
    expect(res.body.status).toBe('draft');
    expect(res.body.organizationId).toBe(refugeOrgId);
    contractId = res.body.id;

    const roles = res.body.signers.map((s: { role: string }) => s.role);
    expect(roles).toContain('organization_representative');
    expect(roles).toContain('adopter');
    orgSignerId = res.body.signers.find(
      (s: { role: string }) => s.role === 'organization_representative',
    ).id;
    adopterSignerId = res.body.signers.find((s: { role: string }) => s.role === 'adopter').id;

    const { data } = res.body.payload;
    expect(data.organizationAddress).toMatch(/Calle 1/);
    expect(data.organizationNit).toMatch(/^900/);
    expect(data.animalSex).toBe('male');
    expect(data.animalAgeYears).toBe(2);
    expect(data.adopterDocumentNumber).toBe('1000000000');
    // The request already asked the document type: the contract takes it from there.
    expect(data.adopterDocumentType).toBe('CC');
    expect(data.adopterAddress).toMatch(/Bogotá/);
    // Plantilla v2 (texto revisado): la organización real como cedente (no
    // "Adopta Fácil"), 12 meses de seguimiento con el plan ligero por defecto
    // y la edad mínima de firma (18 si el entorno no fija otra).
    expect(res.body.payload.templateVersion).toBe('v2');
    expect(data.organizationName).toBe('Refugio Contrato');
    expect(data.followUpMonths).toBe(12);
    expect(data.followUpPlan).toBe('light');
    expect(data.minimumSignerAge).toBe(18);
    // Lo nuevo (peso/estado de salud) NO existe en ningún otro lugar del
    // sistema — queda sin llenar hasta que la organización lo diligencie.
    expect(data.weightKg).toBeUndefined();
    expect(data.healthStatusAtDelivery).toBeUndefined();

    // The T-028a seam is materialized on the request.
    const contractForReq = await request(server)
      .get(`/adoptions/contracts/by-request/${requestId}`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .expect(200);
    expect(contractForReq.body.id).toBe(contractId);

    // Bug real reportado: la imagen de firma de un firmante que AÚN no ha
    // firmado devuelve 404 — esa respuesta debe llevar `Cache-Control:
    // no-store`, o un navegador la cachea y la sigue sirviendo aunque esa
    // parte YA haya firmado en una visita posterior a la misma URL.
    const notSignedYet = await request(server)
      .get(`/adoptions/contracts/org/${contractId}/signatures/${orgSignerId}/image`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .expect(404);
    expect(notSignedYet.headers['cache-control']).toBe('no-store');
  });

  it('denies generation/management to a person without an org role (deny-by-default, 403)', async () => {
    await request(server)
      .post('/adoptions/contracts')
      .set('Authorization', `Bearer ${personToken}`)
      .send({ requestId })
      .expect(403);
    await request(server)
      .post(`/adoptions/contracts/${contractId}/transitions`)
      .set('Authorization', `Bearer ${personToken}`)
      .send({ targetStatus: 'cancelled' })
      .expect(403);
    await request(server)
      .patch(`/adoptions/contracts/${contractId}/data`)
      .set('Authorization', `Bearer ${personToken}`)
      .send({ weightKg: 10 })
      .expect(403);
  });

  it('diligenciar los datos: PATCH llena peso + estado de salud (y corrige cualquier otro campo)', async () => {
    const res = await request(server)
      .patch(`/adoptions/contracts/${contractId}/data`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ weightKg: 18.5, healthStatusAtDelivery: 'Sano, vacunado y esterilizado.' })
      .expect(200);
    expect(res.body.payload.data.weightKg).toBe(18.5);
    expect(res.body.payload.data.healthStatusAtDelivery).toBe('Sano, vacunado y esterilizado.');
    // El resto de los datos auto-rellenados no se pierde con un PATCH parcial.
    expect(res.body.payload.data.animalSex).toBe('male');
  });

  it('no deja firmar ni enviar a firmas un contrato sin los datos obligatorios (422, en lenguaje llano)', async () => {
    // Deja el peso en blanco (null borra el dato): el contrato queda incompleto.
    const cleared = await request(server)
      .patch(`/adoptions/contracts/${contractId}/data`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ weightKg: null })
      .expect(200);
    expect(cleared.body.payload.data.weightKg).toBeUndefined();

    const res = await request(server)
      .post(`/adoptions/contracts/${contractId}/signatures`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ signerId: orgSignerId })
      .expect(422);
    expect(res.body.error).toBe('CONTRACT_DATA_INCOMPLETE');
    expect(res.body.message).toMatch(/Faltan datos obligatorios del contrato: .*Peso \(kg\)/);
    expect(res.body.missing).toContain('weightKg');

    await request(server)
      .patch(`/adoptions/contracts/${contractId}/data`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ weightKg: 18.5, signatureCity: 'Bogotá' })
      .expect(200);
  });

  it('punto 11: un dato inválido se explica en español llano, sin jerga técnica', async () => {
    const res = await request(server)
      .patch(`/adoptions/contracts/${contractId}/data`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ weightKg: 900, followUpMonths: 0 })
      .expect(400);
    const text = JSON.stringify(res.body.message);
    expect(text).toContain('Revisa el peso: no puede pasar de 500 kg.');
    expect(text).toContain('El seguimiento debe durar al menos 1 mes.');
    expect(text).not.toMatch(/expected|token|invalid/i);
  });

  it('orden de firmas reforzado: no se puede enviar a firmas antes de que el representante firme (409)', async () => {
    await request(server)
      .post(`/adoptions/contracts/${contractId}/transitions`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ targetStatus: 'pending_signatures' })
      .expect(409);
  });

  it('bloquea firmar como representante si la organización nunca registró uno', async () => {
    // Org completamente distinta, sin representante legal registrado.
    const bare = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: 'Refugio Sin Representante',
        displayName: 'Owner Bare',
        email: `t028b-bare-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    orgIds.push(bare.body.user.organizationId);
    await approveTestOrganization(admin, bare.body.user.organizationId);
    const bareToken = bare.body.tokens.accessToken;

    const bareAnimal = await request(server)
      .post('/animals')
      .set('Authorization', `Bearer ${bareToken}`)
      .send({
        approximateAgeMonths: 12,
        name: 'Luna',
        species: 'cat',
        sex: 'female',
        size: 'small',
      })
      .expect(201);
    const bareReq = await request(server)
      .post('/adoptions')
      .set('Authorization', `Bearer ${personToken}`)
      .send({
        animalId: bareAnimal.body.id,
        organizationId: bare.body.user.organizationId,
        animalSnapshot: { animalId: bareAnimal.body.id, name: 'Luna', species: 'cat' },
        applicant: { fullName: 'Persona Adoptante', email: 'adoptante@test.local' },
        message: longMessage,
        questionnaire: VALID_ADOPTION_QUESTIONNAIRE,
      })
      .expect(201);
    await request(server)
      .post(`/adoptions/${bareReq.body.id}/transitions`)
      .set('Authorization', `Bearer ${bareToken}`)
      .send({ targetStatus: 'in_review' })
      .expect(201);
    await request(server)
      .post(`/adoptions/${bareReq.body.id}/transitions`)
      .set('Authorization', `Bearer ${bareToken}`)
      .send({ targetStatus: 'approved' })
      .expect(201);
    // P0-2: sin nadie registrado para firmar por la organización, el contrato
    // ni siquiera se genera (antes se generaba y luego fallaba la firma).
    const blocked = await request(server)
      .post('/adoptions/contracts')
      .set('Authorization', `Bearer ${bareToken}`)
      .send({ requestId: bareReq.body.id })
      .expect(409);
    expect(blocked.body.message).toMatch(/registra quién firma/i);
  });

  it('firma el representante EN BORRADOR (reutiliza la firma ya registrada, sin dibujar nada nuevo)', async () => {
    const res = await request(server)
      .post(`/adoptions/contracts/${contractId}/signatures`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ signerId: orgSignerId }) // sin signatureBase64 — no hace falta
      .expect(201);
    expect(res.body.status).toBe('draft'); // aún no se envía solo por firmar
    const repSigner = res.body.signers.find((s: { id: string }) => s.id === orgSignerId);
    expect(repSigner.signedAt).toBeTruthy();
    expect(repSigner.fullName).toBe('María Fernanda Gómez'); // reemplazó el placeholder
    // No se duplica el archivo: se congela la referencia a la firma YA
    // registrada del representante que firmó (para que un cambio posterior de
    // representante no altere el contrato).
    const registered = await admin.legalRepresentative.findFirst({
      where: { organizationId: refugeOrgId },
      orderBy: { signedAt: 'desc' },
    });
    expect(repSigner.signatureFileRef).toBe(registered?.signatureFileRef);
    expect(repSigner.signatureHash).toBe(registered?.signatureHash);
  });

  it('una vez firmado el representante, el contenido queda congelado (PATCH de datos → 409)', async () => {
    await request(server)
      .patch(`/adoptions/contracts/${contractId}/data`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ weightKg: 99 })
      .expect(409);
  });

  it('el adoptante no puede firmar mientras el contrato sigue en borrador (409)', async () => {
    await request(server)
      .post(`/adoptions/contracts/${contractId}/signatures`)
      .set('Authorization', `Bearer ${personToken}`)
      .send({ signerId: adopterSignerId, signatureBase64: SIGNATURE_PNG })
      .expect(409);
  });

  it('ahora sí se puede enviar a firmas (el representante ya firmó)', async () => {
    const res = await request(server)
      .post(`/adoptions/contracts/${contractId}/transitions`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ targetStatus: 'pending_signatures' })
      .expect(201);
    expect(res.body.status).toBe('pending_signatures');
  });

  it('run-final B14: a signature write built from a stale copy never erases a committed signature', async () => {
    const [current] = await admin.$queryRaw<Array<{ signers: Array<Record<string, unknown>> }>>`
      SELECT signers FROM adoption_contracts WHERE id = ${contractId}::uuid`;
    const rep = current!.signers.find((s) => s.role === 'organization_representative')!;
    expect(rep.signedAt).toBeTruthy();
    // Lo que escribiría una firma concurrente que leyó el contrato antes de la del representante.
    const stale = current!.signers.map((s) =>
      s.id === rep.id
        ? { ...s, signedAt: null, signatureId: null }
        : { ...s, signedAt: new Date().toISOString(), signatureId: 'stale' },
    );
    const adopter = current!.signers.find((s) => s.id === adopterSignerId)!;
    const applied = await admin.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM adoption_contract_apply_signatures(
        ${contractId}::uuid, ${adopter.userId as string}::uuid,
        ${JSON.stringify(stale)}::jsonb, false, NULL)`;
    expect(applied).toHaveLength(0);
    const [after] = await admin.$queryRaw<Array<{ signers: Array<Record<string, unknown>> }>>`
      SELECT signers FROM adoption_contracts WHERE id = ${contractId}::uuid`;
    expect(after!.signers).toEqual(current!.signers);
  });

  it('el adoptante DEBE dibujar/subir su firma — sin ella, 400', async () => {
    await request(server)
      .post(`/adoptions/contracts/${contractId}/signatures`)
      .set('Authorization', `Bearer ${personToken}`)
      .send({ signerId: adopterSignerId })
      .expect(400);
  });

  it('rechaza una "firma" que no es una imagen PNG o JPG (400)', async () => {
    await request(server)
      .post(`/adoptions/contracts/${contractId}/signatures`)
      .set('Authorization', `Bearer ${personToken}`)
      .send({
        signerId: adopterSignerId,
        signatureBase64: Buffer.from('<svg onload="x()"></svg>').toString('base64'),
        signatureContentType: 'image/png',
      })
      .expect(400);
    expect(contractCopies()).toHaveLength(0);
  });

  it('el adoptante firma dibujando/subiendo su imagen → el contrato SELLA (hash + inmutable)', async () => {
    const sealed = await request(server)
      .post(`/adoptions/contracts/${contractId}/signatures`)
      .set('Authorization', `Bearer ${personToken}`)
      .send({
        signerId: adopterSignerId,
        signatureBase64: SIGNATURE_PNG,
        signatureContentType: 'image/png',
      })
      .expect(201);
    expect(sealed.body.status).toBe('signed');
    expect(sealed.body.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(sealed.body.signedAt).toBeTruthy();
    const adopterSigner = sealed.body.signers.find((s: { id: string }) => s.id === adopterSignerId);
    expect(adopterSigner.signatureHash).toMatch(/^[0-9a-f]{64}$/);
    expect(adopterSigner.signatureFileRef).toEqual(expect.any(String));
  });

  it('al sellarse, cada parte recibe UNA copia del contrato en PDF por correo', async () => {
    const copies = contractCopies();
    expect(copies.map((m) => m.to).sort()).toEqual(
      // Audit run-4 F2: the adopter's copy goes to the ACCOUNT address, not the typed one.
      [personEmail, refugeEmail.toLowerCase()].sort(),
    );
    for (const message of copies) {
      expect(message.attachments).toHaveLength(1);
      const [attachment] = message.attachments ?? [];
      expect(attachment.contentType).toBe('application/pdf');
      expect(attachment.filename).toMatch(/^contrato-adopcion-firulais-[0-9a-f]{8}\.pdf$/);
      expect(attachment.content.subarray(0, 5).toString('utf8')).toBe('%PDF-');
      expect(message.html).toContain('Firulais');
      expect(message.body).toContain(`/adopciones/contratos/${contractId}`);
      // Branded template from the superadmin catalog (role label + document hash).
      expect(message.template?.event).toBe('adoption.contract_signed');
      expect(message.template?.data.huella).toMatch(/^[0-9a-f]{64}$/);
      expect(['adoptante', 'representante de la organización']).toContain(
        message.template?.data.rol,
      );
      expect(message.idempotencyKey).toContain(contractId);
    }

    // Trazabilidad sin datos personales: un evento por firmante, solo id y rol.
    const events = await admin.auditLog.findMany({
      where: { entityId: contractId, action: 'adoption.contract.copy_sent' },
    });
    expect(events).toHaveLength(2);
    for (const e of events) {
      expect(Object.keys(e.metadata as object).sort()).toEqual(['role', 'signerId']);
      expect(JSON.stringify(e.metadata)).not.toContain('@');
    }
  });

  it('reintentar el envío (incluso en paralelo) nunca duplica la copia', async () => {
    const copier = app.get(AdoptionContractCopyService);
    const results = await Promise.all([
      copier.dispatch(refugeOrgId, contractId),
      copier.dispatch(refugeOrgId, contractId),
      copier.dispatch(refugeOrgId, contractId),
    ]);
    expect(results.every((r) => r.sent === 0 && r.alreadySent === 2)).toBe(true);
    expect(contractCopies()).toHaveLength(2);
  });

  it('otra organización no puede disparar el envío de un contrato ajeno', async () => {
    const copier = app.get(AdoptionContractCopyService);
    const result = await copier.dispatch(otherOrgId, contractId);
    expect(result).toEqual({ sent: 0, alreadySent: 0, skipped: 'not_found' });
    expect(contractCopies()).toHaveLength(2);
  });

  it('la firma del representante queda congelada aunque la organización cambie de representante legal', async () => {
    const contract = await request(server)
      .get(`/adoptions/contracts/org/${contractId}`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .expect(200);
    const repSigner = contract.body.signers.find((s: { id: string }) => s.id === orgSignerId);
    // La firma registrada se normaliza a PNG al guardarla: el contrato congela
    // el hash de ESA firma (la del representante al momento de firmar).
    const current = await request(server)
      .get('/org/legal-representative')
      .set('Authorization', `Bearer ${refugeToken}`)
      .expect(200);
    const registered = current.body.find(
      (r: { role: string }) => r.role === 'legal_representative',
    );
    expect(repSigner.signatureHash).toBe(registered.signatureHash);

    await request(server)
      .post('/org/legal-representative')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({
        role: 'legal_representative',
        fullName: 'Nuevo Representante',
        documentType: 'cedula_ciudadania',
        documentNumber: '80.111.222',
        position: 'Director',
        signatureBase64: SECOND_SIGNATURE_PNG,
        signatureContentType: 'image/png',
      })
      .expect(201);

    const image = await request(server)
      .get(`/adoptions/contracts/org/${contractId}/signatures/${orgSignerId}/image`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .buffer()
      .parse(binaryParser)
      .expect(200);
    expect(sha256(image.body as Buffer)).toBe(repSigner.signatureHash);
  });

  it('cannot sign the same part twice, nor sign for someone else', async () => {
    await request(server)
      .post(`/adoptions/contracts/${contractId}/signatures`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ signerId: orgSignerId })
      .expect(409);
  });

  it('is IMMUTABLE once signed: managing/editing a signed contract → 409', async () => {
    await request(server)
      .post(`/adoptions/contracts/${contractId}/transitions`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ targetStatus: 'cancelled' })
      .expect(409);
    await request(server)
      .patch(`/adoptions/contracts/${contractId}/data`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ weightKg: 1 })
      .expect(409);
  });

  it('descarga el contrato sellado como un PDF real, con ambas firmas embebidas', async () => {
    const pdf = await request(server)
      .get(`/adoptions/contracts/${contractId}/pdf`)
      .set('Authorization', `Bearer ${personToken}`)
      .buffer()
      .parse(binaryParser)
      .expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    const bytes = pdf.body as Buffer;
    expect(bytes.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(500);
  });

  it('cualquier org manager (no solo quien generó el contrato) también puede descargar el PDF', async () => {
    const pdf = await request(server)
      .get(`/adoptions/contracts/org/${contractId}/pdf`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .buffer()
      .parse(binaryParser)
      .expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
  });

  it('nuevo requerimiento: la vista en pantalla puede pedir la imagen REAL de cada firma (no solo el nombre)', async () => {
    const asOrg = await request(server)
      .get(`/adoptions/contracts/org/${contractId}/signatures/${orgSignerId}/image`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .buffer()
      .parse(binaryParser)
      .expect(200);
    expect(asOrg.headers['content-type']).toContain('image/png');
    expect(asOrg.headers['cache-control']).toBe('no-store');
    expect(asOrg.body.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a'); // magic bytes PNG

    // El ADOPTANTE también puede ver la firma del REPRESENTANTE (y viceversa)
    // — ambas partes del mismo contrato, no solo la propia.
    const repSeenByAdopter = await request(server)
      .get(`/adoptions/contracts/${contractId}/signatures/${orgSignerId}/image`)
      .set('Authorization', `Bearer ${personToken}`)
      .buffer()
      .parse(binaryParser)
      .expect(200);
    expect(repSeenByAdopter.headers['content-type']).toContain('image/png');

    const adopterSeenByOrg = await request(server)
      .get(`/adoptions/contracts/${contractId}/signatures/${adopterSignerId}/image`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .buffer()
      .parse(binaryParser)
      .expect(200);
    expect(adopterSeenByOrg.headers['content-type']).toContain('image/png');
  });

  it('otra organización no puede leer las imágenes de firma (RLS + gating)', async () => {
    await request(server)
      .get(`/adoptions/contracts/org/${contractId}/signatures/${orgSignerId}/image`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);
    await request(server)
      .get(`/adoptions/contracts/${contractId}/signatures/${orgSignerId}/image`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);
  });

  it('audits generation, data updates, each signature and the sealing (append-only, UTC)', async () => {
    const events = await admin.auditLog.findMany({
      where: { entityId: contractId, entityType: 'adoption_contract' },
    });
    const actions = events.map((e) => e.action);
    expect(actions).toContain('adoption.contract.generated');
    expect(actions).toContain('adoption.contract.data_updated');
    expect(actions).toContain('adoption.contract.signed');
    expect(actions).toContain('adoption.contract.sealed');
    expect(events.every((e) => !Number.isNaN(e.createdAt.getTime()))).toBe(true);
  });

  it('never exposes the contract to another organization (RLS + gating)', async () => {
    await request(server)
      .get(`/adoptions/contracts/by-request/${requestId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);
    await request(server)
      .get(`/adoptions/contracts/${contractId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);
  });

  it('run-final M6: when a new representative signs a draft made under the previous one, the copy goes to the new one', async () => {
    // B entra como Owner por invitación.
    const bEmail = `t028b-repb-${randomUUID()}@test.local`;
    await request(server)
      .post('/org/invitations')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ email: bEmail, role: 'owner' })
      .expect(201);
    const invite = [...sentEmails].reverse().find((m) => m.to === bEmail);
    const match = invite?.body.match(/\/invitacion#token=([A-Za-z0-9_%-]+)/);
    expect(match).toBeTruthy();
    const accepted = await request(server)
      .post('/auth/invitations/accept')
      .send({
        token: decodeURIComponent((match as RegExpMatchArray)[1]),
        displayName: 'Representante B',
        password,
        ...LEGAL_ORG,
      })
      .expect(201);
    const bToken = accepted.body.tokens.accessToken as string;

    // Un contrato nuevo, generado mientras el representante registrado es A.
    const animal = await request(server)
      .post('/animals')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ name: 'Toby', species: 'dog', sex: 'male', size: 'small', approximateAgeMonths: 12 })
      .expect(201);
    const req = await request(server)
      .post('/adoptions')
      .set('Authorization', `Bearer ${personToken}`)
      .send({
        animalId: animal.body.id,
        organizationId: refugeOrgId,
        animalSnapshot: { animalId: animal.body.id, name: 'Toby', species: 'dog' },
        applicant: { fullName: 'Persona Adoptante', email: 'adoptante@test.local' },
        message: longMessage,
        questionnaire: VALID_ADOPTION_QUESTIONNAIRE,
      })
      .expect(201);
    for (const targetStatus of ['in_review', 'approved']) {
      await request(server)
        .post(`/adoptions/${req.body.id}/transitions`)
        .set('Authorization', `Bearer ${refugeToken}`)
        .send({ targetStatus })
        .expect(201);
    }
    const generated = await request(server)
      .post('/adoptions/contracts')
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ requestId: req.body.id })
      .expect(201);
    const repId = generated.body.signers.find(
      (s: { role: string }) => s.role === 'organization_representative',
    ).id as string;
    await request(server)
      .patch(`/adoptions/contracts/${generated.body.id}/data`)
      .set('Authorization', `Bearer ${refugeToken}`)
      .send({ weightKg: 9, healthStatusAtDelivery: 'Sano.' })
      .expect(200);

    // B pasa a ser el representante legal y firma la parte de la organización.
    await request(server)
      .post('/org/legal-representative')
      .set('Authorization', `Bearer ${bToken}`)
      .send({
        role: 'legal_representative',
        fullName: 'Representante B',
        documentType: 'cedula_ciudadania',
        documentNumber: '80.333.444',
        position: 'Presidente',
        signatureBase64: SECOND_SIGNATURE_PNG,
        signatureContentType: 'image/png',
      })
      .expect(201);
    const signed = await request(server)
      .post(`/adoptions/contracts/${generated.body.id}/signatures`)
      .set('Authorization', `Bearer ${bToken}`)
      .send({ signerId: repId })
      .expect(201);
    const rep = signed.body.signers.find((s: { id: string }) => s.id === repId);
    expect(rep).toMatchObject({ fullName: 'Representante B' });
    // La copia sellada se envía al correo guardado del firmante: debe ser el de B.
    const row = await admin.adoptionContract.findUniqueOrThrow({
      where: { id: generated.body.id },
    });
    const stored = (row.signers as Array<{ id: string; email?: string }>).find(
      (s) => s.id === repId,
    );
    expect(stored?.email).toBe(bEmail.toLowerCase());
    expect(stored?.email).not.toBe(refugeEmail.toLowerCase());
  });
});
