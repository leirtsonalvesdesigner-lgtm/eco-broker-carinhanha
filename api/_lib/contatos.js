import { sql } from './banco.js';

export const ETAPAS = ['Novo', 'Em contato', 'Proposta enviada', 'Fechado', 'Sem interesse'];
const SOLAR = ['Já tenho energia solar', 'Ainda não, mas pretendo ter', 'Não tenho interesse'];
const IMOVEL = ['Residência', 'Comércio', 'Propriedade rural', 'Indústria / empresa'];
const TABELA = { cadastro: 'cadastros', indicacao: 'indicacoes' };
const POR_PAGINA = 50;

export class Invalido extends Error {}

/* ---------- validação ---------- */
const dig = v => String(v ?? '').replace(/\D/g, '');
export const txt = (v, max = 160) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const cpfOk = c => {
  if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  for (let t = 9; t < 11; t++) {
    let s = 0;
    for (let i = 0; i < t; i++) s += +c[i] * (t + 1 - i);
    if (((s * 10) % 11) % 10 !== +c[t]) return false;
  }
  return true;
};
const dataOk = v => {
  const m = String(v ?? '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m || +m[3] <= 1900) return null;
  const d = new Date(Date.UTC(+m[3], m[2] - 1, +m[1]));
  if (d.getUTCDate() !== +m[1] || d.getUTCMonth() !== m[2] - 1) return null;
  const limite = new Date(); limite.setUTCFullYear(limite.getUTCFullYear() - 18);
  return d <= limite ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
export const exige = (ok, campo) => { if (!ok) throw new Invalido(campo); };
const nomeOk = n => n.split(/\s+/).filter(p => p.length > 1).length >= 2;
const telOk = t => t.length === 10 || t.length === 11;

/* ---------- entrada pelo site ---------- */
export async function receber(d) {
  exige(d && typeof d === 'object', 'dados');
  exige(d.lgpd === true, 'autorização de uso dos dados');
  if (d.tipo === 'cadastro') {
    const nasc = dataOk(d.nascimento);
    const c = {
      nome: txt(d.nome), cpf: dig(d.cpf), nascimento: nasc, email: txt(d.email).toLowerCase(), whatsapp: dig(d.whatsapp),
      cep: dig(d.cep), rua: txt(d.rua), numero: txt(d.numero, 20), complemento: txt(d.complemento, 80), bairro: txt(d.bairro, 80),
      cidade: txt(d.cidade, 80), uf: txt(d.uf, 2).toUpperCase(), energia_solar: d.energia_solar,
    };
    exige(nomeOk(c.nome), 'nome completo'); exige(cpfOk(c.cpf), 'CPF'); exige(nasc, 'data de nascimento');
    exige(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c.email), 'e-mail'); exige(telOk(c.whatsapp), 'WhatsApp');
    exige(c.cep.length === 8, 'CEP'); exige(c.rua, 'rua'); exige(c.numero, 'número'); exige(c.bairro, 'bairro');
    exige(c.cidade, 'cidade'); exige(/^[A-Z]{2}$/.test(c.uf), 'UF'); exige(SOLAR.includes(c.energia_solar), 'energia solar');
    await gravar('cadastro', c, ['cpf'], `Enviou o cadastro de novo pelo site. WhatsApp ${fone(c.whatsapp)}, e-mail ${c.email}, ${c.rua}, ${c.numero}, ${c.bairro}, ${c.cidade}/${c.uf}.`);
  } else if (d.tipo === 'indicacao') {
    const c = {
      indicador_nome: txt(d.indicador_nome), indicador_cpf: dig(d.indicador_cpf), indicador_whatsapp: dig(d.indicador_whatsapp),
      nome: txt(d.nome), whatsapp: dig(d.whatsapp), cidade: txt(d.cidade, 80), tipo_imovel: d.tipo_imovel,
    };
    exige(nomeOk(c.indicador_nome), 'seu nome completo'); exige(cpfOk(c.indicador_cpf), 'seu CPF'); exige(telOk(c.indicador_whatsapp), 'seu WhatsApp');
    exige(c.nome, 'nome do indicado'); exige(telOk(c.whatsapp), 'WhatsApp do indicado'); exige(c.cidade, 'cidade do indicado');
    exige(IMOVEL.includes(c.tipo_imovel), 'tipo de imóvel');
    await gravar('indicacao', c, ['indicador_cpf', 'whatsapp'], `Indicação enviada de novo pelo site por ${c.indicador_nome}.`);
  } else throw new Invalido('tipo');
}

// Quem envia duas vezes não vira dois contatos: o segundo envio entra no histórico do primeiro.
async function gravar(tipo, c, chave, repetido) {
  const cols = Object.keys(c), vals = Object.values(c);
  const [novo] = await sql(`insert into ${TABELA[tipo]} (${cols}) values (${cols.map((_, i) => '$' + (i + 1))})
    on conflict (${chave}) do nothing returning id`, vals);
  if (novo) return anotar(tipo, novo.id, 'Site', tipo === 'cadastro' ? 'Cadastro recebido pelo site.' : 'Indicação recebida pelo site.');
  const [velho] = await sql(`select id from ${TABELA[tipo]} where ${chave.map((k, i) => `${k} = $${i + 1}`).join(' and ')}`, chave.map(k => c[k]));
  if (velho) await anotar(tipo, velho.id, 'Site', repetido);
}
export const anotar = (tipo, id, quem, texto) => sql('insert into historico (tipo, contato_id, quem, texto) values ($1,$2,$3,$4)', [tipo, id, quem, texto]);

/* ---------- consulta ---------- */
const fone = t => t.length === 11 ? `(${t.slice(0, 2)}) ${t.slice(2, 7)}-${t.slice(7)}` : `(${t.slice(0, 2)}) ${t.slice(2, 6)}-${t.slice(6)}`;
const cpfTxt = c => `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
const cpfOculto = c => `***.${c.slice(3, 6)}.${c.slice(6, 9)}-**`;
export const QUANDO = col => `to_char(${col} at time zone 'America/Bahia', 'DD/MM/YYYY HH24:MI')`;
const tabela = tipo => { exige(Object.hasOwn(TABELA, tipo ?? ''), 'tipo'); return TABELA[tipo]; };

function filtro({ tipo, busca, etapa }) {
  const onde = [], v = [];
  if (etapa) { exige(ETAPAS.includes(etapa), 'etapa'); v.push(etapa); onde.push(`etapa = $${v.length}`); }
  const b = txt(busca, 80);
  if (b) {
    v.push('%' + b.replace(/[\\%_]/g, '\\$&') + '%');
    const p = '$' + v.length;
    const cols = tipo === 'cadastro' ? ['nome', 'email', 'bairro', 'cidade'] : ['nome', 'indicador_nome', 'cidade'];
    const ou = cols.map(c => `${c} ilike ${p}`);
    const n = dig(b);
    if (n.length >= 3 && !/[a-z]/i.test(b)) {
      v.push('%' + n + '%');
      for (const c of tipo === 'cadastro' ? ['cpf', 'whatsapp'] : ['whatsapp', 'indicador_cpf', 'indicador_whatsapp']) ou.push(`${c} like $${v.length}`);
    }
    onde.push(`(${ou.join(' or ')})`);
  }
  return { onde: onde.length ? 'where ' + onde.join(' and ') : '', v };
}

export async function resumo() {
  const r = {};
  for (const [tipo, t] of Object.entries(TABELA)) {
    const linhas = await sql(`select etapa, count(*)::int n,
      count(*) filter (where (criado_em at time zone 'America/Bahia')::date = (now() at time zone 'America/Bahia')::date)::int hoje
      from ${t} group by etapa`);
    r[tipo] = { total: 0, hoje: 0, etapas: Object.fromEntries(ETAPAS.map(e => [e, 0])) };
    for (const l of linhas) { r[tipo].total += l.n; r[tipo].hoje += l.hoje; r[tipo].etapas[l.etapa] = l.n; }
  }
  return r;
}

export async function listar({ tipo = 'cadastro', busca, etapa, pagina = 1 } = {}) {
  const t = tabela(tipo), { onde, v } = filtro({ tipo, busca, etapa });
  pagina = Math.max(1, Math.min(10000, Math.trunc(+pagina) || 1));
  const cols = tipo === 'cadastro' ? 'cpf, bairro, uf, energia_solar' : 'indicador_nome, tipo_imovel';
  const [{ n }] = await sql(`select count(*)::int n from ${t} ${onde}`, v);
  const linhas = await sql(`select id::int, nome, whatsapp, cidade, etapa, ${cols}, ${QUANDO('criado_em')} recebido_em
    from ${t} ${onde} order by criado_em desc, id desc limit ${POR_PAGINA} offset ${(pagina - 1) * POR_PAGINA}`, v);
  return {
    tipo, busca: txt(busca, 80), etapa: etapa || '', pagina, paginas: Math.max(1, Math.ceil(n / POR_PAGINA)), encontrados: n,
    contatos: linhas.map(l => ({ ...l, whatsapp: fone(l.whatsapp), ...(l.cpf && { cpf: cpfOculto(l.cpf) }) })),
  };
}

export async function ver({ tipo, id }) {
  const t = tabela(tipo);
  exige(Number.isSafeInteger(+id) && +id > 0, 'número do contato');
  const extra = tipo === 'cadastro' ? `, to_char(nascimento, 'DD/MM/YYYY') nascimento` : '';
  const [l] = await sql(`select *, id::int id, ${QUANDO('criado_em')} recebido_em, ${QUANDO('lgpd_em')} autorizou_em ${extra} from ${t} where id = $1`, [+id]);
  if (!l) throw new Invalido('contato não encontrado');
  delete l.criado_em; delete l.lgpd_em; delete l.atualizado_em;
  l.whatsapp = fone(l.whatsapp);
  if (l.cpf) { l.cpf = cpfTxt(l.cpf); l.cep = l.cep.slice(0, 5) + '-' + l.cep.slice(5); }
  if (l.indicador_cpf) { l.indicador_cpf = cpfTxt(l.indicador_cpf); l.indicador_whatsapp = fone(l.indicador_whatsapp); }
  l.historico = await sql(`select ${QUANDO('quando')} quando, quem, texto from historico where tipo = $1 and contato_id = $2 order by id desc limit 200`, [tipo, +id]);
  return { tipo, contato: l };
}

export async function atualizar({ tipo, id, etapa, observacao }, quem) {
  const t = tabela(tipo), obs = txt(observacao, 1000);
  exige(etapa || obs, 'informe a etapa ou uma observação');
  if (etapa) exige(ETAPAS.includes(etapa), 'etapa');
  const { contato } = await ver({ tipo, id });
  if (etapa && etapa !== contato.etapa) {
    await sql(`update ${t} set etapa = $1, atualizado_em = now() where id = $2`, [etapa, contato.id]);
    await anotar(tipo, contato.id, quem, `Etapa: ${contato.etapa} → ${etapa}`);
  }
  if (obs) await anotar(tipo, contato.id, quem, obs);
  return ver({ tipo, id });
}

export async function apagar({ tipo, id }) {
  const t = tabela(tipo);
  const { contato } = await ver({ tipo, id });
  await sql('delete from historico where tipo = $1 and contato_id = $2', [tipo, contato.id]);
  await sql(`delete from ${t} where id = $1`, [contato.id]);
  return { apagado: true };
}

export async function planilha({ tipo }) {
  const t = tabela(tipo);
  const campos = tipo === 'cadastro'
    ? { Nome: 'nome', CPF: 'cpf', Nascimento: `to_char(nascimento,'DD/MM/YYYY')`, 'E-mail': 'email', WhatsApp: 'whatsapp', CEP: 'cep', Rua: 'rua', Número: 'numero', Complemento: 'complemento', Bairro: 'bairro', Cidade: 'cidade', UF: 'uf', 'Energia solar': 'energia_solar' }
    : { Indicado: 'nome', 'WhatsApp do indicado': 'whatsapp', 'Cidade do indicado': 'cidade', 'Energia solar para': 'tipo_imovel', 'Quem indicou': 'indicador_nome', 'CPF de quem indicou': 'indicador_cpf', 'WhatsApp de quem indicou': 'indicador_whatsapp' };
  Object.assign(campos, { Etapa: 'etapa', 'Recebido em': QUANDO('criado_em'), 'Autorizou uso dos dados em': QUANDO('lgpd_em') });
  const nomes = Object.keys(campos);
  const linhas = await sql(`select ${Object.values(campos).map((c, i) => `${c} as c${i}`).join(', ')} from ${t} order by criado_em, id`);
  const formata = (nome, x) => /^CPF/.test(nome) ? cpfTxt(x) : /^WhatsApp/.test(nome) ? fone(x) : x;
  // apóstrofo na frente de = + - @ impede que o Excel execute um texto como fórmula
  const cel = x => { let s = String(x ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  return '\ufeff' + [nomes.map(cel), ...linhas.map(l => nomes.map((n, i) => cel(formata(n, l['c' + i]))))].map(l => l.join(';')).join('\r\n');
}
