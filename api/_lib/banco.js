// Banco Postgres. No ar usa a DATABASE_URL da Vercel; no computador, um banco local de teste.
let pronto;

const ESQUEMA = `
create table if not exists cadastros (
  id bigint generated always as identity primary key,
  criado_em timestamptz not null default now(),
  nome text not null, cpf text not null unique, nascimento date not null,
  email text not null, whatsapp text not null,
  cep text not null, rua text not null, numero text not null, complemento text not null default '',
  bairro text not null, cidade text not null, uf text not null,
  energia_solar text not null, lgpd_em timestamptz not null default now(),
  etapa text not null default 'Novo', atualizado_em timestamptz not null default now()
);
create table if not exists indicacoes (
  id bigint generated always as identity primary key,
  criado_em timestamptz not null default now(),
  indicador_nome text not null, indicador_cpf text not null, indicador_whatsapp text not null,
  nome text not null, whatsapp text not null, cidade text not null, tipo_imovel text not null,
  lgpd_em timestamptz not null default now(),
  etapa text not null default 'Novo', atualizado_em timestamptz not null default now(),
  unique (indicador_cpf, whatsapp)
);
create table if not exists historico (
  id bigint generated always as identity primary key,
  tipo text not null, contato_id bigint not null,
  quando timestamptz not null default now(), quem text not null, texto text not null
);
create index if not exists historico_contato on historico (tipo, contato_id);
create table if not exists perfis (chave text primary key, nome text not null, cargo text not null default '', cor text not null default 'verde', foto text not null default '');
create table if not exists quadro_listas (id bigint generated always as identity primary key, nome text not null, ordem double precision not null);
insert into quadro_listas (nome, ordem) select v.nome, v.ordem from (values ('A fazer', 1), ('Fazendo', 2), ('Feito', 3)) v(nome, ordem)
  where not exists (select 1 from quadro_listas);
create table if not exists quadro_cartoes (
  id bigint generated always as identity primary key,
  lista_id bigint not null references quadro_listas (id),
  titulo text not null, descricao text not null default '', responsavel text not null default '',
  prazo date, feito boolean not null default false, itens jsonb not null default '[]',
  ordem double precision not null, criado_em timestamptz not null default now()
);
create table if not exists limites (chave text primary key, inicio timestamptz not null default now(), total int not null default 1);
create table if not exists codigos_usados (id text primary key, quando timestamptz not null default now());
`;

async function abrir() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (url) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 10000 });
    pool.on('error', e => console.error('banco:', e.message));
    await pool.query(`begin; select pg_advisory_xact_lock(741852); ${ESQUEMA} commit;`);
    return pool;
  }
  if (!process.env.CRM_BANCO_LOCAL) throw new Error('DATABASE_URL não configurada');
  const nome = '@electric-sql/pglite';
  const { PGlite } = await import(nome);
  const db = new PGlite(process.env.CRM_BANCO_LOCAL);
  await db.exec(ESQUEMA);
  return db;
}

export async function sql(texto, valores = []) {
  pronto ??= abrir().catch(e => { pronto = undefined; throw e; });
  return (await (await pronto).query(texto, valores)).rows;
}

// true enquanto a chave estiver dentro do limite na janela de tempo
export async function dentroDoLimite(chave, maximo, minutos) {
  const [l] = await sql(`insert into limites as l (chave) values ($1)
    on conflict (chave) do update set
      total = case when l.inicio < now() - make_interval(mins => $2::int) then 1 else l.total + 1 end,
      inicio = case when l.inicio < now() - make_interval(mins => $2::int) then now() else l.inicio end
    returning total`, [chave, minutos]);
  return l.total <= maximo;
}
