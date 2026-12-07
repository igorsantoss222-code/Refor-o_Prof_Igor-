'use strict';
/**
 * Reforço Prof. Igor — servidor próprio (Node puro, sem Express).
 * node:http + node:sqlite (DatabaseSync) + node:crypto (scrypt).
 * Sem dependências npm externas.
 *
 * Uso:
 *   cp .env.example .env   # defina TEACHER_SETUP_CODE
 *   npm install            # sem dependências; apenas valida o projeto
 *   npm run dev            # http://localhost:5173
 *
 * Variáveis: PORT (padrão 5173), DB_PATH (padrão ./data/reforco.db),
 * TEACHER_SETUP_CODE (obrigatória para criar o primeiro professor).
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const D = require('../js/domain.js');

const ROOT = path.join(__dirname, '..');

// ---- Carrega .env (sem dependência externa) ----
(function loadEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const key = t.slice(0, eq).trim();
    const val = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (process.env[key] === undefined) process.env[key] = val;
  }
})();

const PORT = Number(process.env.PORT || 5173);
const DB_PATH = path.resolve(ROOT, process.env.DB_PATH || './data/reforco.db');
const TEACHER_SETUP_CODE = process.env.TEACHER_SETUP_CODE || '';

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('teacher','guardian')),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  persistent INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  student_name TEXT NOT NULL,
  guardian_name TEXT NOT NULL,
  email TEXT NOT NULL,
  whatsapp TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  date TEXT NOT NULL,
  start_minutes INTEGER NOT NULL,
  duration_minutes INTEGER NOT NULL,
  price_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','cancelled')),
  user_id TEXT REFERENCES users(id),
  linked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notices (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES requests(id),
  author_role TEXT NOT NULL,
  author_name TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS materials (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  text TEXT NOT NULL,
  link TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE REFERENCES requests(id),
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS password_resets (
  code TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);
`);

// ---- Utilidades ----
function nowISO() { return new Date().toISOString(); }
function uid() { return 'id-' + Date.now().toString(36) + '-' + crypto.randomBytes(6).toString('hex'); }
function publicUser(u) { return { id: u.id, name: u.name, email: u.email, role: u.role }; }

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}
function makeToken() {
  const token = crypto.randomBytes(32).toString('hex');
  return { token, hash: crypto.createHash('sha256').update(token).digest('hex') };
}
function validEmail(e) { return typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim()); }

function sendJSON(res, status, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, extraHeaders || {}));
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1024 * 1024) req.destroy(); });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { reject(new Error('JSON inválido.')); }
    });
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > -1) out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim());
  }
  return out;
}

function getToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return parseCookies(req).reforco_session || null;
}

function authUser(req) {
  const token = getToken(req);
  if (!token) return null;
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const sess = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(hash);
  if (!sess) return null;
  if (new Date(sess.expires_at) <= new Date()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
    return null;
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(sess.user_id);
  return user || null;
}

function setSessionCookie(res, token, persistent) {
  const maxAge = persistent ? 90 * 24 * 3600 : 24 * 3600;
  res.setHeader('Set-Cookie', 'reforco_session=' + token + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + maxAge);
}
function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', 'reforco_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
}

function createSession(user, persistent) {
  const { token, hash } = makeToken();
  const days = persistent ? 90 : 1;
  const expires = new Date(Date.now() + days * 24 * 3600 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, persistent) VALUES (?, ?, ?, ?)')
    .run(hash, user.id, expires, persistent ? 1 : 0);
  return { token, expires };
}

function confirmedBookingsFor(date) {
  return db.prepare("SELECT start_minutes AS startMinutes, duration_minutes AS durationMinutes FROM requests WHERE date = ? AND status = 'confirmed'")
    .all(date);
}

function requestRow(r) {
  return {
    id: r.id, code: r.code, student: r.student_name, student_name: r.student_name,
    guardian: r.guardian_name, guardian_name: r.guardian_name, email: r.email,
    whatsapp: r.whatsapp, subject: r.subject, date: r.date,
    startMinutes: r.start_minutes, start_minutes: r.start_minutes,
    duration: r.duration_minutes, duration_minutes: r.duration_minutes,
    price: r.price_cents / 100, price_cents: r.price_cents,
    status: r.status, userId: r.user_id, linked: !!r.linked, createdAt: r.created_at
  };
}

function endOfClass(r) {
  // Fim da aula em milissegundos (data local, sem fuso complicado: usa meio-dia UTC).
  const d = D.parseDateKey(r.date);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0).getTime()
    + (r.start_minutes + r.duration_minutes) * 60000;
}

// ---- Rotas da API ----
async function handleApi(req, res, url) {
  const method = req.method;
  const pathname = url.pathname;

  // GET /api/health
  if (method === 'GET' && pathname === '/api/health') {
    return sendJSON(res, 200, { ok: true, mode: 'server', year: 2027 });
  }

  // POST /api/auth/register
  if (method === 'POST' && pathname === '/api/auth/register') {
    const body = await readBody(req);
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const remember = !!body.remember;
    const teacherCode = body.teacherCode ? String(body.teacherCode) : '';
    if (name.length < 2) return sendJSON(res, 400, { error: 'Informe o nome completo.' });
    if (!validEmail(email)) return sendJSON(res, 400, { error: 'E-mail inválido.' });
    if (password.length < 6) return sendJSON(res, 400, { error: 'A senha deve ter ao menos 6 caracteres.' });
    const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (exists) return sendJSON(res, 400, { error: 'Já existe uma conta com este e-mail. Faça login.' });

    let role = 'guardian';
    if (teacherCode) {
      if (!TEACHER_SETUP_CODE) {
        return sendJSON(res, 400, { error: 'O código de professor ainda não foi configurado no servidor. Configure TEACHER_SETUP_CODE no .env e reinicie o servidor.' });
      }
      if (teacherCode !== TEACHER_SETUP_CODE) {
        return sendJSON(res, 403, { error: 'Código de professor inválido.' });
      }
      const teacher = db.prepare("SELECT id FROM users WHERE role = 'teacher' LIMIT 1").get();
      if (teacher) return sendJSON(res, 403, { error: 'Já existe um professor cadastrado. Apenas o primeiro administrador é aceito.' });
      role = 'teacher';
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const user = { id: uid(), name, email, password_hash: hashPassword(password, salt), salt, role, created_at: nowISO() };
    db.prepare('INSERT INTO users (id, name, email, password_hash, salt, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(user.id, user.name, user.email, user.password_hash, user.salt, user.role, user.created_at);
    const sess = createSession(user, remember);
    setSessionCookie(res, sess.token, remember);
    return sendJSON(res, 201, { user: publicUser(user), token: sess.token });
  }

  // POST /api/auth/login
  if (method === 'POST' && pathname === '/api/auth/login') {
    const body = await readBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || hashPassword(password, user.salt) !== user.password_hash) {
      return sendJSON(res, 401, { error: 'E-mail ou senha incorretos.' });
    }
    const remember = !!body.remember;
    const sess = createSession(user, remember);
    setSessionCookie(res, sess.token, remember);
    return sendJSON(res, 200, { user: publicUser(user), token: sess.token });
  }

  // POST /api/auth/logout
  if (method === 'POST' && pathname === '/api/auth/logout') {
    const token = getToken(req);
    if (token) {
      const hash = crypto.createHash('sha256').update(token).digest('hex');
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
    }
    clearSessionCookie(res);
    return sendJSON(res, 200, { ok: true });
  }

  // POST /api/auth/forgot — gera código de recuperação de uso único (48h).
  // Não há envio de e-mail: o código aparece na tela para o próprio usuário.
  if (method === 'POST' && pathname === '/api/auth/forgot') {
    const body = await readBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    if (!validEmail(email)) return sendJSON(res, 400, { error: 'E-mail inválido.' });
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (!user) return sendJSON(res, 200, { ok: true, note: 'Se existir uma conta com este e-mail, um código de recuperação foi gerado.' });
    const code = 'REC-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const expires = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
    db.prepare('INSERT INTO password_resets (code, email, expires_at, used) VALUES (?, ?, ?, 0)').run(code, email, expires);
    return sendJSON(res, 200, { ok: true, code, expiresAt: expires, note: 'Sem envio de e-mail: anote este código. Ele é válido por 48 horas e só pode ser usado uma vez.' });
  }

  // POST /api/auth/reset
  if (method === 'POST' && pathname === '/api/auth/reset') {
    const body = await readBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim().toUpperCase();
    const newPassword = String(body.newPassword || '');
    if (newPassword.length < 6) return sendJSON(res, 400, { error: 'A nova senha deve ter ao menos 6 caracteres.' });
    const row = db.prepare('SELECT * FROM password_resets WHERE code = ? AND email = ? AND used = 0').get(code, email);
    if (!row || new Date(row.expires_at) <= new Date()) {
      return sendJSON(res, 400, { error: 'Código de recuperação inválido ou expirado.' });
    }
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) return sendJSON(res, 400, { error: 'Conta não encontrada.' });
    const salt = crypto.randomBytes(16).toString('hex');
    db.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').run(hashPassword(newPassword, salt), salt, user.id);
    db.prepare('UPDATE password_resets SET used = 1 WHERE code = ?').run(code);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    return sendJSON(res, 200, { ok: true, message: 'Senha redefinida. Faça login com a nova senha.' });
  }

  // GET /api/me
  if (method === 'GET' && pathname === '/api/me') {
    const user = authUser(req);
    if (!user) return sendJSON(res, 401, { error: 'Sessão expirada. Faça login novamente.' });
    return sendJSON(res, 200, { user: publicUser(user) });
  }

  // GET /api/availability
  if (method === 'GET' && pathname === '/api/availability') {
    const date = url.searchParams.get('date') || '';
    const duration = Number(url.searchParams.get('duration') || 60);
    const validation = D.validateSlot({ date, startMinutes: 480, duration, confirmedBookings: [] });
    // validateSlot com 08:00 checa data/duração; horários livres vêm de availableStarts.
    const dateErrors = validation.errors.filter((e) => !/Horário indisponível/.test(e) && !/começam a partir/.test(e) && !/terminar até/.test(e));
    if (dateErrors.length) return sendJSON(res, 400, { error: dateErrors.join(' ') });
    const starts = D.availableStarts(date, duration, confirmedBookingsFor(date));
    return sendJSON(res, 200, { date, duration, starts, startsFormatted: starts.map(D.formatMinutes) });
  }

  // POST /api/requests — pedido direto (logado) ou público (sem auth, com os campos).
  if (method === 'POST' && pathname === '/api/requests') {
    const body = await readBody(req);
    const user = authUser(req);
    const student = String(body.student || body.student_name || '').trim();
    const guardian = String(body.guardian || body.guardian_name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const whatsapp = String(body.whatsapp || '').replace(/\D/g, '');
    const subject = body.subject;
    const date = body.date;
    const startMinutes = Number(body.startMinutes != null ? body.startMinutes : body.start_minutes);
    const duration = Number(body.duration != null ? body.duration : body.duration_minutes);
    if (!student) return sendJSON(res, 400, { error: 'Informe o nome do aluno.' });
    if (!guardian) return sendJSON(res, 400, { error: 'Informe o nome do responsável.' });
    if (!validEmail(email)) return sendJSON(res, 400, { error: 'E-mail inválido.' });
    if (D.SUBJECTS.indexOf(subject) === -1) return sendJSON(res, 400, { error: 'Matéria inválida.' });
    const v = D.validateSlot({ date, startMinutes, duration, confirmedBookings: confirmedBookingsFor(date), now: new Date() });
    if (!v.ok) return sendJSON(res, 400, { error: v.errors.join(' ') });
    const code = D.makeCode();
    const row = {
      id: uid(), code, student_name: student, guardian_name: guardian, email, whatsapp,
      subject, date, start_minutes: startMinutes, duration_minutes: duration,
      price_cents: D.priceCentsFor(duration), status: 'pending',
      user_id: user ? user.id : null, linked: user ? 1 : 0, created_at: nowISO()
    };
    db.prepare(`INSERT INTO requests (id, code, student_name, guardian_name, email, whatsapp, subject, date,
      start_minutes, duration_minutes, price_cents, status, user_id, linked, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(row.id, row.code, row.student_name, row.guardian_name, row.email, row.whatsapp, row.subject,
        row.date, row.start_minutes, row.duration_minutes, row.price_cents, row.status, row.user_id, row.linked, row.created_at);
    return sendJSON(res, 201, { request: requestRow(row), message: 'Pedido criado. Ele ainda NÃO é uma reserva: aguarde a confirmação do professor.' });
  }

  // POST /api/requests/import — só professor.
  if (method === 'POST' && pathname === '/api/requests/import') {
    const user = authUser(req);
    if (!user) return sendJSON(res, 401, { error: 'Faça login para importar pedidos.' });
    if (user.role !== 'teacher') return sendJSON(res, 403, { error: 'Somente o professor pode importar pedidos.' });
    const body = await readBody(req);
    const parsed = D.parsePedidoBlock(String(body.text || ''));
    if (!parsed.ok) return sendJSON(res, 400, { error: parsed.error });
    const p = parsed.pedido;
    const v = D.validateSlot({ date: p.date, startMinutes: p.startMinutes, duration: p.duration, confirmedBookings: confirmedBookingsFor(p.date), now: new Date() });
    if (!v.ok) return sendJSON(res, 400, { error: 'Pedido inválido: ' + v.errors.join(' ') });
    const dup = db.prepare('SELECT id FROM requests WHERE code = ?').get(p.code);
    if (dup) return sendJSON(res, 400, { error: 'Este pedido já foi importado (código ' + p.code + ').' });
    const row = {
      id: uid(), code: p.code, student_name: p.student, guardian_name: p.guardian, email: p.email,
      whatsapp: p.whatsapp || '', subject: p.subject, date: p.date, start_minutes: p.startMinutes,
      duration_minutes: p.duration, price_cents: D.priceCentsFor(p.duration), status: 'pending',
      user_id: null, linked: 0, created_at: nowISO()
    };
    db.prepare(`INSERT INTO requests (id, code, student_name, guardian_name, email, whatsapp, subject, date,
      start_minutes, duration_minutes, price_cents, status, user_id, linked, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(row.id, row.code, row.student_name, row.guardian_name, row.email, row.whatsapp, row.subject,
        row.date, row.start_minutes, row.duration_minutes, row.price_cents, row.status, row.user_id, row.linked, row.created_at);
    return sendJSON(res, 201, { request: requestRow(row) });
  }

  // GET /api/requests
  if (method === 'GET' && pathname === '/api/requests') {
    const user = authUser(req);
    if (!user) return sendJSON(res, 401, { error: 'Faça login para ver as aulas.' });
    let rows;
    if (user.role === 'teacher') {
      rows = db.prepare('SELECT * FROM requests ORDER BY date, start_minutes').all();
    } else {
      rows = db.prepare('SELECT * FROM requests WHERE user_id = ? OR email = ? ORDER BY date, start_minutes').all(user.id, user.email);
    }
    return sendJSON(res, 200, { requests: rows.map(requestRow) });
  }

  // POST /api/requests/link — responsável vincula pedido pelo código (uso único).
  if (method === 'POST' && pathname === '/api/requests/link') {
    const user = authUser(req);
    if (!user) return sendJSON(res, 401, { error: 'Faça login para vincular um pedido.' });
    if (user.role !== 'guardian') return sendJSON(res, 403, { error: 'Somente responsáveis vinculam pedidos.' });
    const body = await readBody(req);
    const code = String(body.code || '').trim().toUpperCase();
    if (!D.isValidCode(code)) return sendJSON(res, 400, { error: 'Código inválido. Use o formato IGOR-2027-XXXXXX.' });
    const row = db.prepare('SELECT * FROM requests WHERE code = ?').get(code);
    if (!row) return sendJSON(res, 404, { error: 'Pedido não encontrado para este código.' });
    if (row.linked) return sendJSON(res, 400, { error: 'Este código já foi usado para vincular o pedido.' });
    if (row.email !== user.email) {
      return sendJSON(res, 403, { error: 'O e-mail da sua conta é diferente do e-mail do pedido. Use a conta criada com o e-mail do pedido.' });
    }
    db.prepare('UPDATE requests SET user_id = ?, linked = 1 WHERE id = ?').run(user.id, row.id);
    const updated = db.prepare('SELECT * FROM requests WHERE id = ?').get(row.id);
    return sendJSON(res, 200, { request: requestRow(updated) });
  }

  // POST /api/requests/:id/confirm|cancel|reactivate|delete — só professor.
  const actionMatch = pathname.match(/^\/api\/requests\/([^/]+)\/(confirm|cancel|reactivate|delete)$/);
  if (method === 'POST' && actionMatch) {
    const user = authUser(req);
    if (!user) return sendJSON(res, 401, { error: 'Faça login.' });
    if (user.role !== 'teacher') return sendJSON(res, 403, { error: 'Somente o professor pode alterar reservas.' });
    const id = decodeURIComponent(actionMatch[1]);
    const action = actionMatch[2];
    const row = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
    if (!row) return sendJSON(res, 404, { error: 'Pedido não encontrado.' });

    if (action === 'delete') {
      db.prepare('DELETE FROM messages WHERE request_id = ?').run(id);
      db.prepare('DELETE FROM reviews WHERE request_id = ?').run(id);
      db.prepare('DELETE FROM requests WHERE id = ?').run(id);
      return sendJSON(res, 200, { ok: true });
    }
    if (action === 'cancel') {
      db.prepare("UPDATE requests SET status = 'cancelled' WHERE id = ?").run(id);
      return sendJSON(res, 200, { request: requestRow(Object.assign({}, row, { status: 'cancelled' })) });
    }
    // confirm e reactivate: transação BEGIN IMMEDIATE revalidando conflito e 15 min.
    try {
      db.exec('BEGIN IMMEDIATE');
      const fresh = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
      const others = db.prepare("SELECT start_minutes AS startMinutes, duration_minutes AS durationMinutes FROM requests WHERE date = ? AND status = 'confirmed' AND id != ?")
        .all(fresh.date, id);
      const v = D.validateSlot({ date: fresh.date, startMinutes: fresh.start_minutes, duration: fresh.duration_minutes, confirmedBookings: others, now: new Date() });
      if (!v.ok) { db.exec('ROLLBACK'); return sendJSON(res, 400, { error: 'Não foi possível confirmar: ' + v.errors.join(' ') }); }
      db.prepare("UPDATE requests SET status = 'confirmed' WHERE id = ?").run(id);
      db.exec('COMMIT');
      const updated = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
      return sendJSON(res, 200, { request: requestRow(updated) });
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      return sendJSON(res, 500, { error: 'Erro ao salvar a confirmação. Tente novamente.' });
    }
  }

  // GET/POST /api/notices
  if (pathname === '/api/notices') {
    const user = authUser(req);
    if (!user) return sendJSON(res, 401, { error: 'Faça login.' });
    if (method === 'GET') {
      const rows = db.prepare('SELECT * FROM notices ORDER BY created_at DESC').all();
      return sendJSON(res, 200, { notices: rows });
    }
    if (method === 'POST') {
      if (user.role !== 'teacher') return sendJSON(res, 403, { error: 'Somente o professor pode criar avisos.' });
      const body = await readBody(req);
      const title = String(body.title || '').trim();
      const text = String(body.text || '').trim();
      if (!title || !text) return sendJSON(res, 400, { error: 'Informe título e texto do aviso.' });
      const row = { id: uid(), title, text, created_at: nowISO() };
      db.prepare('INSERT INTO notices (id, title, text, created_at) VALUES (?, ?, ?, ?)').run(row.id, row.title, row.text, row.created_at);
      return sendJSON(res, 201, { notice: row });
    }
  }

  // GET/POST /api/materials
  if (pathname === '/api/materials') {
    const user = authUser(req);
    if (!user) return sendJSON(res, 401, { error: 'Faça login.' });
    if (method === 'GET') {
      const rows = db.prepare('SELECT * FROM materials ORDER BY created_at DESC').all();
      return sendJSON(res, 200, { materials: rows });
    }
    if (method === 'POST') {
      if (user.role !== 'teacher') return sendJSON(res, 403, { error: 'Somente o professor pode criar materiais.' });
      const body = await readBody(req);
      const title = String(body.title || '').trim();
      const text = String(body.text || '').trim();
      const link = String(body.link || '').trim();
      if (!title || !text) return sendJSON(res, 400, { error: 'Informe título e texto do material.' });
      if (link && !/^https?:\/\//i.test(link)) return sendJSON(res, 400, { error: 'O link complementar deve começar com http:// ou https://.' });
      const row = { id: uid(), title, text, link, created_at: nowISO() };
      db.prepare('INSERT INTO materials (id, title, text, link, created_at) VALUES (?, ?, ?, ?, ?)').run(row.id, row.title, row.text, row.link, row.created_at);
      return sendJSON(res, 201, { material: row });
    }
  }

  // GET/POST /api/messages
  if (pathname === '/api/messages') {
    const user = authUser(req);
    if (!user) return sendJSON(res, 401, { error: 'Faça login.' });
    const requestId = url.searchParams.get('requestId') || '';
    const row = db.prepare('SELECT * FROM requests WHERE id = ?').get(requestId);
    if (!row) return sendJSON(res, 404, { error: 'Aula não encontrada.' });
    const allowed = user.role === 'teacher' || row.user_id === user.id;
    if (!allowed) return sendJSON(res, 403, { error: 'Você não participa desta aula.' });
    if (method === 'GET') {
      const rows = db.prepare('SELECT * FROM messages WHERE request_id = ? ORDER BY created_at').all(requestId);
      return sendJSON(res, 200, { messages: rows });
    }
    if (method === 'POST') {
      const body = await readBody(req);
      const text = String(body.text || '').trim();
      if (!text) return sendJSON(res, 400, { error: 'Escreva a mensagem.' });
      const msg = { id: uid(), request_id: requestId, author_role: user.role, author_name: user.name, text, created_at: nowISO() };
      db.prepare('INSERT INTO messages (id, request_id, author_role, author_name, text, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(msg.id, msg.request_id, msg.author_role, msg.author_name, msg.text, msg.created_at);
      return sendJSON(res, 201, { message: msg });
    }
  }

  // GET /api/reviews  |  POST /api/reviews
  if (pathname === '/api/reviews') {
    const user = authUser(req);
    if (!user) return sendJSON(res, 401, { error: 'Faça login.' });
    if (method === 'GET') {
      if (user.role !== 'teacher') return sendJSON(res, 403, { error: 'Somente o professor vê as avaliações.' });
      const rows = db.prepare(`SELECT reviews.*, requests.student_name, requests.subject, requests.date
        FROM reviews JOIN requests ON requests.id = reviews.request_id ORDER BY reviews.created_at DESC`).all();
      return sendJSON(res, 200, { reviews: rows });
    }
    if (method === 'POST') {
      if (user.role !== 'guardian') return sendJSON(res, 403, { error: 'Somente responsáveis avaliam aulas.' });
      const body = await readBody(req);
      const requestId = body.requestId || body.request_id;
      const stars = Number(body.stars);
      const comment = String(body.comment || '').trim();
      if (!Number.isInteger(stars) || stars < 1 || stars > 5) return sendJSON(res, 400, { error: 'Avalie de 1 a 5 estrelas.' });
      const row = db.prepare('SELECT * FROM requests WHERE id = ?').get(requestId);
      if (!row) return sendJSON(res, 404, { error: 'Aula não encontrada.' });
      if (row.user_id !== user.id) return sendJSON(res, 403, { error: 'Somente o responsável vinculado pode avaliar esta aula.' });
      if (row.status !== 'confirmed') return sendJSON(res, 400, { error: 'Só é possível avaliar aulas confirmadas.' });
      if (Date.now() < endOfClass(row)) return sendJSON(res, 400, { error: 'A avaliação só fica disponível após o término da aula.' });
      const existing = db.prepare('SELECT id FROM reviews WHERE request_id = ?').get(requestId);
      if (existing) return sendJSON(res, 400, { error: 'Esta aula já foi avaliada.' });
      const rev = { id: uid(), request_id: requestId, stars, comment, created_at: nowISO() };
      db.prepare('INSERT INTO reviews (id, request_id, stars, comment, created_at) VALUES (?, ?, ?, ?, ?)').run(rev.id, rev.request_id, rev.stars, rev.comment, rev.created_at);
      return sendJSON(res, 201, { review: rev });
    }
  }

  // GET /api/teacher/summary — só professor.
  if (method === 'GET' && pathname === '/api/teacher/summary') {
    const user = authUser(req);
    if (!user) return sendJSON(res, 401, { error: 'Faça login.' });
    if (user.role !== 'teacher') return sendJSON(res, 403, { error: 'Somente o professor vê o resumo.' });
    const confirmed = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(price_cents),0) AS total, COALESCE(SUM(duration_minutes),0) AS minutes FROM requests WHERE status = 'confirmed'").get();
    const pending = db.prepare("SELECT COUNT(*) AS n FROM requests WHERE status = 'pending'").get();
    const cancelled = db.prepare("SELECT COUNT(*) AS n FROM requests WHERE status = 'cancelled'").get();
    return sendJSON(res, 200, {
      confirmedCount: confirmed.n,
      pendingCount: pending.n,
      cancelledCount: cancelled.n,
      expectedRevenueCents: confirmed.total,
      expectedRevenue: confirmed.total / 100,
      confirmedHours: confirmed.minutes / 60
    });
  }

  return sendJSON(res, 404, { error: 'Rota não encontrada.' });
}

// ---- Arquivos estáticos (frontend) ----
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};
const BLOCKED = ['server', 'data', 'node_modules', 'scripts', 'tests'];

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (!rel) rel = 'index.html';
  const first = rel.split('/')[0];
  if (BLOCKED.includes(first) || rel === '.env' || rel.startsWith('.')) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Não encontrado');
    return;
  }
  let file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end('Acesso negado'); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h1>404 — Página não encontrada</h1><p><a href="./index.html">Voltar ao início</a></p>');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else {
      serveStatic(req, res, url);
    }
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJSON(res, 500, { error: 'Erro interno do servidor.' });
  }
});

server.listen(PORT, () => {
  console.log('Reforço Prof. Igor — servidor em http://localhost:' + PORT);
  console.log('Banco SQLite: ' + DB_PATH);
  if (!TEACHER_SETUP_CODE) {
    console.log('AVISO: TEACHER_SETUP_CODE não configurado. Defina-o no .env para criar o professor.');
  }
});
