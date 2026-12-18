// Intermediário do app "Gestão de estoques MG10".
// O token do GitHub e a chave do Vision ficam SÓ aqui (secrets). O app manda
// matrícula + hash da senha; o Worker confere contra usuarios/usuarios.json e
// devolve uma sessão assinada. Todo acesso aos dados passa por aqui, com
// permissão por perfil e por pasta.

export const CFG = {
  owner: 'RogerioFadini',
  repo: 'Inventario_valgroup_MG10',
  branch: 'main',
  sessaoDias: 30,
  pendMin: 60,               // sessão de "criar minha senha"
  maxFalhasMat: 5,
  maxFalhasIp: 30,
  janelaFalhasSeg: 900,
  origens: ['https://rogeriofadini.github.io', 'https://localhost', 'capacitor://localhost', 'http://localhost'],
};

const enc = new TextEncoder();
const b64 = bytes => { let s = ''; bytes.forEach(b => s += String.fromCharCode(b)); return btoa(s); };
const b64url = bytes => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const utf8b64 = s => b64(enc.encode(s));
const b64utf8 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, '')), c => c.charCodeAt(0)));

export function iguais(a, b) {
  a = String(a); b = String(b);
  let d = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

async function hmac(env, texto) {
  const k = await crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(texto)));
}

// ── sessão assinada ───────────────────────────────────────────────────────────
export async function criarToken(env, u, { pend = false } = {}) {
  const exp = Math.floor(Date.now() / 1000) + (pend ? CFG.pendMin * 60 : CFG.sessaoDias * 86400);
  const p = { m: u.matricula, p: perfilDe(u), n: u.nome, sv: u.senhaAlteradaEm || '', pend, exp };
  const corpo = b64url(enc.encode(JSON.stringify(p)));
  return corpo + '.' + b64url(await hmac(env, corpo));
}
export async function lerToken(env, tok) {
  if (typeof tok !== 'string' || tok.length > 1000 || !tok.includes('.')) return null;
  const [corpo, sig] = tok.split('.');
  if (!iguais(b64url(await hmac(env, corpo)), sig)) return null;
  let p; try { p = JSON.parse(new TextDecoder().decode(deB64url(corpo))); } catch (e) { return null; }
  if (!p || p.exp < Date.now() / 1000) return null;
  return p;
}

// ── GitHub ────────────────────────────────────────────────────────────────────
async function gh(env, metodo, caminho, corpo) {
  const r = await fetch(`https://api.github.com${caminho}`, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'gestao-estoques-mg10-worker',
      ...(corpo ? { 'Content-Type': 'application/json' } : {}),
    },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  return r;
}
const urlConteudo = c => `/repos/${CFG.owner}/${CFG.repo}/contents/${c.split('/').map(encodeURIComponent).join('/')}`;

let _cacheUsers = null;     // { t, dados, sha } — vale 20 s dentro do mesmo isolate
export async function lerUsuarios(env, forcar = false) {
  if (!forcar && _cacheUsers && Date.now() - _cacheUsers.t < 20000) return _cacheUsers;
  const r = await gh(env, 'GET', `${urlConteudo('usuarios/usuarios.json')}?ref=${CFG.branch}`);
  if (r.status === 404) return (_cacheUsers = { t: Date.now(), dados: { usuarios: [] }, sha: null });
  if (!r.ok) throw new Error('GitHub ' + r.status);
  const j = await r.json();
  return (_cacheUsers = { t: Date.now(), dados: JSON.parse(b64utf8(j.content)), sha: j.sha });
}
export const achar = (dados, mat) => (dados.usuarios || []).find(u => u.matricula === mat);

// ── resposta ──────────────────────────────────────────────────────────────────
function cors(req) {
  const o = req.headers.get('Origin');
  const h = { 'Cache-Control': 'no-store', Vary: 'Origin' };
  if (o && CFG.origens.includes(o)) {
    h['Access-Control-Allow-Origin'] = o;
    h['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    h['Access-Control-Allow-Methods'] = 'GET, POST, PUT, DELETE, OPTIONS';
    h['Access-Control-Max-Age'] = '600';
  }
  return h;
}
const json = (req, obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });

