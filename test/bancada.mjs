// Bancada de testes visual: confere em tamanhos de celular cada problema relatado pela equipe
// e salva prints em BANCADA_DIR (padrão: test-results/bancada) para conferência manual.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { communityPermissions } from '../admin.js';

process.env.VERCEL = '1';
process.env.SUPABASE_URL = 'https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'placeholder';
const { default: app } = await import('../server.js');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;

const outDir = process.env.BANCADA_DIR || path.resolve('test-results/bancada');
await mkdir(outDir, { recursive: true });

// Celulares comuns: Android pequeno, Android grande (o dos prints) e iPhone.
const DEVICES = [
  { name: 'android-360', width: 360, height: 780 },
  { name: 'android-412', width: 412, height: 915 },
  { name: 'iphone-390', width: 390, height: 844 },
];
// Antes do evento (como nos prints de 25/11) e durante o evento.
const BEFORE = new Date('2026-11-25T08:45:00-03:00');
const DURING = new Date('2026-12-02T10:00:00-03:00');

const communities = ['thekingdom', 'heaven'].map(slug => ({
  slug, name: slug === 'heaven' ? 'Heaven' : 'The Kingdom', tag: slug === 'heaven' ? 'HEAVEN' : 'REINO',
  theme: slug === 'heaven' ? 'ducks' : 'kingdom',
  events: [{ id: slug === 'heaven' ? 'natal-2026-heaven' : 'natal-2026', title: 'Natal Mágico 2026', status: 'live', date: '01 Dez – 25 Dez' }],
}));

const results = [];
async function check(label, fn) {
  try {
    await fn();
    results.push({ label, ok: true });
  } catch (error) {
    results.push({ label, ok: false, error: error.message.split('\n')[0] });
  }
}

