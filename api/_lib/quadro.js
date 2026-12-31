// Quadro no estilo Trello, só para a rotina da equipe: não se liga aos cadastros do site.
import { sql } from './banco.js';
import { Invalido, QUANDO, anotar, exige, txt } from './contatos.js';

const inteiro = (v, campo) => { exige(Number.isSafeInteger(+v) && +v > 0, campo); return +v; };
const HOJE = `(now() at time zone 'America/Bahia')::date`;
const texto = (v, max) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, max); // mantém as quebras de linha

export async function resumoQuadro() {
  const [r] = await sql(`select count(*)::int total, count(*) filter (where prazo < ${HOJE})::int atrasados from quadro_cartoes where not feito`);
  return r;
}

export async function quadro() {
  const listas = await sql('select id::int, nome from quadro_listas order by ordem, id');
  const cartoes = await sql(`select id::int, lista_id::int, titulo, responsavel, to_char(prazo, 'YYYY-MM-DD') prazo, feito,
    (not feito and prazo < ${HOJE}) is true atrasado, descricao <> '' tem_descricao, itens
    from quadro_cartoes order by ordem, id`);
  return {
    listas: listas.map(l => ({ ...l, cartoes: cartoes.filter(c => c.lista_id === l.id).map(({ itens, ...c }) => ({ ...c, itens_total: itens.length, itens_feitos: itens.filter(i => i.ok).length })) })),
  };
}

export async function verCartao({ id }) {
  const [c] = await sql(`select id::int, lista_id::int, titulo, descricao, responsavel, to_char(prazo, 'YYYY-MM-DD') prazo, feito, itens,
    ${QUANDO('criado_em')} criado_em from quadro_cartoes where id = $1`, [inteiro(id, 'número do cartão')]);
  if (!c) throw new Invalido('cartão não encontrado');
  c.historico = await sql(`select ${QUANDO('quando')} quando, quem, texto from historico where tipo = 'cartao' and contato_id = $1 order by id desc limit 200`, [c.id]);
  return { cartao: c };
}

const lista = async id => {
  const [l] = await sql('select id::int, nome from quadro_listas where id = $1', [inteiro(id, 'lista')]);
  if (!l) throw new Invalido('lista não encontrada');
  return l;
};

// Só os campos enviados mudam: duas pessoas no mesmo cartão não apagam o trabalho uma da outra.
export async function salvarCartao(d, quem) {
  const c = {};
  if (d.titulo !== undefined || !d.id) { c.titulo = txt(d.titulo, 160); exige(c.titulo, 'título do cartão'); }
  if (d.descricao !== undefined) c.descricao = texto(d.descricao, 5000);
  if (d.responsavel !== undefined) c.responsavel = txt(d.responsavel, 40);
  if (d.feito !== undefined) c.feito = d.feito === true;
  if (d.prazo !== undefined) {
    exige(!d.prazo || (/^20\d\d-\d\d-\d\d$/.test(d.prazo) && new Date(d.prazo + 'T00:00:00Z').toJSON?.()?.slice(0, 10) === d.prazo), 'prazo');
    c.prazo = d.prazo || null;
  }
  if (d.itens !== undefined) {
    exige(Array.isArray(d.itens) && d.itens.length <= 100, 'checklist');
    c.itens = JSON.stringify(d.itens.map(i => ({ texto: txt(i?.texto, 200), ok: i?.ok === true })).filter(i => i.texto));
  }
  const cols = () => Object.keys(c), par = (k, i) => `$${i + 1}${k === 'itens' ? '::jsonb' : k === 'prazo' ? '::date' : ''}`;
  if (d.id) {
    const { cartao } = await verCartao(d);
    exige(cols().length, 'o que mudar');
    await sql(`update quadro_cartoes set ${cols().map((k, i) => `${k} = ${par(k, i)}`).join(', ')} where id = $${cols().length + 1}`, [...Object.values(c), cartao.id]);
    if (c.feito !== undefined && c.feito !== cartao.feito) await anotar('cartao', cartao.id, quem, c.feito ? 'Marcou como feito.' : 'Reabriu o cartão.');
    return verCartao(d);
  }
  c.lista_id = d.lista_id ? (await lista(d.lista_id)).id : (await quadro()).listas[0].id;
  const [n] = await sql(`insert into quadro_cartoes (${cols()}, ordem) values (${cols().map(par)},
    (select coalesce(max(ordem), 0) + 1 from quadro_cartoes where lista_id = $${cols().indexOf('lista_id') + 1})) returning id::int`, Object.values(c));
  await anotar('cartao', n.id, quem, 'Criou o cartão.');
  return verCartao(n);
}

