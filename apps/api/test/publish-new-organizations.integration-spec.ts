import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { purgeOrganizations } from './support/cleanup';
import { completeTestProfile } from './support/profile';
import { LEGAL_ORG, LEGAL_PERSON } from './support/legal';
import { VALID_ADOPTION_QUESTIONNAIRE } from './support/adoption-questionnaire';

/**
 * Publicar sin esperar (owner decision 2026-12-14). A shelter that registers
 * gets its portal address at once and is public from the first minute, marked
 * as new, so it can share its link and receive adoption requests while the
 * platform reviews it. Everything that moves money (donations, campaigns) and
 * the in-person volunteering calls still wait for the platform's approval; a
 * rejected or suspended organization disappears from the public surface.
 */
describe('Publicar sin esperar: new organizations are public, money waits for approval', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const admin = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const createdOrgIds: string[] = [];
  const password = 'password-1234';
  const tag = randomUUID().slice(0, 6);

  interface Actor {
    token: string;
    userId: string;
    orgId: string;
  }

  async function registerOrg(name: string): Promise<Actor> {
    const res = await request(server)
      .post('/auth/register/organization')
      .send({
        ...LEGAL_ORG,
        organizationName: name,
        displayName: 'Owner',
        email: `publish-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    createdOrgIds.push(res.body.user.organizationId);
    return {
      token: res.body.tokens.accessToken,
      userId: res.body.user.id,
      orgId: res.body.user.organizationId,
    };
  }

  const auth = (actor: Actor) => ({ Authorization: `Bearer ${actor.token}` });
  const slugOf = async (actor: Actor): Promise<string> =>
    (await request(server).get('/org/profile').set(auth(actor)).expect(200)).body.slug;

  let shelter: Actor;
  let person: Actor;
  let slug: string;
  let animalId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    server = app.getHttpServer();

    shelter = await registerOrg(`Fundación Ñandú ${tag}`);
    const personRes = await request(server)
      .post('/auth/register/person')
      .send({
        ...LEGAL_PERSON,
        displayName: 'Persona Adoptante',
        email: `publish-person-${randomUUID()}@test.local`,
        password,
      })
      .expect(201);
    createdOrgIds.push(personRes.body.user.organizationId);
    person = {
      token: personRes.body.tokens.accessToken,
      userId: personRes.body.user.id,
      orgId: personRes.body.user.organizationId,
    };
    await completeTestProfile(admin, person.userId);

    slug = await slugOf(shelter);
    const animal = await request(server)
      .post('/animals')
      .set(auth(shelter))
      .send({
        approximateAgeMonths: 12,
        name: 'Ñapa',
        species: 'dog',
        sex: 'female',
        size: 'medium',
      })
      .expect(201);
    animalId = animal.body.id;
  });

  afterAll(async () => {
    await purgeOrganizations(admin, createdOrgIds);
    await admin.$disconnect();
    await app?.close();
  });

  it('registration gives the portal an address made from the name, with a tail when it is taken', async () => {
    expect(slug).toBe(`fundacion-nandu-${tag}`);
    const row = await admin.organization.findUniqueOrThrow({ where: { id: shelter.orgId } });
    expect(row.status).toBe('draft');

    // Same name, another organization (which cannot see the first one under
    // RLS): it still registers, with its own address.
    const twin = await registerOrg(`Fundación Ñandú ${tag}`);
    const twinSlug = await slugOf(twin);
    expect(twinSlug).toMatch(new RegExp(`^fundacion-nandu-${tag}-[0-9a-f]{6}$`));
    expect(twinSlug).not.toBe(slug);
  });

  it('a draft organization is public right away, marked as new', async () => {
    const portal = await request(server).get(`/public/organizations/${slug}`).expect(200);
    expect(portal.body).toMatchObject({ id: shelter.orgId, slug, isNew: true });
    expect(portal.body).not.toHaveProperty('phone');

    const own = await request(server).get(`/public/organizations/${slug}/animals`).expect(200);
    expect(own.body.items.map((a: { id: string }) => a.id)).toContain(animalId);
    await request(server).get(`/public/organizations/${slug}/animals/${animalId}`).expect(200);

    const global = await request(server).get('/public/animals?limit=50').expect(200);
    expect(global.body.data.some((a: { id: string }) => a.id === animalId)).toBe(true);
  });

  it('a person can ask to adopt an animal of a draft organization', async () => {
    const res = await request(server)
      .post('/adoptions')
      .set(auth(person))
      .send({
        animalId,
        organizationId: shelter.orgId,
        animalSnapshot: { animalId, name: 'Ñapa', species: 'dog' },
        applicant: { fullName: 'Adoptante Demo', email: 'adoptante@test.local' },
        message: 'Tengo patio, tiempo y experiencia con perros rescatados; quiero darle un hogar.',
        questionnaire: VALID_ADOPTION_QUESTIONNAIRE,
      })
      .expect(201);
    expect(res.body).toMatchObject({ status: 'new', organizationId: shelter.orgId });
  });

  it('money and volunteering still wait for approval', async () => {
    await request(server)
      .post('/donations')
      .set(auth(person))
      .send({
        organizationId: shelter.orgId,
        intendedAmount: 50000,
        idempotencyKey: `publish-${randomUUID()}`,
      })
      .expect(409);

    const campaigns = await request(server)
      .get(`/public/organizations/${slug}/campaigns`)
      .expect(200);
    expect(campaigns.body.items).toEqual([]);
    const volunteering = await request(server)
      .get(`/public/organizations/${slug}/volunteer-opportunities`)
      .expect(200);
    expect(volunteering.body.items).toEqual([]);

    const directory = await request(server).get('/public/donations/directory').expect(200);
    expect(directory.body.items.some((o: { id: string }) => o.id === shelter.orgId)).toBe(false);
  });

  it('once approved it is no longer marked as new', async () => {
    await admin.organization.update({
      where: { id: shelter.orgId },
      data: { status: 'approved', statusChangedAt: new Date() },
    });
    const portal = await request(server).get(`/public/organizations/${slug}`).expect(200);
    expect(portal.body.isNew).toBe(false);
  });

  it.each(['rejected', 'suspended'])(
    'a %s organization disappears from the public surface',
    async (status) => {
      await admin.organization.update({ where: { id: shelter.orgId }, data: { status } });
      await request(server).get(`/public/organizations/${slug}`).expect(404);
      await request(server).get(`/public/organizations/${slug}/animals/${animalId}`).expect(404);
      const global = await request(server).get('/public/animals?limit=50').expect(200);
      expect(global.body.data.some((a: { id: string }) => a.id === animalId)).toBe(false);
    },
  );
});
