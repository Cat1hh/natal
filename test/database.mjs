import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
if (process.env.ALLOW_DATABASE_TEST !== '1' || !process.env.POSTGREST_URL || !process.env.POSTGREST_SERVICE_KEY) {
  throw new Error('Use um banco isolado com ALLOW_DATABASE_TEST=1, POSTGREST_URL e POSTGREST_SERVICE_KEY.');
}
process.env.VERCEL = '1';
const { default: db } = await import('../db.js');
const { default: app } = await import('../server.js');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}`;
const email = `validation-${randomUUID()}@example.invalid`;
let userId;
let staffId;
try {
  for (const headers of [{}, { Authorization: 'Bearer invalid-token' }]) {
    const response = await fetch(`${process.env.POSTGREST_URL}/users?select=id`, { headers });
    assert.ok([401, 403].includes(response.status), 'REST deve rejeitar acesso sem JWT válido');
  }
  const request = (path, body, cookie) => fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const signup = await request('/auth/register', { name: 'Validação real', email, password: 'only-for-local-tests-123', community: 'heaven' });
  const signed = await signup.json();
  assert.equal(signup.status, 201, JSON.stringify(signed));
  userId = signed.user.id;
  let cookie = signup.headers.getSetCookie().find(c => c.startsWith('sid=')).split(';')[0];
  assert.equal((await (await request('/auth/me', null, cookie)).json()).user.email, email);
  const stored = await db.from('users').select('password_hash').eq('id', userId).single();
  assert.equal(stored.error, null);
  assert.ok(stored.data.password_hash && !stored.data.password_hash.includes('only-for-local-tests'));
  const letter = await request('/api/letters?community=heaven', { text: 'Mensagem de integração com banco real.' }, cookie);
  const created = await letter.json();
  assert.equal(letter.status, 201, JSON.stringify(created));
  const scoped = await db.from('letters').select('community').eq('id', created.letter.id).single();
  assert.equal(scoped.error, null);
  assert.equal(scoped.data.community, 'heaven');
  await request('/auth/logout', {}, cookie);
  assert.equal((await (await request('/auth/me', null, cookie)).json()).user, null);
  const login = await request('/auth/login', { email, password: 'only-for-local-tests-123' });
  assert.equal(login.status, 200, await login.clone().text());
  cookie = login.headers.getSetCookie().find(c => c.startsWith('sid=')).split(';')[0];
  assert.equal((await (await request('/auth/me', null, cookie)).json()).user.id, userId);
  console.log('Banco real: JWT obrigatório, cadastro, hash da senha, sessão, login, logout e cartinha com comunidade passaram.');

  // Ordem dos painéis: equipe do evento modera só o Natal daquela comunidade; equipe da comunidade abre o painel dela.
  const staffEmail = `staff-${randomUUID()}@example.invalid`;
  const staffSignup = await request('/auth/register', { name: 'Equipe do evento', email: staffEmail, password: 'only-for-local-tests-123', community: 'thekingdom' });
  const staffBody = await staffSignup.json();
  assert.equal(staffSignup.status, 201, JSON.stringify(staffBody));
  staffId = staffBody.user.id;
  const staffCookie = staffSignup.headers.getSetCookie().find(c => c.startsWith('sid=')).split(';')[0];
  const me = async (community, c = staffCookie) => (await (await request(`/api/me?community=${community}`, null, c)).json()).user;
  assert.equal((await me('thekingdom')).canModerate, false, 'sem função ainda');
  assert.equal((await request('/api/admin/submissions?community=thekingdom', null, staffCookie)).status, 403);
  assert.equal((await db.from('event_staff').insert({ community_slug: 'thekingdom', event_id: 'natal', user_id: String(staffId), role: 'moderator', updated_by: 'teste' })).error, null);
  assert.equal((await db.from('community_staff').insert({ community_slug: 'heaven', user_id: String(userId), role: 'moderator', updated_by: 'teste' })).error, null);
  const eventUser = await me('thekingdom');
  assert.equal(eventUser.canModerate, true);
  assert.equal(eventUser.adminLevel, 'event');
  assert.equal((await me('heaven')).canModerate, false, 'equipe do Natal da Kingdom não modera a Heaven');
  assert.equal((await request('/api/admin/submissions?community=thekingdom', null, staffCookie)).status, 200);
  assert.equal((await request('/api/admin/submissions?community=heaven', null, staffCookie)).status, 403);
  assert.equal((await request('/api/communities/thekingdom/admin/dashboard', null, staffCookie)).status, 403, 'equipe do evento não abre o painel da comunidade');
  const staffAccess = await (await request('/api/admin/access', null, staffCookie)).json();
  assert.deepEqual(staffAccess.events, [{ slug: 'thekingdom', name: 'The Kingdom', eventId: 'natal', role: 'moderator' }]);
  const heavenUser = await me('heaven', cookie);
  assert.equal(heavenUser.adminLevel, 'community');
  const heavenPanel = await request('/api/communities/heaven/admin/dashboard', null, cookie);
  const heavenBody = await heavenPanel.json();
  assert.equal(heavenPanel.status, 200, JSON.stringify(heavenBody));
  assert.equal(heavenBody.permissions.moderation, true);
  assert.deepEqual(heavenBody.eventTeam, []);
  console.log('Banco real: equipe do evento, equipe da comunidade e acessos dos painéis passaram.');
} finally {
  if (staffId) {
    await db.from('event_staff').delete().eq('user_id', String(staffId));
    assert.equal((await db.from('users').delete().eq('id', staffId)).error, null, 'Falha ao limpar usuário de teste');
  }
  if (userId) {
    await db.from('community_staff').delete().eq('user_id', String(userId));
    const result = await db.from('users').delete().eq('id', userId);
    assert.equal(result.error, null, 'Falha ao limpar usuário de teste');
  }
  await new Promise(resolve => server.close(resolve));
}
