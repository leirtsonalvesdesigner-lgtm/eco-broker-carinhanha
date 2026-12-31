// Login do painel e autorização (OAuth 2.1 + PKCE) para o ChatGPT e o Claude.
import crypto from 'node:crypto';
import { sql, dentroDoLimite } from './banco.js';
import { reconhecer } from './perfis.js';

let chave;
export const configurado = () => (process.env.CRM_SENHA || '').length >= 10;
// A chave nasce da senha + endereço do banco: trocar a senha derruba todos os acessos antigos.
const segredo = () => chave ??= crypto.scryptSync(process.env.CRM_SENHA, process.env.DATABASE_URL || process.env.POSTGRES_URL || 'local', 32);
const mac = t => crypto.createHmac('sha256', segredo()).update(t).digest('base64url');
const igual = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());

export function assinar(uso, dados, segundos) {
  const corpo = Buffer.from(JSON.stringify({ ...dados, uso, exp: Math.floor(Date.now() / 1000) + segundos })).toString('base64url');
  return corpo + '.' + mac(corpo);
}
export function conferir(uso, ficha) {
  const [corpo, assinatura, sobra] = String(ficha ?? '').split('.');
  if (!corpo || !assinatura || sobra !== undefined || !igual(mac(corpo), assinatura)) return null;
  const d = JSON.parse(Buffer.from(corpo, 'base64url').toString());
  return d.uso === uso && d.exp > Date.now() / 1000 ? d : null;
}

export const ipDe = req => crypto.createHash('sha256').update(String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim()).digest('hex').slice(0, 24);

export async function entrar(req, nome, senha) {
  if (!configurado()) return { erro: 'O CRM ainda não foi configurado: falta a senha da equipe.', status: 503 };
  nome = String(nome ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40);
  if (nome.length < 2) return { erro: 'Digite o seu nome.', status: 400 };
  if (!await dentroDoLimite('login:' + ipDe(req), 10, 15)) return { erro: 'Muitas tentativas. Espere 15 minutos.', status: 429 };
  if (!igual(String(senha ?? ''), process.env.CRM_SENHA)) return { erro: 'Senha incorreta.', status: 401 };
  return { nome: await reconhecer(nome) };
}

const COOKIE = 'eco_crm';
export const cookie = (valor, seg, seguro) => `${COOKIE}=${valor}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seg}${seguro ? '; Secure' : ''}`;
export function sessao(req) {
  if (!configurado()) return null;
  const c = String(req.headers.cookie || '').split(/;\s*/).find(x => x.startsWith(COOKIE + '='));
  return c ? conferir('painel', c.slice(COOKIE.length + 1)) : null;
}

/* ---------- OAuth ---------- */
const HORA = 3600, DIA = 86400;
const local = u => u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
// Só o Claude, o ChatGPT e programas no próprio computador podem receber o acesso.
function retornoOk(t) {
  let u; try { u = new URL(t); } catch { return false; }
  if (u.username || u.password || u.hash) return false;
  if (local(u)) return true;
  if (u.protocol !== 'https:' || u.port) return false;
  if (['claude.ai', 'claude.com'].includes(u.hostname)) return u.pathname === '/api/mcp/auth_callback';
  return u.hostname === 'chatgpt.com' && (u.pathname === '/connector_platform_oauth_redirect' || /^\/connector\/oauth\/[\w-]+$/.test(u.pathname));
}
const mesmoRetorno = (a, b) => {
  if (a === b) return true;
  const x = new URL(a), y = new URL(b);
  return local(x) && local(y) && x.hostname === y.hostname && x.pathname === y.pathname && x.search === y.search; // porta livre
};
const quemPede = r => { const h = new URL(r).hostname; return h === 'chatgpt.com' ? 'ChatGPT' : h.startsWith('claude.') ? 'Claude' : 'Um programa neste computador'; };

export const metaRecurso = o => ({ resource: o + '/mcp', authorization_servers: [o], bearer_methods_supported: ['header'], scopes_supported: ['crm'], resource_name: 'CRM E-co Broker' });
export const metaServidor = o => ({
  issuer: o, authorization_endpoint: o + '/oauth/autorizar', token_endpoint: o + '/oauth/token', registration_endpoint: o + '/oauth/registrar',
  response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['crm'], authorization_response_iss_parameter_supported: true,
});

export function registrar(d) {
  const uris = d?.redirect_uris;
  if (!configurado()) return [503, { error: 'temporarily_unavailable' }];
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(u => typeof u === 'string' && u.length < 300 && retornoOk(u)))
    return [400, { error: 'invalid_redirect_uri', error_description: 'Somente Claude, ChatGPT ou localhost.' }];
  return [201, {
    client_id: assinar('cliente', { r: uris }, 3650 * DIA), client_id_issued_at: Math.floor(Date.now() / 1000), redirect_uris: uris,
    client_name: String(d.client_name ?? '').slice(0, 80), token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: 'crm',
  }];
}