// ── conta de demonstração (revisão da Play Store) ────────────────────────────
// Perfil "demo" (e a matrícula 9999, sempre) só enxerga a pasta demo/ do
// repositório de dados, com dados fictícios. O app pede os caminhos normais
// (lancamentos/…, galpoes/…, itens.json, logs/…) e o Worker troca por demo/…;
// nas respostas tira o "demo/" e os links do GitHub. Nada fora de demo/ é
// alcançável por essa sessão.
export const DEMO = { perfil: 'demo', matricula: '9999', pasta: 'demo/' };
export const perfilDe = u => u.matricula === DEMO.matricula ? DEMO.perfil : u.perfil;
export const ehDemo = sessao => sessao?.p === DEMO.perfil;
export const caminhoReal = (sessao, caminho) => ehDemo(sessao) ? DEMO.pasta + caminho : caminho;
export function limparDemo(obj) {
  if (Array.isArray(obj)) return obj.map(limparDemo);
  if (!obj || typeof obj !== 'object') return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (['url', 'html_url', 'git_url', 'download_url', '_links'].includes(k)) continue;
    out[k] = k === 'path' && typeof v === 'string' && v.startsWith(DEMO.pasta) ? v.slice(DEMO.pasta.length) : limparDemo(v);
  }
  return out;
}
// Lista de itens fictícia, usada enquanto demo/itens.json não existir.
export const ITENS_DEMO = {
  Resinas: {
    Acabado: ['DM0001 - RESINA DEMONSTRACAO VERDE', 'DM0002 - RESINA DEMONSTRACAO CRISTAL'],
    Semiacabado: ['DM0101 - AMORFO DEMONSTRACAO VERDE', 'DM0102 - AMORFO DEMONSTRACAO CRISTAL'],
    Subproduto: ['DM0201 - SUBPRODUTO DEMONSTRACAO A', 'DM0202 - SUBPRODUTO DEMONSTRACAO B'],
    'Matéria Prima': ['DM0301 - MATERIA PRIMA DEMONSTRACAO A', 'DM0302 - MATERIA PRIMA DEMONSTRACAO B'],
  },
  Recicladora: {
    Semiacabado: ['DM1001 - FLAKE DEMONSTRACAO VERDE', 'DM1002 - FLAKE DEMONSTRACAO CRISTAL'],
    Subproduto: ['DM1101 - SUBPRODUTO RECICLAGEM DEMONSTRACAO A', 'DM1102 - SUBPRODUTO RECICLAGEM DEMONSTRACAO B'],
    'Matéria Prima': ['DM1201 - SUCATA DEMONSTRACAO A', 'DM1202 - SUCATA DEMONSTRACAO B'],
  },
};

// ── permissões por pasta ──────────────────────────────────────────────────────
// Devolve true se `sessao` pode fazer `metodo` em `caminho` (relativo ao repo).
export function permitido(sessao, metodo, caminho) {
  if (!caminho || caminho.startsWith('/') || caminho.split('/').some(s => s === '..' || s === '.' || s === '')) return false;
  const admin = sessao.p === 'admin';
  const [pasta, ...resto] = caminho.split('/');
  if (!['GET', 'PUT', 'DELETE'].includes(metodo)) return false;
  if (sessao.pend) return false;
  if (pasta === 'usuarios') return admin;
  if (pasta === 'galpoes') return metodo !== 'DELETE';
  if (pasta === 'lancamentos') return true;
  if (caminho === 'itens.json') return metodo === 'GET' || (metodo === 'PUT' && admin);
  if (pasta === 'logs') {
    if (admin && metodo === 'GET') return true;
    // logs/AAAA-MM-DD/<minha matrícula>.json
    return resto.length === 2 && /^\d{4}-\d{2}-\d{2}$/.test(resto[0]) && resto[1] === `${sessao.m}.json` && metodo !== 'DELETE';
  }
  return false;
}

// Confere a sessão contra o estado atual do usuário (desativado / senha redefinida).
async function sessaoValida(env, req) {
  const auth = req.headers.get('Authorization') || '';
  const p = await lerToken(env, auth.replace(/^Bearer\s+/i, ''));
  if (!p) return { erro: 'sessao' };
  const { dados } = await lerUsuarios(env);
  const u = achar(dados, p.m);
  if (!u || u.ativo === false) return { erro: 'desativado' };
  if ((u.senhaAlteradaEm || '') !== (p.sv || '')) return { erro: 'sessao' };
  if (!p.pend && u.trocarSenha) return { erro: 'sessao' };
  return { sessao: { ...p, p: perfilDe(u), n: u.nome }, usuario: u };
}

// ── limite de tentativas ──────────────────────────────────────────────────────
async function falhas(env, chave) { return Number(await env.RL.get(chave)) || 0; }
async function contarFalha(env, chave) {
  await env.RL.put(chave, String((await falhas(env, chave)) + 1), { expirationTtl: CFG.janelaFalhasSeg });
}

const SAL = /^[A-Za-z0-9+/]{22}==$/, HASH = /^[A-Za-z0-9+/]{43}=$/;
const novoValido = n => n && SAL.test(n.sal || '') && HASH.test(n.hash || '') && Number.isInteger(n.iteracoes) && n.iteracoes >= 100000 && n.iteracoes <= 1000000;

