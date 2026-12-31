import { Invalido, apagar, atualizar, listar, planilha, receber, resumo, ver } from './_lib/contatos.js';
import { apagarCartao, apagarLista, comentarCartao, moverCartao, moverLista, quadro, resumoQuadro, salvarCartao, salvarLista, verCartao } from './_lib/quadro.js';
import { equipe, salvarPerfil } from './_lib/perfis.js';
import { assinar, autorizar, cookie, entrar, ipDe, metaRecurso, metaServidor, portador, registrar, sessao, trocar } from './_lib/acesso.js';
import { dentroDoLimite } from './_lib/banco.js';
import { atender } from './_lib/mcp.js';

const totais = async () => { const [r, q] = await Promise.all([resumo(), resumoQuadro()]); return { ...r, quadro: q }; };
const json = (res, status, d) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(d)); };

async function lerCorpo(req) {
  if (req.body !== undefined) return typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? req.body : decifrar(req, String(req.body));
  let t = '';
  for await (const p of req) { t += p; if (t.length > 200000) throw new Invalido('tamanho'); }
  return decifrar(req, t);
}
const decifrar = (req, t) => {
  if (!t) return {};
  if (/urlencoded/.test(req.headers['content-type'] || '')) return Object.fromEntries(new URLSearchParams(t));
  try { return JSON.parse(t); } catch { throw new Invalido('formato'); }
};

export default async function (req, res) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host);
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0];
  const origem = `${proto}://${host}`;
  const url = new URL(req.url, origem);
  const rota = url.searchParams.get('__rota') || url.pathname;
  const post = req.method === 'POST';
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    if (rota === '/.well-known/oauth-protected-resource') return json(res, 200, metaRecurso(origem));
    if (rota === '/.well-known/oauth-authorization-server') return json(res, 200, metaServidor(origem));

    if (rota === '/mcp') {
      const quem = portador(req, origem);
      if (!quem) {
        res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${origem}/.well-known/oauth-protected-resource", scope="crm"`);
        return json(res, 401, { error: 'unauthorized' });
      }
      if (!post) { res.setHeader('Allow', 'POST'); return json(res, 405, { error: 'method_not_allowed' }); }
      return await atender(req, res, await lerCorpo(req), quem.n);
    }

    if (rota === '/oauth/autorizar') {
      const p = post ? await lerCorpo(req) : Object.fromEntries(url.searchParams);
      const r = await autorizar(req, p, origem);
      res.statusCode = r.status;
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (r.para) { res.setHeader('Location', r.para); return res.end(); }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end(r.html);
    }
    if (!post) { res.setHeader('Allow', 'POST'); return json(res, 405, { erro: 'Método não aceito.' }); }
    if (rota === '/oauth/registrar') return json(res, ...registrar(await lerCorpo(req)));
    if (rota === '/oauth/token') return json(res, ...await trocar(await lerCorpo(req), origem));

    // Daqui para baixo só a própria página do site pode chamar.
    if (req.headers.origin && req.headers.origin !== origem) return json(res, 403, { erro: 'Origem não autorizada.' });
    const d = await lerCorpo(req);

    if (rota === '/api/enviar') {
      if (d.site) return json(res, 200, { ok: true }); // campo invisível: só robô preenche
      if (!await dentroDoLimite('envio:' + ipDe(req), 60, 10)) return json(res, 429, { erro: 'Muitos envios seguidos. Tente de novo em alguns minutos.' });
      await receber(d);
      return json(res, 200, { ok: true });
    }
    if (rota === '/api/entrar') {
      const r = await entrar(req, d.nome, d.senha);
      if (r.erro) return json(res, r.status, { erro: r.erro });
      res.setHeader('Set-Cookie', cookie(assinar('painel', { n: r.nome }, 12 * 3600), 12 * 3600, proto === 'https'));
      return json(res, 200, { nome: r.nome });
    }
    if (rota === '/api/sair') { res.setHeader('Set-Cookie', cookie('', 0, proto === 'https')); return json(res, 200, { ok: true }); }
    if (rota === '/api/crm') {
      const quem = sessao(req);
      if (!quem) return json(res, 401, { erro: 'Entre para ver o CRM.' });
      switch (d.acao) {
        case 'abrir': return json(res, 200, { nome: quem.n, equipe: await equipe(), resumo: await totais(), lista: await listar(d) });
        case 'listar': return json(res, 200, await listar(d));
        case 'resumo': return json(res, 200, await totais());
        case 'ver': return json(res, 200, await ver(d));
        case 'atualizar': return json(res, 200, await atualizar(d, quem.n));
        case 'apagar': return json(res, 200, await apagar(d));
        case 'perfil': return json(res, 200, await salvarPerfil(d, quem.n));
        case 'quadro': return json(res, 200, await quadro());
        case 'cartao_ver': return json(res, 200, await verCartao(d));
        case 'cartao_salvar': return json(res, 200, await salvarCartao(d, quem.n));
        case 'cartao_mover': return json(res, 200, await moverCartao(d, quem.n));
        case 'cartao_comentar': return json(res, 200, await comentarCartao(d, quem.n));
        case 'cartao_apagar': return json(res, 200, await apagarCartao(d));
        case 'lista_salvar': return json(res, 200, await salvarLista(d));
        case 'lista_mover': return json(res, 200, await moverLista(d));
        case 'lista_apagar': return json(res, 200, await apagarLista(d));
        case 'planilha': return json(res, 200, { csv: await planilha(d) });
      }
    }
    return json(res, 404, { erro: 'Não encontrado.' });
  } catch (e) {
    if (e instanceof Invalido) return json(res, 400, { erro: 'Confira: ' + e.message + '.' });
    console.error(rota, e.message);
    if (!res.headersSent) return json(res, 500, { erro: 'O sistema não respondeu. Tente de novo.' });
    res.end();
  }
}
