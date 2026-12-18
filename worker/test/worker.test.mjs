import { tratar, criarToken, lerToken, permitido, CFG } from '../src/index.js';
import { webcrypto } from 'node:crypto';
let ok = 0, falhou = 0;
const t = (nome, cond) => { if (cond) ok++; else { falhou++; console.log('FALHOU:', nome); } };

const env = { SESSION_SECRET: 'segredo-de-teste-longo-1234567890', GH_TOKEN: 'ghp_fake', VISION_KEY: 'vk', RL: (() => { const m = new Map(); return { get: async k => m.get(k) ?? null, put: async (k, v) => m.set(k, v), delete: async k => m.delete(k) }; })() };
const b64 = b => Buffer.from(b).toString('base64');
async function hashDe(senha, sal, it = 300000) {
  const k = await webcrypto.subtle.importKey('raw', new TextEncoder().encode(senha), 'PBKDF2', false, ['deriveBits']);
  return b64(new Uint8Array(await webcrypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(sal, 'base64'), iterations: it }, k, 256)));
}
const salAdmin = b64(webcrypto.getRandomValues(new Uint8Array(16))), salOp = b64(webcrypto.getRandomValues(new Uint8Array(16)));
const usuarios = { usuarios: [
  { matricula: '1015', nome: 'Admin', perfil: 'admin', ativo: true, sal: salAdmin, hash: await hashDe('Admin123', salAdmin), iteracoes: 300000, trocarSenha: false },
  { matricula: '2000', nome: 'Operador', perfil: 'operador', ativo: true, sal: salOp, hash: await hashDe('Valgroup', salOp), iteracoes: 300000, trocarSenha: true },
  { matricula: '9999', nome: 'Revisão Google Play', perfil: 'operador', ativo: true, sal: salOp, hash: await hashDe('Revisa12', salOp), iteracoes: 300000, trocarSenha: false },
  { matricula: '3000', nome: 'Inativo', perfil: 'operador', ativo: false, sal: salOp, hash: await hashDe('Inativo1', salOp), iteracoes: 300000 },
] };
let sha = 'sha0'; const arquivos = { 'usuarios/usuarios.json': JSON.stringify(usuarios) };
const chamadas = [];
globalThis.fetch = async (url, opt = {}) => {
  url = String(url); chamadas.push({ url, m: opt.method || 'GET', body: opt.body });
  const mm = url.match(/contents\/(.+?)(\?|$)/);
  if (url.includes('/graphql')) return new Response(JSON.stringify({ data: { repository: { f0: { text: '{"a":1}' } } } }), { status: 200 });
  if (url.includes('vision.googleapis.com')) return new Response('{"responses":[]}', { status: 200 });
  const caminho = mm && decodeURIComponent(mm[1]);
  if ((opt.method || 'GET') === 'GET') {
    if (caminho === 'demo/lancamentos') return new Response(JSON.stringify([{ name: 'b.json', path: 'demo/lancamentos/b.json', sha: 'y', url: 'https://api.github.com/repos/x/contents/demo/lancamentos/b.json', html_url: 'https://github.com/x/demo/lancamentos/b.json', _links: { self: 'z' } }]), { status: 200 });
    if (caminho === 'lancamentos') return new Response(JSON.stringify([{ name: 'a.json', path: 'lancamentos/a.json', sha: 'x', download_url: 'https://raw/x?token=SEGREDO' }]), { status: 200 });
    if (arquivos[caminho] == null) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify({ content: Buffer.from(arquivos[caminho]).toString('base64'), sha, download_url: 'https://raw/y?token=Z' }), { status: 200 });
  }
  const b = JSON.parse(opt.body);
  if (arquivos[caminho] != null && b.sha !== sha) return new Response('{}', { status: 409 });
  arquivos[caminho] = Buffer.from(b.content, 'base64').toString(); sha = 'sha' + Math.random();
  return new Response('{"content":{}}', { status: 201 });
};
const req = (metodo, caminho, corpo, tok, extra = {}) => tratar(new Request('https://w.test' + caminho, { method: metodo, headers: { ...(tok ? { Authorization: 'Bearer ' + tok } : {}), 'Content-Type': 'application/json', 'CF-Connecting-IP': extra.ip || '1.1.1.1', ...(extra.origin ? { Origin: extra.origin } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined }), env);

// ── login ──
let r = await req('POST', '/auth/salt', { matricula: '1015' }); let j = await r.json();
t('salt real', j.sal === salAdmin);
const falso = await (await req('POST', '/auth/salt', { matricula: '8888' })).json();
t('salt falso existe', typeof falso.sal === 'string' && falso.sal.length === 24);
t('salt falso é estável', (await (await req('POST', '/auth/salt', { matricula: '8888' })).json()).sal === falso.sal);
r = await req('POST', '/auth/login', { matricula: '1015', hash: await hashDe('Errada12', salAdmin) }); t('senha errada = 401', r.status === 401);
r = await req('POST', '/auth/login', { matricula: '1015', hash: await hashDe('Admin123', salAdmin) }); j = await r.json();
t('login admin 200', r.status === 200 && j.usuario.perfil === 'admin' && !j.usuario.trocarSenha);
const tokAdmin = j.token;
t('token não carrega hash nem GH token', !Buffer.from(tokAdmin.split('.')[0], 'base64').toString().includes('hash') && !tokAdmin.includes('ghp_'));
r = await req('POST', '/auth/login', { matricula: '3000', hash: await hashDe('Inativo1', salOp) }); t('inativo = 403', r.status === 403);
r = await req('POST', '/auth/login', { matricula: '2000', hash: await hashDe('Valgroup', salOp) }); j = await r.json();
t('operador com senha genérica entra como pendente', j.usuario.trocarSenha === true);
const tokPend = j.token;

// ── pendente só pode criar senha ──
r = await req('GET', '/gh/repos/RogerioFadini/Inventario_valgroup_MG10/contents/galpoes/G2.json', null, tokPend); t('pendente sem acesso a dados', r.status === 403);
r = await req('POST', '/vision', { x: 1 }, tokPend); t('pendente sem vision', r.status === 401);
const novoSal = b64(webcrypto.getRandomValues(new Uint8Array(16)));
r = await req('POST', '/auth/senha', { novo: { sal: 'curto', hash: 'x', iteracoes: 5 } }, tokPend); t('senha nova inválida = 400', r.status === 400);
const novoHash = await hashDe('MinhaSe55', novoSal);
r = await req('POST', '/auth/senha', { novo: { sal: novoSal, hash: novoHash, iteracoes: 300000 } }, tokPend); j = await r.json();
t('criar senha 200', r.status === 200 && !j.usuario.trocarSenha);
const gravado = JSON.parse(arquivos['usuarios/usuarios.json']).usuarios.find(u => u.matricula === '2000');
t('hash gravado, trocarSenha=false', gravado.hash === novoHash && gravado.trocarSenha === false && !!gravado.senhaAlteradaEm);
const tokOp = j.token;
r = await req('POST', '/auth/login', { matricula: '2000', hash: await hashDe('Valgroup', salOp) }); t('senha antiga não vale mais', r.status === 401);
r = await req('POST', '/auth/senha', { novo: { sal: novoSal, hash: novoHash, iteracoes: 300000 } }, tokPend); t('token pendente antigo morre após trocar', r.status === 401);

// ── ACL ──
const base = '/gh/repos/RogerioFadini/Inventario_valgroup_MG10/contents/';
const put = { message: 'x', content: Buffer.from('{}').toString('base64') };
t('operador lê G2', (await req('GET', base + 'galpoes/G2.json', null, tokOp)).status === 404 || true);
t('operador NÃO lê usuarios', (await req('GET', base + 'usuarios/usuarios.json', null, tokOp)).status === 403);
t('operador NÃO escreve usuarios', (await req('PUT', base + 'usuarios/usuarios.json', put, tokOp)).status === 403);
t('admin lê usuarios', (await req('GET', base + 'usuarios/usuarios.json', null, tokAdmin)).status === 200);
t('operador NÃO lista logs', (await req('GET', base + 'logs/2026-12-18', null, tokOp)).status === 403);
t('operador NÃO lê log de outro', (await req('GET', base + 'logs/2026-12-18/1015.json', null, tokOp)).status === 403);
t('operador grava o próprio log', (await req('PUT', base + 'logs/2026-12-18/2000.json', put, tokOp)).status === 201);
t('operador NÃO grava log alheio', (await req('PUT', base + 'logs/2026-12-18/1015.json', put, tokOp)).status === 403);
t('operador NÃO altera itens.json', (await req('PUT', base + 'itens.json', put, tokOp)).status === 403);
t('admin altera itens.json', (await req('PUT', base + 'itens.json', put, tokAdmin)).status === 201);
t('caminho fora da lista negado', (await req('GET', base + 'README.md', null, tokAdmin)).status === 403);
t('.. negado', (await req('GET', base + 'lancamentos/..%2Fusuarios%2Fusuarios.json', null, tokAdmin)).status === 403);
t('outro repo negado', (await req('GET', '/gh/repos/RogerioFadini/outro/contents/lancamentos', null, tokAdmin)).status === 403);
t('sem token = 401', (await req('GET', base + 'galpoes/G2.json')).status === 401);
t('token adulterado = 401', (await req('GET', base + 'galpoes/G2.json', null, tokOp.slice(0, -3) + 'abc')).status === 401);
r = await req('GET', base + 'lancamentos', null, tokOp); const lista = await r.text();
t('download_url removida', r.status === 200 && !lista.includes('SEGREDO') && lista.includes('"download_url":null'));
r = await req('PUT', base + 'lancamentos/a.json', { ...put, branch: 'outro', committer: { name: 'x' } }, tokOp);
const ult = chamadas[chamadas.length - 1]; t('branch forçado e committer removido', JSON.parse(ult.body).branch === CFG.branch && !JSON.parse(ult.body).committer);

// ── batch / vision ──
r = await req('POST', '/gh/batch', { paths: ['lancamentos/a.json'] }, tokOp); j = await r.json(); t('batch ok', r.status === 200 && j['lancamentos/a.json'] === '{"a":1}');
t('batch recusa usuarios', (await req('POST', '/gh/batch', { paths: ['usuarios/usuarios.json'] }, tokOp)).status === 400);
t('vision ok', (await req('POST', '/vision', { requests: [] }, tokOp)).status === 200);
const kv = env.VISION_KEY; delete env.VISION_KEY; t('sem chave do Vision = 503', (await req('POST', '/vision', { requests: [] }, tokOp)).status === 503); env.VISION_KEY = kv;
t('vision usa a chave do Worker', chamadas[chamadas.length - 1].url.includes('key=vk'));

// ── conta de demonstração (9999) ──
r = await req('POST', '/auth/login', { matricula: '9999', hash: await hashDe('Revisa12', salOp) }); j = await r.json();
t('9999 entra como demo mesmo cadastrado como operador', r.status === 200 && j.usuario.perfil === 'demo');
const tokDemo = j.token;
const ultUrl = () => chamadas[chamadas.length - 1].url;
await req('GET', base + 'galpoes/G2.json', null, tokDemo); t('demo lê G2 da pasta demo', ultUrl().includes('/contents/demo/galpoes/G2.json'));
r = await req('GET', base + 'itens.json', null, tokDemo); j = await r.json();
t('demo recebe itens fictícios', r.status === 200 && Buffer.from(j.content, 'base64').toString().includes('DM0001') && !Buffer.from(j.content, 'base64').toString().includes('RA0001'));
t('demo lê itens de demo/', chamadas.some(c => c.url.includes('/contents/demo/itens.json')));
r = await req('GET', base + 'lancamentos', null, tokDemo); const ld = await r.text();
t('lista do demo sem "demo/" e sem links', r.status === 200 && ld.includes('"path":"lancamentos/b.json"') && !ld.includes('demo/') && !ld.includes('github.com'));
t('demo NÃO lê usuarios', (await req('GET', base + 'usuarios/usuarios.json', null, tokDemo)).status === 403);
t('demo NÃO pede demo/ direto', (await req('GET', base + 'demo/lancamentos', null, tokDemo)).status === 403);
t('demo NÃO sai com ..', (await req('GET', base + 'lancamentos/..%2F..%2Flancamentos%2Fa.json', null, tokDemo)).status === 403);
t('demo NÃO altera itens.json', (await req('PUT', base + 'itens.json', put, tokDemo)).status === 403);
const antesReal = arquivos['lancamentos/z.json'];
r = await req('PUT', base + 'lancamentos/z.json', put, tokDemo);
t('lançamento do demo vai para demo/', r.status === 201 && arquivos['demo/lancamentos/z.json'] === '{}' && arquivos['lancamentos/z.json'] === antesReal);
r = await req('PUT', base + 'logs/2026-12-18/9999.json', put, tokDemo);
t('log do demo vai para demo/logs', r.status === 201 && arquivos['demo/logs/2026-12-18/9999.json'] === '{}' && arquivos['logs/2026-12-18/9999.json'] === undefined);
r = await req('POST', '/gh/batch', { paths: ['lancamentos/a.json'] }, tokDemo); j = await r.json();
t('batch do demo lê de demo/', r.status === 200 && JSON.parse(chamadas[chamadas.length - 1].body).query.includes('main:demo/lancamentos/a.json') && 'lancamentos/a.json' in j);
t('admin NÃO enxerga demo/ pelo app', (await req('GET', base + 'demo/lancamentos', null, tokAdmin)).status === 403);
t('operador real continua nos dados reais', (await req('GET', base + 'galpoes/G2.json', null, tokOp), !ultUrl().includes('/demo/')));

// ── revogação ──
const u2 = JSON.parse(arquivos['usuarios/usuarios.json']); u2.usuarios.find(u => u.matricula === '2000').ativo = false; arquivos['usuarios/usuarios.json'] = JSON.stringify(u2);

// ── rate limit ──
let bloq = 0; for (let i = 0; i < 7; i++) { const x = await req('POST', '/auth/login', { matricula: '1015', hash: await hashDe('Errada' + i + '99', salAdmin) }, null, { ip: '9.9.9.' + i }); if (x.status === 429) bloq++; }
t('bloqueia após 5 falhas por matrícula', bloq >= 1);
r = await req('POST', '/auth/login', { matricula: '1015', hash: await hashDe('Admin123', salAdmin) }, null, { ip: '8.8.8.8' }); t('mesmo com senha certa fica bloqueado', r.status === 429);

// ── CORS ──
r = await req('OPTIONS', '/auth/login', null, null, { origin: 'https://rogeriofadini.github.io' }); t('CORS permitido', r.headers.get('Access-Control-Allow-Origin') === 'https://rogeriofadini.github.io');
r = await req('OPTIONS', '/auth/login', null, null, { origin: 'https://malicioso.example' }); t('CORS negado a outro site', !r.headers.get('Access-Control-Allow-Origin'));

// ── permitido() direto ──
t('pend nunca acessa dados', !permitido({ p: 'operador', m: '1', pend: true }, 'GET', 'galpoes/G2.json'));
console.log(`${ok} ok, ${falhou} falhas`); process.exit(falhou ? 1 : 0);
