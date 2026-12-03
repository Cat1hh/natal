import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import { AdminError, createAdminRouter, resolveEventAccess } from '../admin.js';

// Banco simulado: dono da Kingdom é o usuário 1; 2 é moderador da comunidade; 3 é editor; 4 modera só o Natal.
function fakeStore() {
  const communities = {
    thekingdom: { slug: 'thekingdom', name: 'The Kingdom', ownerUserId: '1', events: [{ id: 'natal-2026', slug: 'natal', title: 'Natal', status: 'live', path: '/comunidade/thekingdom/natal' }] },
    heaven: { slug: 'heaven', name: 'Heaven', ownerUserId: null, events: [] },
  };
  const staff = { 'thekingdom:2': 'moderator', 'thekingdom:3': 'editor', 'thekingdom:5': 'revoked' };
  const eventStaff = { 'thekingdom:natal:4': 'moderator', 'thekingdom:natal:6': 'revoked' };
  const saved = [];
  return {
    saved,
    community: async (slug) => communities[slug] || null,
    communities: async () => Object.values(communities),
    role: async (id, slug) => staff[`${slug}:${id}`] || null,
    eventRole: async (id, slug, eventId) => eventStaff[`${slug}:${eventId}:${id}`] || null,
    eventStaffOf: async (id) => Object.entries(eventStaff)
      .filter(([key, role]) => key.endsWith(`:${id}`) && role !== 'revoked')
      .map(([key, role]) => ({ community_slug: key.split(':')[0], event_id: key.split(':')[1], role })),
    async managed(user, platform) {
      if (platform) return Object.values(communities).map((c) => ({ slug: c.slug, name: c.name, role: 'admin' }));
      return Object.values(communities).flatMap((c) => {
        const role = String(c.ownerUserId) === String(user.id) ? 'owner' : staff[`${c.slug}:${user.id}`];
        return role && role !== 'revoked' ? [{ slug: c.slug, name: c.name, role }] : [];
      });
    },
    events: async () => [{ id: 'torneio' }],
    user: async (id) => ({ id }),
    membership: async () => ({ status: 'active' }),
    saveEventTeam: async (...args) => { saved.push(args); },
  };
}
const isPlatformAdmin = (user) => user?.id === 'vulpora';
const access = (store, id, slug = 'thekingdom', eventId) => resolveEventAccess({ store, user: id ? { id } : null, isPlatformAdmin, slug, eventId });

test('ordem de acesso ao evento: Vulpora > comunidade > evento', async () => {
  const store = fakeStore();
  assert.deepEqual(await access(store, 'vulpora'), { level: 'platform', role: 'admin' });
  assert.deepEqual(await access(store, '1'), { level: 'community', role: 'owner' });
  assert.deepEqual(await access(store, '2'), { level: 'community', role: 'moderator' });
  assert.deepEqual(await access(store, '4'), { level: 'event', role: 'moderator' });
});

test('editor, função revogada, outra comunidade e visitante não moderam o evento', async () => {
  const store = fakeStore();
  assert.equal(await access(store, '3'), null, 'editor cuida do visual, não da moderação');
  assert.equal(await access(store, '5'), null, 'equipe revogada');
  assert.equal(await access(store, '6'), null, 'equipe de evento revogada');
  assert.equal(await access(store, '4', 'heaven'), null, 'equipe do Natal da Kingdom não modera a Heaven');
  assert.equal(await access(store, '4', 'thekingdom', 'torneio'), null, 'equipe do Natal não modera outro evento');
  assert.equal(await access(store, '9'), null);
  assert.equal(await access(store, null), null);
  assert.equal(await access(store, '2', 'inexistente'), null);
  assert.equal(await access(store, '2', 'thekingdom', '../natal'), null);
});

test('sem a migração de equipe de evento, só a Vulpora e a comunidade continuam com acesso', async () => {
  const store = { ...fakeStore(), eventRole: async () => { throw new AdminError(503, 'sem migração'); } };
  assert.equal(await access(store, '4'), null);
  assert.equal((await access(store, '2')).level, 'community');
});

async function withRouter(store, userId, fn) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = userId ? { id: userId } : null; next(); });
  app.use('/api', createAdminRouter({ store, isPlatformAdmin, missionPoints: [] }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await fn(`http://127.0.0.1:${server.address().port}/api`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('/api/admin/access lista só os painéis que a conta pode abrir', async () => {
  const store = fakeStore();
  await withRouter(store, '4', async (base) => {
    const body = await (await fetch(`${base}/admin/access`)).json();
    assert.equal(body.platform, false);
    assert.deepEqual(body.communities, []);
    assert.deepEqual(body.events, [{ slug: 'thekingdom', name: 'The Kingdom', eventId: 'natal', role: 'moderator' }]);
  });
  await withRouter(store, '2', async (base) => {
    const body = await (await fetch(`${base}/admin/access`)).json();
    assert.equal(body.communities.length, 1);
    assert.equal(body.communities[0].role, 'moderator');
    assert.equal(body.communities[0].permissions.moderation, true);
    assert.equal(body.communities[0].permissions.team, false);
  });
  await withRouter(store, null, async (base) => {
    assert.equal((await fetch(`${base}/admin/access`)).status, 401);
  });
});

test('equipe do evento: só quem gerencia a equipe da comunidade adiciona, e só em eventos dela', async () => {
  const store = fakeStore();
  const put = (base, eventId, userId, role = 'moderator') => fetch(`${base}/communities/thekingdom/admin/events/${eventId}/team/${userId}`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role }),
  });
  await withRouter(store, '1', async (base) => {
    assert.equal((await put(base, 'natal', '7')).status, 200);
    assert.equal((await put(base, 'torneio', '7', 'admin')).status, 200, 'evento criado pelo painel');
    assert.equal((await put(base, 'outro', '7')).status, 404);
    assert.equal((await put(base, 'natal', '7', 'owner')).status, 400);
    assert.equal((await put(base, 'natal', '1')).status, 409, 'não altera a si mesmo');
  });
  await withRouter(store, '2', async (base) => {
    assert.equal((await put(base, 'natal', '7')).status, 403, 'moderador não monta equipe');
  });
  await withRouter(store, '4', async (base) => {
    assert.equal((await put(base, 'natal', '7')).status, 403, 'equipe do evento não entra no painel da comunidade');
  });
  assert.deepEqual(store.saved.map(([slug, eventId, id, role]) => [slug, eventId, id, role]), [
    ['thekingdom', 'natal', '7', 'moderator'],
    ['thekingdom', 'torneio', '7', 'admin'],
  ]);
});