function pedido(p, o) {
  const cli = conferir('cliente', p.client_id);
  if (!cli) return { erro: 'Conexão não reconhecida. Remova o CRM do aplicativo e adicione de novo.' };
  if (!cli.r.some(r => { try { return mesmoRetorno(r, p.redirect_uri); } catch { return false; } })) return { erro: 'Endereço de retorno não autorizado.' };
  if (p.response_type !== 'code' || p.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(p.code_challenge || '')) return { erro: 'Pedido de conexão incompleto.' };
  if (p.resource && p.resource.replace(/\/$/, '') !== o + '/mcp') return { erro: 'Endereço do CRM não confere.' };
  return {};
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const CAMPOS = ['response_type', 'client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'resource', 'scope'];
function tela(p, { erro, fatal, nome } = {}) {
  const miolo = fatal ? `<h1>Não deu para <b>conectar</b></h1><p>${esc(fatal)}</p>` : `
<h1>Conectar o CRM ao <b>${esc(quemPede(p.redirect_uri))}</b></h1>
<p>Ele vai poder ver os contatos da E-co, mudar etapas e anotar observações em seu nome.</p>
<form method="post">${CAMPOS.map(c => p[c] ? `<input type="hidden" name="${c}" value="${esc(p[c])}">` : '').join('')}
<label>Seu nome<input name="nome" value="${esc(nome)}" autocomplete="name" required maxlength="40"></label>
<label>Senha da equipe<input name="senha" type="password" autocomplete="current-password" required></label>
${erro ? `<p class="erro" role="alert">${esc(erro)}</p>` : ''}<button>Conectar</button></form>`;
  return `<!DOCTYPE html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Conectar · CRM E-co Broker</title><style>
@font-face{font-family:Gilroy;src:url(/novo/assets/gilroy-Light.woff2);font-weight:300}@font-face{font-family:Gilroy;src:url(/novo/assets/gilroy-Medium.woff2);font-weight:500}@font-face{font-family:Gilroy;src:url(/novo/assets/gilroy-Bold.woff2);font-weight:700}@font-face{font-family:Gilroy;src:url(/novo/assets/gilroy-Heavy.woff2);font-weight:900}
*{box-sizing:border-box;margin:0}body{min-height:100vh;display:grid;align-content:center;justify-items:center;padding:32px 20px;background:#1C1C24;color:#fff;font:500 17px/1.45 Gilroy,system-ui,sans-serif}main{width:min(440px,100%)}img{width:128px;display:block;margin-bottom:44px}
h1{font-weight:300;font-size:2.3rem;line-height:1.05;letter-spacing:-.03em;text-wrap:balance}h1 b{font-weight:900;color:#B8D440}p{color:#dcdbe0;margin-top:14px}form{margin-top:28px;display:grid;gap:16px}label{display:grid;gap:7px;font-weight:700;font-size:.95rem}
input{height:54px;padding:0 16px;border:2px solid #45444e;border-radius:10px;background:#2B2A31;color:#fff;font:inherit;outline:0}input:focus{border-color:#B8D440}button{height:58px;border:0;border-radius:10px;background:#B8D440;color:#1C1C24;font:700 1.08rem Gilroy,system-ui,sans-serif;cursor:pointer;clip-path:polygon(0 0,calc(100% - 18px) 0,100% 18px,100% 100%,0 100%)}button:hover{background:#fff}.erro{color:#ff9a90;font-weight:700;margin:0}</style>
<main><img src="/assets/logo.webp" alt="E-co Broker">${miolo}</main></html>`;
}

export async function autorizar(req, p, origem) {
  const html = (status, corpo) => ({ status, html: corpo });
  if (!configurado()) return html(503, tela(p, { fatal: 'O CRM ainda não foi configurado: falta a senha da equipe.' }));
  const { erro } = pedido(p, origem);
  if (erro) return html(400, tela(p, { fatal: erro }));
  if (req.method !== 'POST') return html(200, tela(p));
  const r = await entrar(req, p.nome, p.senha);
  if (r.erro) return html(r.status, tela(p, { erro: r.erro, nome: p.nome }));
  const u = new URL(p.redirect_uri);
  u.searchParams.set('code', assinar('codigo', { id: crypto.randomUUID(), n: r.nome, c: p.client_id, r: p.redirect_uri, d: p.code_challenge, a: origem }, 120));
  if (p.state) u.searchParams.set('state', p.state);
  u.searchParams.set('iss', origem);
  return { status: 303, para: u.href };
}

export async function trocar(p, origem) {
  const nega = e => [400, { error: e }];
  if (!configurado()) return [503, { error: 'temporarily_unavailable' }];
  if (p.resource && p.resource.replace(/\/$/, '') !== origem + '/mcp') return nega('invalid_target');
  let nome, cliente;
  if (p.grant_type === 'authorization_code') {
    const c = conferir('codigo', p.code);
    if (!c || c.a !== origem || c.c !== p.client_id || c.r !== p.redirect_uri) return nega('invalid_grant');
    if (!igual(crypto.createHash('sha256').update(String(p.code_verifier ?? '')).digest('base64url'), c.d)) return nega('invalid_grant');
    const [uso] = await sql('insert into codigos_usados (id) values ($1) on conflict do nothing returning id', [c.id]);
    if (!uso) return nega('invalid_grant');
    ({ n: nome, c: cliente } = c);
  } else if (p.grant_type === 'refresh_token') {
    const c = conferir('renovar', p.refresh_token);
    if (!c || c.a !== origem || c.c !== p.client_id) return nega('invalid_grant');
    ({ n: nome, c: cliente } = c);
  } else return nega('unsupported_grant_type');
  return [200, {
    access_token: assinar('acesso', { n: nome, a: origem }, HORA), token_type: 'Bearer', expires_in: HORA,
    refresh_token: assinar('renovar', { n: nome, c: cliente, a: origem }, 60 * DIA), scope: 'crm',
  }];
}

export function portador(req, origem) {
  if (!configurado()) return null;
  const m = /^Bearer (\S+)$/i.exec(req.headers.authorization || '');
  const d = m && conferir('acesso', m[1]);
  return d && d.a === origem ? d : null;
}
