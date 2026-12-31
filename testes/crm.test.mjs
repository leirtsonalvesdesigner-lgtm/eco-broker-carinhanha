// Testa o CRM inteiro com banco local: envio pelo site, painel, login dos chats e ferramentas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const SENHA = crypto.randomUUID(), O = 'http://localhost:5599';
let srv, biscoito;
const post = (rota, d, h = {}) => fetch(O + rota, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(d), redirect: 'manual' });
const crm = async (acao, d = {}) => { const r = await post('/api/crm', { acao, ...d }, { Cookie: biscoito }); return [r.status, await r.json()]; };
const cad = (x = {}) => ({ tipo: 'cadastro', lgpd: true, nome: 'Maria Teste da Silva', cpf: '529.982.247-25', nascimento: '10/05/1990', email: 'maria@exemplo.com', whatsapp: '(77) 9 9999-0001', cep: '46445-000', rua: 'Rua A', numero: '10', complemento: '', bairro: 'Centro', cidade: 'Carinhanha', uf: 'BA', energia_solar: 'Ainda não, mas pretendo ter', ...x });
const ind = (x = {}) => ({ tipo: 'indicacao', lgpd: true, indicador_nome: 'Maria Teste da Silva', indicador_cpf: '52998224725', indicador_whatsapp: '77999990001', nome: '=João Teste', whatsapp: '77999990002', cidade: 'Carinhanha - BA', tipo_imovel: 'Comércio', ...x });