export async function moverCartao({ id, lista_id, antes_de }, quem) {
  const { cartao } = await verCartao({ id }), para = await lista(lista_id);
  let ordem = 1e9;
  if (antes_de) {
    const [a] = await sql('select ordem from quadro_cartoes where id = $1 and lista_id = $2', [inteiro(antes_de, 'posição'), para.id]);
    if (a) ordem = a.ordem - 0.5;
  }
  await sql('update quadro_cartoes set lista_id = $1, ordem = $2 where id = $3', [para.id, ordem, cartao.id]);
  await sql(`update quadro_cartoes c set ordem = n.pos from (select id, row_number() over (order by ordem, id) pos from quadro_cartoes where lista_id = $1) n where c.id = n.id`, [para.id]);
  if (para.id !== cartao.lista_id) {
    // Entrar na lista "Feito" conclui o cartão; sair dela reabre.
    const pronta = n => /^(feit|conclu[ií]d|pront)[oa]s?$/i.test(n), veio = pronta((await lista(cartao.lista_id)).nome), vai = pronta(para.nome);
    if (veio !== vai) await sql('update quadro_cartoes set feito = $1 where id = $2', [vai, cartao.id]);
    await anotar('cartao', cartao.id, quem, `Moveu para ${para.nome}.`);
  }
  return quadro();
}

export async function comentarCartao({ id, comentario }, quem) {
  const t = texto(comentario, 1000); exige(t, 'comentário');
  const { cartao } = await verCartao({ id });
  await anotar('cartao', cartao.id, quem, t);
  return verCartao({ id });
}

export async function apagarCartao({ id }) {
  const { cartao } = await verCartao({ id });
  await sql(`delete from historico where tipo = 'cartao' and contato_id = $1`, [cartao.id]);
  await sql('delete from quadro_cartoes where id = $1', [cartao.id]);
  return quadro();
}

export async function salvarLista({ id, nome }) {
  const n = txt(nome, 40); exige(n, 'nome da lista');
  if (id) await sql('update quadro_listas set nome = $1 where id = $2', [n, (await lista(id)).id]);
  else {
    const [{ total }] = await sql('select count(*)::int total from quadro_listas'); exige(total < 30, 'o quadro aceita até 30 listas');
    await sql('insert into quadro_listas (nome, ordem) select $1, coalesce(max(ordem), 0) + 1 from quadro_listas', [n]);
  }
  return quadro();
}

export async function moverLista({ id, lado }) {
  const q = await quadro(), ids = q.listas.map(l => l.id), i = ids.indexOf(+id), j = i + (lado === 'esquerda' ? -1 : 1);
  exige(i >= 0, 'lista');
  if (j >= 0 && j < ids.length) {
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await sql(`update quadro_listas l set ordem = n.pos from unnest($1::bigint[]) with ordinality n(id, pos) where l.id = n.id`, [ids]);
  }
  return quadro();
}

export async function apagarLista({ id }) {
  const l = (await quadro()).listas;
  const alvo = l.find(x => x.id === +id);
  exige(alvo, 'lista'); exige(!alvo.cartoes.length, 'mova ou apague os cartões antes de apagar a lista'); exige(l.length > 1, 'o quadro precisa de pelo menos uma lista');
  await sql('delete from quadro_listas where id = $1', [alvo.id]);
  return quadro();
}
