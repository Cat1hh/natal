import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import { Icon } from '../../icons.jsx';

// Só links http(s) viram âncoras: a prova é texto livre enviado pelo participante.
function ProofText({ value }) {
  const text = String(value || '').trim();
  if (!text) return <span className="m">Sem comprovação escrita.</span>;
  if (/^https?:\/\/\S+$/i.test(text)) {
    return (
      <a href={text} target="_blank" rel="noopener noreferrer nofollow" style={{ overflowWrap: 'anywhere' }}>
        {text}
      </a>
    );
  }
  return <span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</span>;
}

const fmt = (date) => {
  const d = new Date(date);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
};

function Section({ title, count, children, actions }) {
  return (
    <section className="glass hot" style={{ marginBottom: 16 }}>
      <div className="who-name" style={{ justifyContent: 'space-between', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
        <h2 style={{ margin: 0 }}>
          {title} <span className="badge gold">{count}</span>
        </h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

const rowStyle = {
  padding: 12,
  borderRadius: 12,
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(0,0,0,0.22)',
  marginBottom: 10,
};

const LEVELS = {
  platform: 'Administração Vulpora',
  community: 'Equipe da comunidade',
  event: 'Equipe do evento',
};

// Atalhos para os painéis acima deste, conforme o nível de quem está moderando.
function PanelLinks({ level, communitySlug }) {
  const links = [];
  if (level === 'platform') links.push(['/#/admin/inicio', 'Painel Vulpora']);
  if (level === 'platform' || level === 'community') {
    links.push([`/#/gerenciar/${encodeURIComponent(communitySlug)}/visao`, 'Painel da comunidade']);
  }
  if (!links.length) return null;
  return (
    <div className="who-name" style={{ gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
      {links.map(([href, label]) => (
        <a key={href} className="btn ghost" href={href}>
          {label} ↗
        </a>
      ))}
    </div>
  );
}

export function AdminPanel({ commName, communitySlug, level, gallery = [], onReviewArt, onLettersChanged }) {
  const [status, setStatus] = useState('pending');
  const [subs, setSubs] = useState(null);
  const [letters, setLetters] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const [confirmHide, setConfirmHide] = useState(null);

  const loadSubs = useCallback(async () => {
    setError('');
    try {
      const data = await api.adminSubmissions(status);
      setSubs(data.submissions || []);
    } catch (e) {
      setSubs([]);
      setError(e.message);
    }
  }, [status]);

  const loadLetters = useCallback(async () => {
    try {
      const data = await api.letters(60);
      setLetters(data.letters || []);
    } catch (e) {
      setLetters([]);
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    loadSubs();
  }, [loadSubs]);
  useEffect(() => {
    loadLetters();
  }, [loadLetters]);

  const act = async (key, fn) => {
    setBusy(key);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e.message || 'Não foi possível concluir a ação.');
    } finally {
      setBusy(null);
    }
  };

  const review = (s, action) =>
    act(`sub-${s.id}`, async () => {
      await api.reviewSubmission(s.id, action);
      setSubs((list) => (list || []).filter((x) => x.id !== s.id));
    });

  const hide = (l) =>
    act(`letter-${l.id}`, async () => {
      await api.hideLetter(l.id);
      setConfirmHide(null);
      setLetters((list) => (list || []).filter((x) => x.id !== l.id));
      onLettersChanged?.();
    });

  const pendingArt = gallery.filter((g) => g.status === 'pending');

  return (
    <div className="admin-panel">
      <section className="glass hot" style={{ marginBottom: 16 }}>
        <p className="eyebrow">
          ADMINISTRAÇÃO · {commName}
          {LEVELS[level] ? ` · ${LEVELS[level]}` : ''}
        </p>
        <h1 style={{ margin: '6px 0' }}>Painel do Natal</h1>
        <p className="m">
          Analise as comprovações das portas, aprove artes da galeria e retire cartinhas impróprias da árvore. Cada decisão vale
          só para esta comunidade.
        </p>
        <PanelLinks level={level} communitySlug={communitySlug} />
        <div className="who-name" style={{ gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <span className="badge gold">{subs ? subs.length : '…'} atividades {status === 'pending' ? 'pendentes' : 'recusadas'}</span>
          <span className="badge">{pendingArt.length} artes pendentes</span>
          <span className="badge">{letters ? letters.length : '…'} cartinhas visíveis</span>
        </div>
        {error && (
          <div className="err" role="alert" style={{ marginTop: 10 }}>
            {error}
          </div>
        )}
      </section>

      <Section
        title="Comprovações das portas"
        count={subs ? subs.length : '…'}
        actions={
          <div className="who-name" style={{ gap: 6 }}>
            <button type="button" className={`btn ${status === 'pending' ? 'red' : 'ghost'}`} onClick={() => setStatus('pending')}>
              Pendentes
            </button>
            <button type="button" className={`btn ${status === 'rejected' ? 'red' : 'ghost'}`} onClick={() => setStatus('rejected')}>
              Recusadas
            </button>
            <button type="button" className="btn ghost" onClick={loadSubs} aria-label="Atualizar fila">
              <Icon name="refresh" size={16} />
            </button>
          </div>
        }
      >
        {!subs ? (
          <p className="m">Carregando…</p>
        ) : !subs.length ? (
          <p className="m">{status === 'pending' ? 'Nenhuma comprovação aguardando análise.' : 'Nenhuma comprovação recusada.'}</p>
        ) : (
          subs.map((s) => (
            <article key={s.id} style={rowStyle}>
              <div className="who-name" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                <b>
                  Dia {s.day} · {s.username || 'Participante'}
                </b>
                <small className="m">{fmt(s.created_at)}</small>
              </div>
              <div className="paper" style={{ margin: '8px 0' }}>
                <ProofText value={s.proof} />
              </div>
              {status === 'pending' && (
                <div className="acts" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="btn pine" disabled={busy === `sub-${s.id}`} onClick={() => review(s, 'approve')}>
                    <Icon name="check" size={16} /> <span>Aprovar</span>
                  </button>
                  <button type="button" className="btn ghost" disabled={busy === `sub-${s.id}`} onClick={() => review(s, 'reject')}>
                    <Icon name="x" size={16} /> <span>Recusar</span>
                  </button>
                </div>
              )}
            </article>
          ))
        )}
      </Section>

      <Section title="Artes da galeria" count={pendingArt.length}>
        {!pendingArt.length ? (
          <p className="m">Nenhuma arte aguardando aprovação.</p>
        ) : (
          pendingArt.map((g) => (
            <article key={g.id} style={{ ...rowStyle, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              {g.imageUrl && (
                <img
                  src={g.imageUrl}
                  alt={g.title || 'Arte enviada'}
                  style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 10, flex: '0 0 auto' }}
                />
              )}
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <b>{g.title}</b>
                <p className="m small" style={{ margin: '4px 0' }}>
                  {g.authorName || 'Participante'}
                  {g.message ? ` · ${g.message}` : ''}
                </p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="btn pine" disabled={busy === `art-${g.id}`} onClick={() => act(`art-${g.id}`, () => onReviewArt?.(g.id, 'approved'))}>
                    <Icon name="check" size={16} /> <span>Aprovar</span>
                  </button>
                  <button type="button" className="btn ghost" disabled={busy === `art-${g.id}`} onClick={() => act(`art-${g.id}`, () => onReviewArt?.(g.id, 'rejected'))}>
                    <Icon name="x" size={16} /> <span>Recusar</span>
                  </button>
                </div>
              </div>
            </article>
          ))
        )}
      </Section>

      <Section
        title="Cartinhas na árvore"
        count={letters ? letters.length : '…'}
        actions={
          <button type="button" className="btn ghost" onClick={loadLetters} aria-label="Atualizar cartinhas">
            <Icon name="refresh" size={16} />
          </button>
        }
      >
        {!letters ? (
          <p className="m">Carregando…</p>
        ) : !letters.length ? (
          <p className="m">Nenhuma cartinha publicada.</p>
        ) : (
          letters.map((l) => (
            <article key={l.id} style={rowStyle}>
              <div className="who-name" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                <b>{l.author || 'Anônimo'}</b>
                <small className="m">{fmt(l.created_at)}</small>
              </div>
              <p style={{ margin: '6px 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{l.text}</p>
              {confirmHide === l.id ? (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span className="m small">Tirar da árvore para todos?</span>
                  <button type="button" className="btn red" disabled={busy === `letter-${l.id}`} onClick={() => hide(l)}>
                    Confirmar
                  </button>
                  <button type="button" className="btn ghost" onClick={() => setConfirmHide(null)}>
                    Cancelar
                  </button>
                </div>
              ) : (
                <button type="button" className="btn ghost" onClick={() => setConfirmHide(l.id)}>
                  <Icon name="x" size={16} /> <span>Ocultar</span>
                </button>
              )}
            </article>
          ))
        )}
      </Section>
    </div>
  );
}