before(async () => {
  srv = spawn(process.execPath, [path.join(import.meta.dirname, '../servidor-local.mjs')], { env: { ...process.env, PORT: 5599, CRM_SENHA: SENHA, CRM_BANCO_LOCAL: 'memory://', DATABASE_URL: '', POSTGRES_URL: '' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise(ok => srv.stdout.once('data', ok));
});
after(() => srv.kill());

test('site: aceita dados certos e recusa errados', async () => {
  assert.equal((await post('/api/enviar', cad())).status, 200);
  assert.equal((await post('/api/enviar', ind())).status, 200);
  for (const x of [{ cpf: '111.111.111-11' }, { nascimento: '01/01/2020' }, { nascimento: '31/02/1990' }, { lgpd: false }, { email: 'x' }, { energia_solar: 'outro' }, { tipo: 'x' }])
    assert.equal((await post('/api/enviar', cad(x))).status, 400, JSON.stringify(x));
  assert.equal((await post('/api/enviar', cad(), { Origin: 'https://outro.com' })).status, 403);
  assert.equal((await post('/api/enviar', cad({ whatsapp: '77988887777' }))).status, 200); // repetido
  assert.equal((await post('/api/enviar', ind({ whatsapp: '77999990003', nome: 'Ana' }))).status, 200); // segunda indicação
});

test('painel: exige login', async () => {
  assert.equal((await post('/api/crm', { acao: 'abrir' })).status, 401);
  assert.equal((await post('/api/crm', { acao: 'abrir' }, { Cookie: 'eco_crm=abc.def' })).status, 401);
  assert.equal((await post('/api/entrar', { nome: 'Equipe', senha: 'errada' })).status, 401);
  const r = await post('/api/entrar', { nome: 'Equipe', senha: SENHA });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  biscoito = r.headers.get('set-cookie').split(';')[0];
});

test('painel: organiza, busca, atualiza, exporta e apaga', async () => {
  const [, d] = await crm('abrir');
  assert.equal(d.resumo.cadastro.total, 1); assert.equal(d.resumo.cadastro.hoje, 1); assert.equal(d.resumo.indicacao.total, 2);
  assert.equal(d.lista.contatos[0].cpf, '***.982.247-**');
  for (const busca of ['maria', '529.982', '99999-0001', 'carinhanha']) assert.equal((await crm('listar', { busca }))[1].encontrados, 1, busca);
  assert.equal((await crm('listar', { busca: "%' or 1=1" }))[1].encontrados, 0);
  const id = d.lista.contatos[0].id;
  let [, v] = await crm('ver', { tipo: 'cadastro', id });
  assert.equal(v.contato.cpf, '529.982.247-25'); assert.equal(v.contato.nascimento, '10/05/1990');
  assert.equal(v.contato.whatsapp, '(77) 99999-0001'); assert.match(v.contato.historico[0].texto, /de novo.*98888-7777/);
  [, v] = await crm('atualizar', { tipo: 'cadastro', id, etapa: 'Em contato', observacao: 'Ligar amanhã' });
  assert.equal(v.contato.etapa, 'Em contato'); assert.equal(v.contato.historico[0].quem, 'Equipe');
  assert.equal((await crm('atualizar', { tipo: 'cadastro', id, etapa: 'Inventada' }))[0], 400);
  assert.equal((await crm('ver', { tipo: 'constructor', id }))[0], 400);
  const [, p] = await crm('planilha', { tipo: 'indicacao' });
  assert.match(p.csv, /"'=João Teste"/); assert.match(p.csv, /"529.982.247-25"/);
  const alvo = (await crm('listar', { tipo: 'indicacao', busca: 'Ana' }))[1].contatos[0].id;
  assert.equal((await crm('apagar', { tipo: 'indicacao', id: alvo }))[0], 200);
  assert.equal((await crm('resumo'))[1].indicacao.total, 1);
});

test('perfil: foto, cargo e nome reconhecido', async () => {
  const foto = 'data:image/jpeg;base64,' + 'A'.repeat(400);
  const [s, r] = await crm('perfil', { cargo: 'Vendas', cor: 'oliva', foto });
  assert.equal(s, 200); assert.deepEqual(r.equipe.find(p => p.nome === 'Equipe'), { nome: 'Equipe', cargo: 'Vendas', cor: 'oliva', foto });
  for (const x of [{ foto: 'data:image/svg+xml;base64,AAAA' }, { foto: 'https://x.com/a.jpg' }, { foto: 'data:image/jpeg;base64,' + 'A'.repeat(70000) }, { cor: 'red' }]) assert.equal((await crm('perfil', { cargo: '', cor: 'verde', foto: '', ...x }))[0], 400);
  assert.equal((await (await post('/api/entrar', { nome: ' EQUIPE ', senha: SENHA })).json()).nome, 'Equipe');
});

test('quadro: listas, cartões e ordem', async () => {
  const certo = async (acao, d) => { const [s, j] = await crm(acao, d); assert.equal(s, 200, acao + ' ' + JSON.stringify(j)); return j; };
  let q = await certo('quadro');
  assert.deepEqual(q.listas.map(l => l.nome), ['A fazer', 'Fazendo', 'Feito']);
  const [a, b] = q.listas.map(l => l.id), ids = [];
  for (const titulo of ['Um', 'Dois', 'Três']) ids.push((await certo('cartao_salvar', { lista_id: a, titulo })).cartao.id);
  const ordem = (q, l) => q.listas.find(x => x.id === l).cartoes.map(c => c.titulo).join();
  assert.equal(ordem(await certo('cartao_mover', { id: ids[2], lista_id: a, antes_de: ids[0] }), a), 'Três,Um,Dois');
  assert.equal(ordem(await certo('cartao_mover', { id: ids[2], lista_id: a }), a), 'Um,Dois,Três');
  await certo('cartao_mover', { id: ids[0], lista_id: b });
  q = await certo('cartao_mover', { id: ids[1], lista_id: b, antes_de: ids[0] });
  assert.equal(ordem(q, b), 'Dois,Um'); assert.equal(ordem(q, a), 'Três');
  let { cartao: c } = await certo('cartao_salvar', { id: ids[0], descricao: 'linha 1\nlinha 2', prazo: '2020-01-05', responsavel: 'Ana', itens: [{ texto: 'x', ok: true }, { texto: 'y', ok: false }, { texto: ' ' }] });
  assert.equal(c.descricao, 'linha 1\nlinha 2'); assert.equal(c.titulo, 'Um'); assert.equal(c.itens.length, 2);
  assert.deepEqual((await certo('resumo')).quadro, { total: 3, atrasados: 1 });
  c = (await certo('cartao_salvar', { id: ids[0], feito: true, prazo: '' })).cartao;
  assert.equal(c.prazo, null); assert.equal(c.responsavel, 'Ana'); assert.match(c.historico[0].texto, /feito/);
  assert.equal((await certo('cartao_comentar', { id: ids[0], comentario: 'Oi' })).cartao.historico[0].quem, 'Equipe');
  for (const d of [{ titulo: ' ' }, { titulo: 'x', prazo: '2027-02-31' }, { titulo: 'x', lista_id: 999 }]) assert.equal((await crm('cartao_salvar', d))[0], 400, JSON.stringify(d));
  assert.equal((await crm('lista_apagar', { id: a }))[0], 400);
  const nova = (await certo('lista_salvar', { nome: 'Ideias' })).listas.at(-1);
  assert.equal((await certo('lista_mover', { id: nova.id, lado: 'esquerda' })).listas[2].nome, 'Ideias');
  assert.equal((await certo('lista_apagar', { id: nova.id })).listas.length, 3);
  const f = q.listas[2].id, estado = (q, i) => q.listas.flatMap(l => l.cartoes).find(c => c.id === i).feito;
  assert.equal(estado(await certo('cartao_mover', { id: ids[2], lista_id: f }), ids[2]), true);
  assert.equal(estado(await certo('cartao_mover', { id: ids[2], lista_id: a }), ids[2]), false);
  await certo('cartao_apagar', { id: ids[1] });
});

const conectar = async (retorno, volta = retorno) => {
  const verif = crypto.randomBytes(32).toString('base64url');
  const cli = await (await post('/oauth/registrar', { redirect_uris: [retorno], client_name: 'teste' })).json();
  const p = { response_type: 'code', client_id: cli.client_id, redirect_uri: volta, state: 'xyz', code_challenge: crypto.createHash('sha256').update(verif).digest('base64url'), code_challenge_method: 'S256', resource: O + '/mcp' };
  const form = d => fetch(O + '/oauth/autorizar', { method: 'POST', body: new URLSearchParams(d), redirect: 'manual' });
  const tok = d => fetch(O + '/oauth/token', { method: 'POST', body: new URLSearchParams(d) });
  return { p, verif, form, tok, tela: await fetch(O + '/oauth/autorizar?' + new URLSearchParams(p)) };
};

test('login dos chats: só destinos conhecidos, código de uso único', async () => {
  for (const u of ['https://malicioso.com/cb', 'https://claude.ai.malicioso.com/api/mcp/auth_callback', 'https://claude.ai/outra', 'javascript:alert(1)', 'https://x@claude.ai/api/mcp/auth_callback'])
    assert.equal((await post('/oauth/registrar', { redirect_uris: [u] })).status, 400, u);
  assert.equal((await conectar('https://claude.ai/api/mcp/auth_callback', 'https://malicioso.com/')).tela.status, 400);
  assert.equal((await conectar('http://localhost:1111/callback', 'http://localhost:2222/callback')).tela.status, 200);
  for (const [u, nome] of [['https://chatgpt.com/connector/oauth/abc_1', 'ChatGPT'], ['https://claude.ai/api/mcp/auth_callback', 'Claude']]) {
    const c = await conectar(u);
    assert.match(await c.tela.text(), new RegExp(`ao <b>${nome}</b>`));
    assert.equal((await c.form({ ...c.p, nome: 'Equipe', senha: 'errada' })).status, 401);
    const r = await c.form({ ...c.p, nome: 'Equipe', senha: SENHA });
    assert.equal(r.status, 303);
    const l = new URL(r.headers.get('location'));
    assert.ok(l.href.startsWith(u)); assert.equal(l.searchParams.get('state'), 'xyz'); assert.equal(l.searchParams.get('iss'), O);
    const troca = { grant_type: 'authorization_code', code: l.searchParams.get('code'), client_id: c.p.client_id, redirect_uri: u, code_verifier: c.verif, resource: O + '/mcp' };
    assert.equal((await c.tok({ ...troca, code_verifier: 'errado' })).status, 400);
    const t = await (await c.tok(troca)).json();
    assert.ok(t.access_token);
    assert.equal((await c.tok(troca)).status, 400);
    const n = await (await c.tok({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: c.p.client_id })).json();
    assert.ok(n.access_token);
    globalThis.ficha = n.access_token; globalThis.renova = n.refresh_token;
  }
});

test('ferramentas dos chats', async () => {
  const s = await post('/mcp', {});
  assert.equal(s.status, 401); assert.match(s.headers.get('www-authenticate'), /resource_metadata="http/);
  assert.equal((await post('/mcp', {}, { Authorization: 'Bearer ' + renova })).status, 401);
  for (const u of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) assert.equal((await (await fetch(O + u)).json()).resource, O + '/mcp');
  const c = new Client({ name: 't', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(O + '/mcp'), { requestInit: { headers: { Authorization: 'Bearer ' + ficha } } }));
  const { tools } = await c.listTools();
  assert.deepEqual(tools.map(t => t.name), ['abrir_crm', 'buscar_contatos', 'ver_resumo', 'ver_contato', 'atualizar_contato', 'ver_quadro', 'ver_cartao', 'salvar_cartao', 'mover_cartao', 'comentar_cartao']);
  const uri = tools[0]._meta.ui.resourceUri;
  const { contents: [h] } = await c.readResource({ uri });
  assert.equal(h.mimeType, 'text/html;profile=mcp-app'); assert.match(h.text, /<html data-chat/); assert.match(h.text, /url\(data:font\/woff2;base64,/); assert.doesNotMatch(h.text, /["(]\/(novo|assets)\//);
  if (process.env.SALVAR_PAINEL) (await import('node:fs')).writeFileSync(process.env.SALVAR_PAINEL, h.text);
  const a = await c.callTool({ name: 'abrir_crm', arguments: {} });
  assert.equal(a.structuredContent.resumo.cadastro.total, 1);
  assert.ok(a._meta.equipe.length); assert.ok(!a.content[0].text.includes('data:image'));
  const id = a.structuredContent.lista.contatos[0].id;
  const v = await c.callTool({ name: 'atualizar_contato', arguments: { tipo: 'cadastro', id, etapa: 'Fechado' } });
  assert.equal(v.structuredContent.contato.etapa, 'Fechado'); assert.equal(v.structuredContent.contato.historico[0].quem, 'Equipe');
  assert.ok((await c.callTool({ name: 'ver_contato', arguments: { tipo: 'cadastro', id: 999 } })).isError);
  const k = await c.callTool({ name: 'salvar_cartao', arguments: { titulo: 'Pelo chat', prazo: '2027-01-10' } });
  assert.equal(k.structuredContent.cartao.historico[0].quem, 'Equipe');
  const q = await c.callTool({ name: 'abrir_crm', arguments: { quadro: true } });
  assert.ok(q.structuredContent.quadro.listas[0].cartoes.some(x => x.titulo === 'Pelo chat'));
  await c.close();
});