async function corpoJson(req, max = 8192) {
  const t = await req.text();
  if (t.length > max) throw new Error('grande');
  return t ? JSON.parse(t) : {};
}

// ── rotas ─────────────────────────────────────────────────────────────────────
export async function tratar(req, env) {
  const url = new URL(req.url);
  const rota = url.pathname;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });

  try {
    // 1) sal do usuário (real ou falso, para não revelar quem existe)
    if (rota === '/auth/salt' && req.method === 'POST') {
      const { matricula } = await corpoJson(req);
      if (!/^\d{4}$/.test(matricula || '')) return json(req, { erro: 'dados' }, 400);
      const { dados } = await lerUsuarios(env);
      const u = achar(dados, matricula);
      if (u && u.sal) return json(req, { sal: u.sal, iteracoes: u.iteracoes || 300000 });
      return json(req, { sal: b64((await hmac(env, 'sal:' + matricula)).slice(0, 16)), iteracoes: 300000 });
    }

    // 2) login
    if (rota === '/auth/login' && req.method === 'POST') {
      const { matricula, hash } = await corpoJson(req);
      if (!/^\d{4}$/.test(matricula || '') || !HASH.test(hash || '')) return json(req, { erro: 'dados' }, 400);
      const ip = req.headers.get('CF-Connecting-IP') || 'x';
      const kM = `m:${matricula}`, kI = `i:${ip}`;
      if ((await falhas(env, kM)) >= CFG.maxFalhasMat || (await falhas(env, kI)) >= CFG.maxFalhasIp)
        return json(req, { erro: 'bloqueado', minutos: Math.ceil(CFG.janelaFalhasSeg / 60) }, 429);
      const { dados } = await lerUsuarios(env, true);
      const u = achar(dados, matricula);
      const ok = !!u && !!u.hash && iguais(u.hash, hash);
      if (!ok) { await contarFalha(env, kM); await contarFalha(env, kI); return json(req, { erro: 'credenciais' }, 401); }
      if (u.ativo === false) return json(req, { erro: 'desativado' }, 403);
      await env.RL.delete(kM);
      const pend = !!u.trocarSenha;
      return json(req, { token: await criarToken(env, u, { pend }), usuario: { matricula: u.matricula, nome: u.nome, perfil: perfilDe(u), trocarSenha: pend } });
    }

    // 3) quem sou eu (renova a sessão)
    if (rota === '/auth/me' && req.method === 'GET') {
      const v = await sessaoValida(env, req);
      if (v.erro) return json(req, { erro: v.erro }, v.erro === 'desativado' ? 403 : 401);
      const u = v.usuario;
      return json(req, { token: await criarToken(env, u, { pend: !!v.sessao.pend }), usuario: { matricula: u.matricula, nome: u.nome, perfil: perfilDe(u), trocarSenha: !!u.trocarSenha } });
    }

    // 4) criar / trocar a própria senha
    if (rota === '/auth/senha' && req.method === 'POST') {
      const v = await sessaoValida(env, req);
      if (v.erro) return json(req, { erro: v.erro }, 401);
      const { hashAtual, novo } = await corpoJson(req);
      if (!novoValido(novo)) return json(req, { erro: 'dados' }, 400);
      if (!v.sessao.pend) {
        const kM = `m:${v.sessao.m}`;
        if ((await falhas(env, kM)) >= CFG.maxFalhasMat) return json(req, { erro: 'bloqueado' }, 429);
        if (!HASH.test(hashAtual || '') || !iguais(v.usuario.hash, hashAtual)) { await contarFalha(env, kM); return json(req, { erro: 'credenciais' }, 401); }
      }
      let gravado = null;
      for (let t = 1; t <= 5 && !gravado; t++) {
        const atual = await lerUsuarios(env, true);
        const dados = JSON.parse(JSON.stringify(atual.dados));
        const x = achar(dados, v.sessao.m);
        if (!x || x.ativo === false) return json(req, { erro: 'desativado' }, 403);
        Object.assign(x, { sal: novo.sal, hash: novo.hash, iteracoes: novo.iteracoes, trocarSenha: false, senhaAlteradaEm: new Date().toISOString() });
        dados.atualizadoEm = new Date().toISOString(); dados.atualizadoPor = `${x.nome} (${x.matricula})`;
        const r = await gh(env, 'PUT', urlConteudo('usuarios/usuarios.json'), {
          message: `Usuários: ${x.matricula} ${v.sessao.pend ? 'criou a própria senha' : 'trocou a senha'}`,
          content: utf8b64(JSON.stringify(dados, null, 1)), branch: CFG.branch, ...(atual.sha ? { sha: atual.sha } : {}),
        });
        if (r.ok) { gravado = x; _cacheUsers = null; }
        else if ((r.status === 409 || r.status === 422) && t < 5) await new Promise(o => setTimeout(o, 250 * t));
        else return json(req, { erro: 'github', status: r.status }, 502);
      }
      return json(req, { token: await criarToken(env, gravado), usuario: { matricula: gravado.matricula, nome: gravado.nome, perfil: perfilDe(gravado), trocarSenha: false } });
    }

    // 5) OCR (Google Vision) — a chave nunca sai daqui
    if (rota === '/vision' && req.method === 'POST') {
      const v = await sessaoValida(env, req);
      if (v.erro || v.sessao.pend) return json(req, { erro: 'sessao' }, 401);
      if (!env.VISION_KEY) return json(req, { erro: 'vision-indisponivel' }, 503);
      const corpo = await req.text();
      if (corpo.length > 8_000_000) return json(req, { erro: 'grande' }, 413);
      const r = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${env.VISION_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: corpo });
      return new Response(r.body, { status: r.status, headers: { ...cors(req), 'Content-Type': 'application/json' } });
    }

    // 6) vários lançamentos de uma vez (substitui o GraphQL aberto do app)
    if (rota === '/gh/batch' && req.method === 'POST') {
      const v = await sessaoValida(env, req);
      if (v.erro || v.sessao.pend) return json(req, { erro: 'sessao' }, 401);
      const { paths } = await corpoJson(req, 200000);
      if (!Array.isArray(paths) || paths.length > 100 || !paths.every(p => typeof p === 'string' && /^lancamentos\/[\w.\-]+\.json$/.test(p)))
        return json(req, { erro: 'dados' }, 400);
      const campos = paths.map((p, i) => `f${i}: object(expression: ${JSON.stringify(`${CFG.branch}:${caminhoReal(v.sessao, p)}`)}) { ... on Blob { text } }`).join('\n');
      const query = `query { repository(owner: ${JSON.stringify(CFG.owner)}, name: ${JSON.stringify(CFG.repo)}) { ${campos} } }`;
      const r = await gh(env, 'POST', '/graphql', { query });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.data) return json(req, { erro: 'github', status: r.status }, 502);
      const out = {}; paths.forEach((p, i) => out[p] = j.data.repository?.[`f${i}`]?.text ?? null);
      return json(req, out);
    }

    // 7) API de arquivos do repositório de dados
    const m = rota.match(/^\/gh\/repos\/([^/]+)\/([^/]+)\/contents\/(.+)$/);
    if (m) {
      const v = await sessaoValida(env, req);
      if (v.erro) return json(req, { erro: v.erro }, v.erro === 'desativado' ? 403 : 401);
      const caminho = decodeURIComponent(m[3]).replace(/\/+$/, '');
      if (m[1] !== CFG.owner || m[2] !== CFG.repo || !permitido(v.sessao, req.method, caminho)) return json(req, { erro: 'proibido' }, 403);
      let corpo;
      if (req.method !== 'GET') {
        corpo = await corpoJson(req, 1_500_000);
        corpo = { ...corpo, branch: CFG.branch };
        delete corpo.committer; delete corpo.author;
      }
      const demo = ehDemo(v.sessao);
      const real = caminhoReal(v.sessao, caminho);
      const r = await gh(env, req.method, `${urlConteudo(real)}${req.method === 'GET' ? `?ref=${CFG.branch}` : ''}`, corpo);
      if (demo && r.status === 404 && req.method === 'GET' && caminho === 'itens.json')
        return json(req, { name: 'itens.json', path: 'itens.json', sha: null, encoding: 'base64', content: utf8b64(JSON.stringify(ITENS_DEMO)) });
      let texto = await r.text();
      if (r.ok && req.method === 'GET') {          // remove links temporários de download
        try { const j = JSON.parse(texto); (Array.isArray(j) ? j : [j]).forEach(a => { a.download_url = null; }); texto = JSON.stringify(j); } catch (e) { /* segue */ }
      }
      if (demo) { try { texto = JSON.stringify(limparDemo(JSON.parse(texto))); } catch (e) { /* segue */ } }
      if (caminho.startsWith('usuarios/')) _cacheUsers = null;
      return new Response(texto, { status: r.status, headers: { ...cors(req), 'Content-Type': 'application/json' } });
    }

    return json(req, { erro: 'nao-encontrado' }, 404);
  } catch (e) {
    return json(req, { erro: 'interno' }, 500);
  }
}

export default { fetch: (req, env) => tratar(req, env) };
