// Perfil de cada pessoa da equipe: foto, cargo e cor. A chave é o nome usado para entrar.
import { sql } from './banco.js';
import { exige, txt } from './contatos.js';

const CORES = ['verde', 'claro', 'oliva', 'cinza'];
const chave = n => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// "leirtson" e "Leirtson" são a mesma pessoa: vale a grafia da primeira entrada.
export async function reconhecer(nome) {
  await sql('insert into perfis (chave, nome) values ($1, $2) on conflict (chave) do nothing', [chave(nome), nome]);
  return (await sql('select nome from perfis where chave = $1', [chave(nome)]))[0].nome;
}

export const equipe = () => sql('select nome, cargo, cor, foto from perfis order by nome limit 100');

export async function salvarPerfil({ cargo, cor, foto }, quem) {
  exige(CORES.includes(cor), 'cor');
  exige(foto === '' || (typeof foto === 'string' && foto.length <= 60000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(foto)), 'foto');
  await sql(`insert into perfis (chave, nome, cargo, cor, foto) values ($1, $2, $3, $4, $5)
    on conflict (chave) do update set cargo = excluded.cargo, cor = excluded.cor, foto = excluded.foto`, [chave(quem), quem, txt(cargo, 40), cor, foto]);
  return { equipe: await equipe() };
}