let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });

  for (const device of DEVICES) {
    for (const [when, date] of [['antes', BEFORE], ['durante', DURING]]) {
      const context = await browser.newContext({ viewport: { width: device.width, height: device.height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.clock.setFixedTime(date);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const snap = name => page.screenshot({ path: path.join(outDir, `${device.name}-${when}-${name}.png`), fullPage: true, animations: 'disabled' });
      const tag = `[${device.name} ${when}]`;
      const today = date < new Date('2026-12-01T00:00:00-03:00') ? 0 : 2;

      await page.route('**/auth/me', route => route.fulfill({ json: { user: { id: 'odessa', name: 'Odessa', handle: 'odessa', role: 'USER' } } }));
      await page.route('**/api/**', async route => {
        const url = new URL(route.request().url());
        const community = communities.find(c => c.slug === url.searchParams.get('community')) || communities[0];
        const responses = {
          '/api/communities/public': communities.map(c => ({
            id: c.slug, name: c.name, status: 'ativa', visibility: 'publica', entry: 'livre', members: 3,
            theme: { primary: '#102939', secondary: '#20495c', accent: '#8febed', hero: `Bem-vindo à ${c.name}`, subtitle: 'Eventos e comunidade', symbol: '✧' },
            modules: ['Próximos eventos'],
            events: c.events.map(e => ({ ...e, name: e.title, communityId: c.slug, status: 'publicado', date: '2026-12-01T00:00', games: [], prizes: [] })),
          })),
          '/api/me': { user: { id: 'odessa', name: 'Odessa' }, community, communities, missionsDone: 0, points: 120 },
          '/api/event': {
            status: today ? 'live' : 'before', today, start: '2026-12-01',
            missions: Array.from({ length: 25 }, (_, i) => ({ day: i + 1, status: i + 1 <= today ? 'open' : 'locked' })),
          },
          '/api/ranking': { ranking: [], me: null },
          '/api/prizes': { prizes: [], milestones: [] },
          '/api/letters': { letters: [{ id: 1, author: 'odessa', text: 'Feliz Natal!', status: 'approved' }] },
          '/api/gallery': { items: [] },
        };
        await route.fulfill({ json: responses[url.pathname] || { ok: true } });
      });

      // O navegador começa com o estado antigo salvo, que trazia Luna e Raven como seguidores.
      await page.addInitScript(() => {
        if (!localStorage.getItem('vulpora-integrada-v1')) {
          localStorage.setItem('vulpora-integrada-v1', JSON.stringify({ communities: [], user: { followers: ['luna', 'raven'], following: ['luna'] } }));
        }
      });

      // Portal: hero sem botões, sem logo flutuante e sem as notas "Comunidades ativas"/"Eventos Vivos".
      await page.goto(origin + '/#/portal/inicio');
      await page.getByRole('heading', { name: /Cada comunidade merece/ }).waitFor();
      await check(`${tag} portal: sem botões "Explorar comunidades"/"Meu perfil" no topo`, async () => {
        assert.equal(await page.locator('.hero-redesign .hero-actions').count(), 0);
      });
      await check(`${tag} portal: sem logo flutuante e notas "Comunidades ativas"/"Eventos Vivos"`, async () => {
        assert.equal(await page.locator('.hero-redesign .hero-art, .hero-redesign .float-note').count(), 0);
      });
      await check(`${tag} portal: destaques sem bolinha sobrando e dentro da tela`, async () => {
        assert.equal(await page.locator('.hero-redesign .meta-divider').count(), 0);
        const boxes = await page.locator('.hero-meta li').evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()));
        assert.ok(boxes.length === 3, 'destaques ausentes');
        for (const r of boxes) assert.ok(r.right <= innerWidthOf(device) && r.left >= 0, 'destaque fora da tela');
      });
      await check(`${tag} portal: título sem brilho animado`, async () => {
        const anim = await page.locator('.hero-redesign h1').evaluate(el => getComputedStyle(el).animationName);
        assert.equal(anim, 'none');
      });
      await check(`${tag} portal: sem rolagem horizontal`, async () => {
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      });
      await snap('portal');

      // Perfil: sem seguidores fantasma e avatar sem caixa escura em volta.
      await page.goto(origin + '/#/perfil');
      await page.locator('.profile-avatar-row').waitFor();
      await check(`${tag} perfil: 0 seguidores e 0 seguindo (sem Luna/Raven)`, async () => {
        const stats = await page.locator('.profile-stats-grid .stat-item strong').allInnerTexts();
        assert.equal(stats[0], '0', `seguidores = ${stats[0]}`);
        assert.equal(stats[1], '0', `seguindo = ${stats[1]}`);
      });
      await check(`${tag} perfil: brilho do avatar redondo, sem sombra quadrada`, async () => {
        const style = await page.locator('.avatar-glass-wrapper').evaluate(el => {
          const s = getComputedStyle(el);
          return { radius: s.borderTopLeftRadius, bg: s.backgroundColor };
        });
        assert.equal(style.radius, '50%', `borda ${style.radius}`);
        assert.equal(style.bg, 'rgba(0, 0, 0, 0)', `fundo ${style.bg}`);
      });
      await snap('perfil');
      await page.goto(origin + '/#/perfil/editar');
      await page.waitForTimeout(300);
      await check(`${tag} editar perfil: lista de seguidores sem Luna/Raven`, async () => {
        assert.equal(await page.getByText('@luna').count(), 0);
        assert.equal(await page.getByText('@raven').count(), 0);
      });
      await snap('perfil-editar');

      // Evento React.
      await page.goto(origin + '/comunidade/thekingdom/natal#inicio');
      await page.locator('[aria-label="Cronômetro do evento"]').waitFor();
      await check(`${tag} início: cronômetro numa linha só`, async () => {
        const tops = await page.locator('[aria-label="Cronômetro do evento"] > div').evaluateAll(els => els.map(el => Math.round(el.getBoundingClientRect().top)));
        assert.equal(new Set(tops).size, 1, `linhas: ${tops.join(',')}`);
      });
      await check(`${tag} início: sem etiqueta com o nome do autor abaixo da árvore`, async () => {
        assert.equal(await page.locator('.letter-card, .letter-cards').count(), 0);
      });
      await check(`${tag} início: participante não vê pontos`, async () => {
        const text = await page.locator('body').innerText();
        const hit = text.match(/[^\n]{0,60}(pontos acumulados|pontos-base|\bpts\b)[^\n]{0,40}/i); assert.equal(hit, null, hit?.[0]);
      });
      await snap('inicio');

      await page.goto(origin + '/comunidade/thekingdom/natal#calendario');
      await page.waitForFunction(() => document.querySelector('.advent-bg-img')?.naturalWidth > 0);
      await check(`${tag} calendário: cadeados não cobrem os números das portas`, async () => {
        const visibleLocks = await page.locator('.adv-spot-lock').evaluateAll(els => els.filter(el => getComputedStyle(el).display !== 'none').length);
        assert.equal(visibleLocks, 0);
      });
      await check(`${tag} calendário: portas bloqueadas aparecem escurecidas`, async () => {
        const locked = page.locator('.adv-spot.is-locked').first();
        if (await locked.count()) {
          const bg = await locked.evaluate(el => getComputedStyle(el).backgroundColor);
          assert.notEqual(bg, 'rgba(0, 0, 0, 0)');
        }
      });
      await check(`${tag} calendário: participante não vê pontos`, async () => {
        const text = await page.locator('body').innerText();
        const hit = text.match(/[^\n]{0,60}(\bpts\b|pontos atuais)[^\n]{0,40}/i); assert.equal(hit, null, hit?.[0]);
      });
      await snap('calendario');

      await page.goto(origin + '/comunidade/heaven/natal#arvore');
      await page.getByRole('button', { name: 'Escrever enfeite rápido' }).waitFor();
      await check(`${tag} árvore: sem etiqueta com o nome do autor abaixo da árvore`, async () => {
        assert.equal(await page.locator('.letter-pill, .letter-tags').count(), 0);
      });
      await snap('arvore');

      await check(`${tag} sem erros de JavaScript`, async () => assert.deepEqual(errors, []));
      await context.close();
    }
  }

  // Painéis administrativos (conta de administração, celular 390 px).
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.clock.setFixedTime(DURING);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const calls = [];
    const pending = [{ id: 7, day: 4, proof: 'https://example.com/prova', status: 'pending', created_at: '2026-12-02T12:00:00Z', username: 'Odessa' }];
    await page.route('**/auth/me', route => route.fulfill({ json: { user: { id: 'adm', name: 'Equipe', role: 'ADM' } } }));
    await page.route('**/api/**', async route => {
      const req = route.request();
      const url = new URL(req.url());
      calls.push(`${req.method()} ${url.pathname}`);
      const community = communities.find(c => c.slug === url.searchParams.get('community')) || communities[0];
      if (url.pathname === '/api/admin/dashboard') {
        return route.fulfill({ json: {
          scope: 'platform', stats: { users: 42, submissions: 1, gallery: 1, members: 30, requests: 1 },
          communities: [{ slug: 'thekingdom', name: 'The Kingdom', status: 'ativa' }, { slug: 'heaven', name: 'Heaven', status: 'ativa' }],
          users: [{ id: 1, username: 'odessa', email: 'odessa@example.com' }],
          moderation: {
            submissions: [{ id: 7, user_id: 1, day: 4, proof: '<img src=x onerror=alert(1)>', community: 'thekingdom', created_at: '2026-12-02T12:00:00Z' }],
            gallery: [{ id: 3, title: 'Arte', image_url: 'https://example.com/a.png', author_name: 'odessa', community: 'heaven' }],
            letters: [{ id: 9, text: 'Feliz Natal', community: 'heaven' }],
          },
          audit: [{ id: 1, actor_id: 'adm', community_slug: 'heaven', entity_type: 'gallery', entity_id: '2', action: 'approve', created_at: '2026-12-02T11:00:00Z' }],
        } });
      }
      if (/^\/api\/communities\/[^/]+\/admin\/dashboard$/.test(url.pathname)) {
        return route.fulfill({ json: { members: [{ userId: '5', name: 'Novata', status: 'pending', created_at: '2026-12-02T10:00:00Z' }] } });
      }
      if (url.pathname === '/api/admin/submissions') return route.fulfill({ json: { submissions: pending } });
      if (/^\/api\/admin\/submissions\/\d+\/(approve|reject)$/.test(url.pathname)) { pending.length = 0; return route.fulfill({ json: { ok: true } }); }
      const responses = {
        '/api/communities/public': [],
        '/api/me': { user: { id: 'adm', name: 'Equipe', isAdmin: true }, community, communities, missionsDone: 0, points: 0 },
        '/api/event': { status: 'live', today: 2, start: '2026-12-01', missions: Array.from({ length: 25 }, (_, i) => ({ day: i + 1, status: i < 2 ? 'open' : 'locked' })) },
        '/api/ranking': { ranking: [], me: null },
        '/api/prizes': { prizes: [], milestones: [] },
        '/api/letters': { letters: [{ id: 9, author: 'odessa', text: 'Feliz Natal', created_at: '2026-12-02T09:00:00Z' }] },
        '/api/gallery': { items: [{ id: 3, title: 'Arte', status: 'pending', imageUrl: 'https://example.com/a.png', authorName: 'odessa' }] },
      };
      await route.fulfill({ json: responses[url.pathname] || { ok: true } });
    });
    const tag = '[admin iphone-390]';
    const snap = name => page.screenshot({ path: path.join(outDir, `admin-${name}.png`), fullPage: true, animations: 'disabled' });

    await page.goto(origin + '/comunidade/thekingdom/natal#admin');
    await page.getByRole('heading', { name: 'Painel do Natal' }).waitFor();
    await check(`${tag} evento: aba Admin aparece para administradores`, async () => {
      assert.ok(await page.locator('a[href="#admin"], [href$="#admin"]').count() >= 1);
    });
    await check(`${tag} evento: fila mostra a comprovação do Dia 4 com link seguro`, async () => {
      await page.getByText('Dia 4 · Odessa').waitFor();
      assert.equal(await page.locator('a[href="https://example.com/prova"][rel*="noopener"]').count(), 1);
    });
    await check(`${tag} evento: aprovar remove da fila`, async () => {
      await page.getByRole('button', { name: 'Aprovar' }).first().click();
      await page.getByText('Nenhuma comprovação aguardando análise.').waitFor();
      assert.ok(calls.includes('POST /api/admin/submissions/7/approve'));
    });
    await check(`${tag} evento: ocultar cartinha pede confirmação`, async () => {
      await page.getByRole('button', { name: 'Ocultar' }).click();
      await page.getByText('Tirar da árvore para todos?').waitFor();
      await page.getByRole('button', { name: 'Confirmar' }).click();
      await page.getByText('Nenhuma cartinha publicada.').waitFor();
      assert.ok(calls.includes('DELETE /api/admin/letters/9'));
    });
    await snap('evento');

    await page.goto(origin + '/#/admin/inicio');
    await page.getByRole('heading', { name: 'Central de controle' }).waitFor();
    await check(`${tag} portal: visão geral com números reais da API`, async () => {
      await page.locator('.metric').filter({ hasText: 'Usuários' }).getByText('42').waitFor();
    });
    await snap('portal-inicio');
    await page.goto(origin + '/#/admin/moderacao');
    await page.getByRole('heading', { name: 'Fila de moderação' }).waitFor();
    await check(`${tag} portal: comprovação maliciosa aparece como texto`, async () => {
      assert.equal(await page.locator('.content-panel img[src="x"]').count(), 0);
      await page.getByText('<img src=x onerror=alert(1)>').waitFor();
    });
    await check(`${tag} portal: aprovar envia para a rota da comunidade`, async () => {
      await page.locator('[data-action="adm-moderate"][data-kind="submissions"][data-op="approve"]').click();
      await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('Decisão registrada'));
      assert.ok(calls.includes('POST /api/communities/thekingdom/admin/moderation/submissions/7'));
    });
    await snap('portal-moderacao');
    await page.goto(origin + '/#/admin/solicitacoes');
    await check(`${tag} portal: pedidos de entrada listados`, async () => {
      await page.getByText('Novata').first().waitFor();
    });
    await page.goto(origin + '/#/admin/auditoria');
    await check(`${tag} portal: auditoria vem do banco`, async () => {
      await page.getByText('approve · gallery #2').waitFor();
    });
    await check(`${tag} sem erros de JavaScript`, async () => assert.deepEqual(errors, []));
    await context.close();
  }

  // Ordem dos painéis (Vulpora > comunidade > evento) com contas que não são da Vulpora.
  const publicCommunities = communities.map(c => ({
    id: c.slug, name: c.name, status: 'ativa', visibility: 'publica', entry: 'livre', members: 3,
    theme: { primary: '#102939', secondary: '#20495c', accent: '#8febed', hero: `Bem-vindo à ${c.name}`, subtitle: 'Eventos e comunidade', symbol: '✧' },
    modules: ['Próximos eventos'],
    events: c.events.map(e => ({ ...e, name: e.title, communityId: c.slug, status: 'publicado', date: '2026-12-01T00:00', games: [], prizes: [] })),
  }));
  const dashboardFor = role => ({
    scope: 'community', slug: 'thekingdom', role, permissions: communityPermissions(role),
    community: { slug: 'thekingdom', name: 'The Kingdom', ownerUserId: 'dono' },
    stats: { members: 2, requests: 1, submissions: 1, gallery: 0 },
    members: [
      { userId: '5', name: 'Novata', status: 'pending', created_at: '2026-12-02T10:00:00+00:00' },
      { userId: '6', name: 'Ativa', status: 'active', created_at: '2026-12-01T10:00:00+00:00' },
    ],
    team: [{ userId: 'mod', name: 'Moderadora', role: 'moderator' }],
    events: [], eventTeam: [],
    builtinEvents: [{ id: 'natal', title: 'Natal Mágico 2026', status: 'live', path: '/comunidade/thekingdom/natal' }],
    moderation: { submissions: [{ id: 7, user_id: 1, day: 4, proof: 'prova', community: 'thekingdom', created_at: '2026-12-02T12:00:00Z' }], gallery: [], letters: [] },
    audit: [],
  });
  async function roleBench(name, { userId, access, dashboard, level }, run) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.clock.setFixedTime(DURING);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const calls = [];
    await page.route('**/auth/me', route => route.fulfill({ json: { user: { id: userId, name: name, role: 'USER' } } }));
    await page.route('**/api/**', async route => {
      const req = route.request();
      const url = new URL(req.url());
      calls.push(`${req.method()} ${url.pathname}${req.postData() ? ' ' + req.postData() : ''}`);
      const community = communities.find(c => c.slug === url.searchParams.get('community')) || communities[0];
      const moderates = level && community.slug === 'thekingdom';
      if (url.pathname === '/api/admin/access') return route.fulfill({ json: access });
      if (url.pathname === '/api/admin/dashboard') return route.fulfill({ status: 403, json: { message: 'Acesso restrito à administração Vulpora.' } });
      if (url.pathname === '/api/communities/thekingdom/admin/dashboard') {
        return dashboard ? route.fulfill({ json: dashboard }) : route.fulfill({ status: 403, json: { message: 'Você não faz parte da equipe desta comunidade.' } });
      }
      const responses = {
        '/api/communities/public': publicCommunities,
        '/api/me': { user: { id: userId, name, isAdmin: false, canModerate: Boolean(moderates), adminLevel: moderates ? level : null }, community, communities, missionsDone: 0, points: 0 },
        '/api/event': { status: 'live', today: 2, start: '2026-12-01', missions: Array.from({ length: 25 }, (_, i) => ({ day: i + 1, status: i < 2 ? 'open' : 'locked' })) },
        '/api/ranking': { ranking: [], me: null },
        '/api/prizes': { prizes: [], milestones: [] },
        '/api/letters': { letters: [] },
        '/api/gallery': { items: [] },
        '/api/admin/submissions': { submissions: [] },
      };
      await route.fulfill({ json: responses[url.pathname] || { ok: true } });
    });
    const tag = `[${name}]`;
    const snap = shot => page.screenshot({ path: path.join(outDir, `painel-${name}-${shot}.png`), fullPage: true, animations: 'disabled' });
    await run({ page, calls, tag, snap });
    await check(`${tag} sem erros de JavaScript`, async () => assert.deepEqual(errors, []));
    await context.close();
  }
  const toastHas = (page, text) => page.waitForFunction(t => document.querySelector('#toast')?.textContent.includes(t), text);

  await roleBench('moderador-comunidade', {
    userId: 'mod', level: 'community', dashboard: dashboardFor('moderator'),
    access: { platform: false, communities: [{ slug: 'thekingdom', name: 'The Kingdom', role: 'moderator', permissions: communityPermissions('moderator') }], events: [] },
  }, async ({ page, calls, tag, snap }) => {
    await page.goto(origin + '/#/perfil');
    await check(`${tag} perfil: atalho para gerenciar a própria comunidade, sem "Administração"`, async () => {
      // No celular a barra lateral do perfil fica recolhida: confere que o link está na página.
      await page.locator('a.side-nav-item[href="#/gerenciar/thekingdom/visao"]', { hasText: 'Gerenciar The Kingdom' }).waitFor({ state: 'attached' });
      assert.equal(await page.locator('a.side-nav-item', { hasText: 'Administração' }).count(), 0);
    });
    await page.goto(origin + '/#/admin/inicio');
    await check(`${tag} painel Vulpora bloqueado`, async () => {
      await toastHas(page, 'Acesso restrito');
      assert.equal(await page.getByRole('heading', { name: 'Central de controle' }).count(), 0);
    });
    await page.goto(origin + '/#/gerenciar/thekingdom/visao');
    await page.getByRole('heading', { name: /Olá, equipe The Kingdom/ }).waitFor();
    await check(`${tag} comunidade: entra como Moderador e só vê as abas da função`, async () => {
      await page.getByText('Moderador', { exact: true }).waitFor();
      const tabs = await page.locator('.sidebar a').allTextContents();
      for (const t of ['Visão geral', 'Eventos', 'Membros', 'Equipe', 'Moderação']) assert.ok(tabs.some(x => x.includes(t)), `falta ${t}`);
      for (const t of ['Estúdio', 'Auditoria', 'Painel Vulpora']) assert.ok(!tabs.some(x => x.includes(t)), `não devia ter ${t}`);
    });
    await snap('visao');
    await page.goto(origin + '/#/gerenciar/thekingdom/moderacao');
    await check(`${tag} comunidade: aprovar comprovação usa a rota da comunidade`, async () => {
      await page.locator('[data-action="adm-moderate"][data-op="approve"]').click();
      await toastHas(page, 'Decisão registrada');
      assert.ok(calls.some(c => c.startsWith('POST /api/communities/thekingdom/admin/moderation/submissions/7')));
    });
    await page.goto(origin + '/#/gerenciar/thekingdom/membros');
    await check(`${tag} comunidade: aceita pedido de entrada`, async () => {
      await page.locator('[data-action="adm-member"][data-user="5"][data-status="active"]').click();
      await toastHas(page, 'Decisão registrada');
      assert.ok(calls.some(c => c.startsWith('PATCH /api/communities/thekingdom/admin/members/5')));
    });
    await page.goto(origin + '/#/gerenciar/thekingdom/equipe');
    await check(`${tag} comunidade: moderador vê a equipe mas não altera`, async () => {
      await page.getByText('Moderadora').waitFor();
      assert.equal(await page.locator('#form-cadm-team-add, .form-cadm-team').count(), 0);
    });
    await page.goto(origin + '/#/gerenciar/thekingdom/estudio');
    await check(`${tag} comunidade: aba sem permissão volta para a visão geral`, async () => {
      await page.getByRole('heading', { name: /Olá, equipe The Kingdom/ }).waitFor();
    });
    await page.goto(origin + '/comunidade/thekingdom/natal#admin');
    await page.getByRole('heading', { name: 'Painel do Natal' }).waitFor();
    await check(`${tag} evento: aba Admin com nível da comunidade e link só para o painel da comunidade`, async () => {
      await page.getByText(/Equipe da comunidade/).first().waitFor();
      assert.equal(await page.getByRole('link', { name: /Painel da comunidade/ }).count(), 1);
      assert.equal(await page.getByRole('link', { name: /Painel Vulpora/ }).count(), 0);
    });
    await snap('evento');
  });

  await roleBench('dono-comunidade', {
    userId: 'dono', level: 'community', dashboard: dashboardFor('owner'),
    access: { platform: false, communities: [{ slug: 'thekingdom', name: 'The Kingdom', role: 'owner', permissions: communityPermissions('owner') }], events: [] },
  }, async ({ page, calls, tag, snap }) => {
    await page.goto(origin + '/#/gerenciar/thekingdom/equipe');
    await page.locator('#form-cadm-team-add').waitFor();
    await check(`${tag} equipe: adiciona membro ativo como editor`, async () => {
      await page.locator('#form-cadm-team-add select[name="role"]').selectOption('editor');
      await page.locator('#form-cadm-team-add [type="submit"]').click();
      await toastHas(page, 'Integrante adicionado');
      assert.ok(calls.includes('PUT /api/communities/thekingdom/admin/team/6 {"role":"editor"}'));
    });
    await check(`${tag} equipe: troca a função de quem já está na equipe`, async () => {
      await page.locator('.form-cadm-team[data-user="mod"] select[name="role"]').selectOption('editor');
      await page.locator('.form-cadm-team[data-user="mod"] [type="submit"]').click();
      await toastHas(page, 'Função atualizada');
      assert.ok(calls.includes('PUT /api/communities/thekingdom/admin/team/mod {"role":"editor"}'));
    });
    await snap('equipe');
    await page.goto(origin + '/#/gerenciar/thekingdom/eventos');
    await page.locator('.form-cadm-event-team').waitFor();
    await check(`${tag} eventos: escolhe quem modera só o Natal`, async () => {
      await page.locator('.form-cadm-event-team [type="submit"]').click();
      await toastHas(page, 'equipe do evento');
      assert.ok(calls.includes('PUT /api/communities/thekingdom/admin/events/natal/team/6 {"role":"moderator"}'));
    });
    await check(`${tag} eventos: cria evento novo`, async () => {
      await page.fill('#cadm-event-title', 'Torneio de Ano Novo');
      await page.fill('#cadm-event-start', '2026-12-28T20:00');
      await page.selectOption('#cadm-event-status', 'upcoming');
      await page.locator('#form-cadm-event [type="submit"]').click();
      await toastHas(page, 'Evento criado');
      assert.ok(calls.some(c => c.startsWith('POST /api/communities/thekingdom/admin/events') && c.includes('"startsAt":"2026-12-28T20:00"')));
    });
    await snap('eventos');
    await page.goto(origin + '/#/gerenciar/thekingdom/estudio');
    await check(`${tag} estúdio: publicar grava no servidor`, async () => {
      await page.locator('[data-action="publish-theme"]').click();
      await toastHas(page, 'publicad');
      assert.ok(calls.some(c => c.startsWith('PATCH /api/communities/thekingdom/admin/settings')));
    });
  });

  await roleBench('equipe-evento', {
    userId: 'evt', level: 'event', dashboard: null,
    access: { platform: false, communities: [], events: [{ slug: 'thekingdom', name: 'The Kingdom', eventId: 'natal', role: 'moderator' }] },
  }, async ({ page, tag, snap }) => {
    await page.goto(origin + '/#/perfil');
    await check(`${tag} perfil: atalho direto para o painel do evento`, async () => {
      await page.locator('a.side-nav-item[href="/comunidade/thekingdom/natal#admin"]').waitFor({ state: 'attached' });
      assert.equal(await page.locator('a.side-nav-item', { hasText: 'Gerenciar' }).count(), 0);
    });
    await page.goto(origin + '/#/gerenciar/thekingdom/visao');
    await check(`${tag} painel da comunidade bloqueado`, async () => {
      await toastHas(page, 'Apenas organizadores');
      assert.equal(await page.getByRole('heading', { name: /Olá, equipe/ }).count(), 0);
    });
    await page.goto(origin + '/comunidade/thekingdom/natal#admin');
    await page.getByRole('heading', { name: 'Painel do Natal' }).waitFor();
    await check(`${tag} evento: modera o Natal sem links para painéis acima`, async () => {
      await page.getByText(/Equipe do evento/).first().waitFor();
      assert.equal(await page.getByRole('link', { name: /Painel da comunidade|Painel Vulpora/ }).count(), 0);
    });
    await snap('evento');
    await page.goto(origin + '/comunidade/heaven/natal#admin');
    await check(`${tag} evento de outra comunidade: sem aba Admin`, async () => {
      await page.locator('main, #root').first().waitFor();
      await page.waitForTimeout(500);
      assert.equal(await page.getByRole('heading', { name: 'Painel do Natal' }).count(), 0);
    });
  });
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}

function innerWidthOf(device) {
  return device.width;
}

const failed = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.label}${r.ok ? '' : ` → ${r.error}`}`);
console.log(`\n${results.length - failed.length}/${results.length} verificações ok. Prints em ${outDir}`);
if (failed.length) process.exit(1);
