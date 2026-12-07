'use strict';
/* Reforço Prof. Igor — aplicação (navegador).
 * Detecta o modo (auto/server/local), usa a API quando há servidor
 * e o armazenamento local (js/storage.js) quando não há, com a mesma
 * interface de dados nas duas camadas.
 */
(function () {
  var D = window.ReforcoDomain;
  var S = window.ReforcoStorage;
  var CONFIG = window.CONFIG || { mode: 'auto', whatsapp: '' };

  var mode = 'local';          // 'server' | 'local'
  var serverDetected = false;  // depois de detectar, não volta sozinho para local
  var serverToken = null;      // token (modo servidor), guardado em memória + session/local
  var currentUser = null;
  var pollTimer = null;
  var filtroStatus = 'todos';
  var pedidoAtual = null;      // pedido cujo resumo está na tela
  var directMode = false;      // pedido direto (responsável logado)
  var deferredInstallPrompt = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function show(el, on) { if (el) el.classList.toggle('hidden', !on); }
  function setMsg(id, text, kind) {
    var el = $(id);
    if (!el) return;
    el.textContent = text || '';
    el.className = 'form-msg' + (kind ? ' ' + kind : '');
  }
  function statusLabel(status) {
    return { pending: 'Pendente', confirmed: 'Confirmada', cancelled: 'Cancelada' }[status] || status;
  }
  function classEndMs(r) {
    var d = D.parseDateKey(r.date);
    if (!d) return 0;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
      + (r.startMinutes + r.duration) * 60000;
  }
  function classEnded(r) { return Date.now() >= classEndMs(r); }

  // ---------- Detecção de modo ----------
  async function detectMode() {
    var badge = $('mode-badge');
    if (CONFIG.mode === 'local') {
      mode = 'local';
      badge.textContent = 'Modo local';
      show($('local-warning'), true);
      return;
    }
    try {
      var ctrl = new AbortController();
      var t = setTimeout(function () { ctrl.abort(); }, 3000);
      var res = await fetch('api/health', { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(t);
      if (res.ok) {
        mode = 'server';
        serverDetected = true;
        badge.textContent = 'Servidor conectado';
        show($('local-warning'), false);
        return;
      }
      throw new Error('health não-ok');
    } catch (e) {
      if (CONFIG.mode === 'server') {
        mode = 'server';
        serverDetected = true;
        badge.textContent = 'Servidor indisponível';
        show($('offline-banner'), true);
        return;
      }
      mode = 'local';
      badge.textContent = 'Modo local';
      show($('local-warning'), true);
    }
  }

  function markOffline() {
    if (serverDetected) {
      show($('offline-banner'), true);
      var badge = $('mode-badge');
      if (badge) badge.textContent = 'Servidor indisponível';
    }
  }

  // ---------- Camada de dados: mesma interface nos dois modos ----------
  async function api(path, opts) {
    opts = opts || {};
    var headers = { 'Content-Type': 'application/json' };
    if (serverToken) headers.Authorization = 'Bearer ' + serverToken;
    var res;
    try {
      res = await fetch(path, {
        method: opts.method || 'GET',
        headers: headers,
        body: opts.body ? JSON.stringify(opts.body) : undefined
      });
    } catch (e) {
      markOffline();
      throw new Error('Sem conexão com o servidor. Verifique a internet e tente novamente.');
    }
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) throw new Error((data && data.error) || ('Erro do servidor (' + res.status + ').'));
    return data || {};
  }

  function confirmedLocal(db, date, exceptId) {
    return db.requests
      .filter(function (r) { return r.date === date && r.status === 'confirmed' && r.id !== exceptId; })
      .map(function (r) { return { startMinutes: r.startMinutes, durationMinutes: r.duration }; });
  }

  function localUserRow(db, email) {
    var e = String(email).trim().toLowerCase();
    return db.users.find(function (u) { return u.email === e; }) || null;
  }

  var Data = {
    async register(payload) {
      if (mode === 'server') {
        var r = await api('api/auth/register', { method: 'POST', body: payload });
        serverToken = r.token || null;
        return r.user;
      }
      var db = S.load();
      var name = String(payload.name || '').trim();
      var email = String(payload.email || '').trim().toLowerCase();
      var password = String(payload.password || '');
      if (name.length < 2) throw new Error('Informe o nome completo.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('E-mail inválido.');
      if (password.length < 6) throw new Error('A senha deve ter ao menos 6 caracteres.');
      if (localUserRow(db, email)) throw new Error('Já existe uma conta com este e-mail. Faça login.');
      var role = 'guardian';
      if (payload.teacherCode) {
        // Modo local: não há TEACHER_SETUP_CODE de servidor. O acesso de
        // professor aqui é só um controle de interface; apenas o primeiro
        // professor é aceito neste navegador.
        if (db.users.some(function (u) { return u.role === 'teacher'; })) {
          throw new Error('Já existe um professor cadastrado neste navegador.');
        }
        role = 'teacher';
      }
      var salt = S.randomHex(16);
      var user = {
        id: S.uid(), name: name, email: email,
        passwordHash: await S.hashPassword(password, salt), salt: salt,
        role: role, createdAt: new Date().toISOString()
      };
      db.users.push(user);
      S.save(db);
      S.setSession({ userId: user.id, role: user.role }, !!payload.remember);
      return { id: user.id, name: user.name, email: user.email, role: user.role };
    },

    async login(payload) {
      if (mode === 'server') {
        var r = await api('api/auth/login', { method: 'POST', body: payload });
        serverToken = r.token || null;
        return r.user;
      }
      var db = S.load();
      var email = String(payload.email || '').trim().toLowerCase();
      var user = localUserRow(db, email);
      if (!user) throw new Error('E-mail ou senha incorretos.');
      var hash = await S.hashPassword(String(payload.password || ''), user.salt);
      if (hash !== user.passwordHash) throw new Error('E-mail ou senha incorretos.');
      S.setSession({ userId: user.id, role: user.role }, !!payload.remember);
      return { id: user.id, name: user.name, email: user.email, role: user.role };
    },

    async logout() {
      if (mode === 'server') {
        try { await api('api/auth/logout', { method: 'POST' }); } catch (e) {}
        serverToken = null;
      }
      S.clearSession();
      currentUser = null;
    },

    async me() {
      if (mode === 'server') {
        var r = await api('api/me');
        return r.user;
      }
      var sess = S.getSession();
      if (!sess) return null;
      var db = S.load();
      var user = db.users.find(function (u) { return u.id === sess.userId; });
      return user ? { id: user.id, name: user.name, email: user.email, role: user.role } : null;
    },

    async forgot(email) {
      if (mode === 'server') return api('api/auth/forgot', { method: 'POST', body: { email: email } });
      var db = S.load();
      var user = localUserRow(db, email);
      if (!user) return { ok: true, note: 'Se existir uma conta com este e-mail, um código de recuperação foi gerado.' };
      var code = 'REC-' + S.randomHex(4).toUpperCase();
      db.resets.push({ code: code, email: user.email, expiresAt: new Date(Date.now() + 48 * 3600 * 1000).toISOString(), used: false });
      S.save(db);
      return { ok: true, code: code, note: 'Sem envio de e-mail: anote este código. Ele é válido por 48 horas e só pode ser usado uma vez.' };
    },

    async reset(email, code, newPassword) {
      if (mode === 'server') {
        return api('api/auth/reset', { method: 'POST', body: { email: email, code: code, newPassword: newPassword } });
      }
      var db = S.load();
      var row = db.resets.find(function (x) { return x.code === String(code).trim().toUpperCase() && x.email === String(email).trim().toLowerCase() && !x.used; });
      if (!row || new Date(row.expiresAt) <= new Date()) throw new Error('Código de recuperação inválido ou expirado.');
      var user = localUserRow(db, email);
      if (!user) throw new Error('Conta não encontrada.');
      var salt = S.randomHex(16);
      user.salt = salt;
      user.passwordHash = await S.hashPassword(newPassword, salt);
      row.used = true;
      S.save(db);
      S.clearSession();
      return { ok: true, message: 'Senha redefinida. Faça login com a nova senha.' };
    },

    async availability(date, duration) {
      if (mode === 'server') return api('api/availability?date=' + encodeURIComponent(date) + '&duration=' + duration);
      var db = S.load();
      return { date: date, duration: duration, starts: D.availableStarts(date, duration, confirmedLocal(db, date)) };
    },

    async createRequest(p) {
      if (mode === 'server') {
        var r = await api('api/requests', { method: 'POST', body: p });
        return r.request;
      }
      var db = S.load();
      var v = D.validateSlot({ date: p.date, startMinutes: p.startMinutes, duration: p.duration, confirmedBookings: confirmedLocal(db, p.date), now: new Date() });
      if (!v.ok) throw new Error(v.errors.join(' '));
      var sess = S.getSession();
      var row = {
        id: S.uid(), code: D.makeCode(), student: p.student, guardian: p.guardian,
        email: String(p.email).trim().toLowerCase(), whatsapp: String(p.whatsapp || '').replace(/\D/g, ''),
        subject: p.subject, date: p.date, startMinutes: p.startMinutes, duration: p.duration,
        price: D.priceFor(p.duration), status: 'pending',
        userId: sess ? sess.userId : null, linked: sess ? true : false, createdAt: new Date().toISOString()
      };
      db.requests.push(row);
      S.save(db);
      return row;
    },

    async importRequest(text) {
      if (mode === 'server') {
        var r = await api('api/requests/import', { method: 'POST', body: { text: text } });
        return r.request;
      }
      var parsed = D.parsePedidoBlock(text);
      if (!parsed.ok) throw new Error(parsed.error);
      var db = S.load();
      var pp = parsed.pedido;
      if (db.requests.some(function (x) { return x.code === pp.code; })) {
        throw new Error('Este pedido já foi importado (código ' + pp.code + ').');
      }
      var v = D.validateSlot({ date: pp.date, startMinutes: pp.startMinutes, duration: pp.duration, confirmedBookings: confirmedLocal(db, pp.date), now: new Date() });
      if (!v.ok) throw new Error('Pedido inválido: ' + v.errors.join(' '));
      var row = {
        id: S.uid(), code: pp.code, student: pp.student, guardian: pp.guardian, email: pp.email,
        whatsapp: pp.whatsapp || '', subject: pp.subject, date: pp.date, startMinutes: pp.startMinutes,
        duration: pp.duration, price: pp.price, status: 'pending', userId: null, linked: false,
        createdAt: new Date().toISOString()
      };
      db.requests.push(row);
      S.save(db);
      return row;
    },

    async listRequests() {
      if (mode === 'server') {
        var r = await api('api/requests');
        return r.requests;
      }
      var db = S.load();
      var sess = S.getSession();
      if (!sess) return [];
      var me = db.users.find(function (u) { return u.id === sess.userId; });
      if (!me) return [];
      if (me.role === 'teacher') return db.requests.slice().sort(function (a, b) { return (a.date + a.startMinutes) < (b.date + b.startMinutes) ? -1 : 1; });
      return db.requests.filter(function (x) { return x.userId === me.id || x.email === me.email; });
    },

    async linkRequest(code) {
      if (mode === 'server') {
        var r = await api('api/requests/link', { method: 'POST', body: { code: code } });
        return r.request;
      }
      var db = S.load();
      var sess = S.getSession();
      if (!sess) throw new Error('Faça login para vincular um pedido.');
      var me = db.users.find(function (u) { return u.id === sess.userId; });
      var row = db.requests.find(function (x) { return x.code === String(code).trim().toUpperCase(); });
      if (!row) throw new Error('Pedido não encontrado para este código.');
      if (row.linked) throw new Error('Este código já foi usado para vincular o pedido.');
      if (row.email !== me.email) throw new Error('O e-mail da sua conta é diferente do e-mail do pedido. Use a conta criada com o e-mail do pedido.');
      row.userId = me.id;
      row.linked = true;
      S.save(db);
      return row;
    },

    async requestAction(id, action) {
      if (mode === 'server') {
        var r = await api('api/requests/' + encodeURIComponent(id) + '/' + action, { method: 'POST' });
        return r.request || null;
      }
      var db = S.load();
      var row = db.requests.find(function (x) { return x.id === id; });
      if (!row) throw new Error('Pedido não encontrado.');
      if (action === 'delete') {
        db.messages = db.messages.filter(function (m) { return m.requestId !== id; });
        db.reviews = db.reviews.filter(function (x) { return x.requestId !== id; });
        db.requests = db.requests.filter(function (x) { return x.id !== id; });
        S.save(db);
        return null;
      }
      if (action === 'cancel') { row.status = 'cancelled'; S.save(db); return row; }
      var v = D.validateSlot({ date: row.date, startMinutes: row.startMinutes, duration: row.duration, confirmedBookings: confirmedLocal(db, row.date, id), now: new Date() });
      if (!v.ok) throw new Error('Não foi possível confirmar: ' + v.errors.join(' '));
      row.status = 'confirmed';
      S.save(db);
      return row;
    },

    async listNotices() {
      if (mode === 'server') return (await api('api/notices')).notices;
      return S.load().notices.slice().sort(function (a, b) { return b.createdAt.localeCompare(a.createdAt); });
    },
    async createNotice(title, text) {
      if (mode === 'server') return (await api('api/notices', { method: 'POST', body: { title: title, text: text } })).notice;
      var db = S.load();
      var row = { id: S.uid(), title: title, text: text, createdAt: new Date().toISOString() };
      db.notices.push(row); S.save(db); return row;
    },
    async listMaterials() {
      if (mode === 'server') return (await api('api/materials')).materials;
      return S.load().materials.slice().sort(function (a, b) { return b.createdAt.localeCompare(a.createdAt); });
    },
    async createMaterial(title, text, link) {
      if (mode === 'server') return (await api('api/materials', { method: 'POST', body: { title: title, text: text, link: link } })).material;
      var db = S.load();
      var row = { id: S.uid(), title: title, text: text, link: link || '', createdAt: new Date().toISOString() };
      db.materials.push(row); S.save(db); return row;
    },
    async listMessages(requestId) {
      if (mode === 'server') return (await api('api/messages?requestId=' + encodeURIComponent(requestId))).messages;
      return S.load().messages.filter(function (m) { return m.requestId === requestId; });
    },
    async sendMessage(requestId, text) {
      if (mode === 'server') return (await api('api/messages?requestId=' + encodeURIComponent(requestId), { method: 'POST', body: { text: text } })).message;
      var db = S.load();
      var sess = S.getSession();
      var me = sess ? db.users.find(function (u) { return u.id === sess.userId; }) : null;
      var row = { id: S.uid(), requestId: requestId, authorRole: me ? me.role : 'guardian', authorName: me ? me.name : 'Responsável', text: text, createdAt: new Date().toISOString() };
      db.messages.push(row); S.save(db); return row;
    },
    async createReview(requestId, stars, comment) {
      if (mode === 'server') return (await api('api/reviews', { method: 'POST', body: { requestId: requestId, stars: stars, comment: comment } })).review;
      var db = S.load();
      var sess = S.getSession();
      var row = db.requests.find(function (x) { return x.id === requestId; });
      if (!row) throw new Error('Aula não encontrada.');
      if (!sess || row.userId !== sess.userId) throw new Error('Somente o responsável vinculado pode avaliar esta aula.');
      if (row.status !== 'confirmed') throw new Error('Só é possível avaliar aulas confirmadas.');
      if (!classEnded(row)) throw new Error('A avaliação só fica disponível após o término da aula.');
      if (db.reviews.some(function (x) { return x.requestId === requestId; })) throw new Error('Esta aula já foi avaliada.');
      var rev = { id: S.uid(), requestId: requestId, stars: stars, comment: comment || '', createdAt: new Date().toISOString() };
      db.reviews.push(rev); S.save(db); return rev;
    },
    async listReviews() {
      if (mode === 'server') return (await api('api/reviews')).reviews;
      var db = S.load();
      return db.reviews.map(function (r) {
        var req = db.requests.find(function (x) { return x.id === r.requestId; }) || {};
        return { id: r.id, request_id: r.requestId, stars: r.stars, comment: r.comment, created_at: r.createdAt, student_name: req.student, subject: req.subject, date: req.date };
      });
    },
    async teacherSummary() {
      if (mode === 'server') return api('api/teacher/summary');
      var db = S.load();
      var conf = db.requests.filter(function (r) { return r.status === 'confirmed'; });
      var total = conf.reduce(function (a, r) { return a + r.price; }, 0);
      var minutes = conf.reduce(function (a, r) { return a + r.duration; }, 0);
      return {
        confirmedCount: conf.length,
        pendingCount: db.requests.filter(function (r) { return r.status === 'pending'; }).length,
        cancelledCount: db.requests.filter(function (r) { return r.status === 'cancelled'; }).length,
        expectedRevenue: total,
        expectedRevenueCents: Math.round(total * 100),
        confirmedHours: minutes / 60
      };
    }
  };

  // ---------- Navegação entre telas ----------
  function showView(name) {
    show($('view-home'), name === 'home');
    show($('view-pedido'), name === 'pedido');
    show($('view-aluno'), name === 'aluno');
    show($('view-prof'), name === 'prof');
    window.scrollTo({ top: 0 });
  }

  function switchTab(which) {
    var aluno = which === 'aluno';
    $('tab-aluno').classList.toggle('active', aluno);
    $('tab-professor').classList.toggle('active', !aluno);
    show($('pane-aluno'), aluno);
    show($('pane-professor'), !aluno);
  }

  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  async function enterApp(user) {
    currentUser = user;
    stopPolling();
    if (user.role === 'teacher') {
      $('prof-nome').textContent = user.name;
      $('prof-email-label').textContent = user.email;
      showView('prof');
      await refreshTeacher();
      // Atualização automática a cada 15 s enquanto o painel está aberto.
      // Atualiza só listas e resumo; nunca reescreve campos de formulário.
      pollTimer = setInterval(function () {
        if (!$('view-prof').classList.contains('hidden')) refreshTeacher(true);
      }, 15000);
    } else {
      $('aluno-nome').textContent = user.name;
      $('aluno-email-label').textContent = user.email;
      showView('aluno');
      await refreshGuardian();
    }
  }

  async function logout() {
    await Data.logout();
    stopPolling();
    showView('home');
  }

  // ---------- Pedido público ----------
  function fillSubjects() {
    var sel = $('ped-materia');
    sel.innerHTML = D.SUBJECTS.map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + '</option>'; }).join('');
  }

  function updatePrice() {
    var dur = Number($('ped-duracao').value || 60);
    $('ped-preco').textContent = 'Valor: ' + D.formatPrice(D.priceCentsFor(dur)) + ' (' + dur + ' minutos)';
  }

  async function refreshStarts() {
    var date = $('ped-data').value;
    var dur = Number($('ped-duracao').value || 60);
    var sel = $('ped-horario');
    if (!date) {
      sel.innerHTML = '<option value="">Escolha a data e a duração primeiro</option>';
      return;
    }
    try {
      var av = await Data.availability(date, dur);
      if (!av.starts.length) {
        sel.innerHTML = '<option value="">Sem horários livres nesta data</option>';
        setMsg('msg-pedido', 'Não há horários livres nesta data para essa duração.', 'error');
        return;
      }
      sel.innerHTML = av.starts.map(function (m) {
        return '<option value="' + m + '">' + D.formatMinutes(m) + ' às ' + D.formatMinutes(m + dur) + '</option>';
      }).join('');
      setMsg('msg-pedido', '');
    } catch (e) {
      sel.innerHTML = '<option value="">Data indisponível</option>';
      setMsg('msg-pedido', e.message, 'error');
    }
  }

  function openPedido(prefill) {
    directMode = !!(prefill && prefill.direct);
    showView('pedido');
    show($('pedido-resumo-box'), false);
    setMsg('msg-pedido', '');
    if (prefill && prefill.direct && currentUser) {
      $('ped-resp').value = currentUser.name;
      $('ped-email').value = currentUser.email;
    }
    updatePrice();
  }

  // ---------- Área do responsável ----------
  function requestCard(r, actions) {
    var html = '<div class="item"><div class="title">' + esc(r.student) + ' — ' + esc(r.subject) + '</div>'
      + '<div class="meta">' + D.formatDateBR(r.date) + ' (' + D.weekdayName(r.date) + ') · '
      + D.formatMinutes(r.startMinutes) + ' às ' + D.formatMinutes(r.startMinutes + r.duration)
      + ' · ' + D.formatPrice(Math.round(r.price * 100))
      + ' · Código ' + esc(r.code) + '</div>'
      + '<div class="meta">Responsável: ' + esc(r.guardian) + ' · ' + esc(r.email) + '</div>'
      + '<div><span class="badge ' + r.status + '">' + statusLabel(r.status) + '</span></div>'
      + (actions || '') + '</div>';
    return html;
  }

  async function refreshGuardian() {
    try {
      var reqs = await Data.listRequests();
      var mine = reqs.filter(function (r) { return r.linked; });
      $('aluno-aulas').innerHTML = mine.length
        ? mine.map(function (r) { return requestCard(r); }).join('')
        : '<p class="muted">Nenhuma aula vinculada ainda. Vincule um pedido pelo código acima ou faça um pedido direto.</p>';

      var sel = $('aluno-aula-msg');
      sel.innerHTML = mine.length
        ? mine.map(function (r) { return '<option value="' + r.id + '">' + esc(r.student) + ' — ' + D.formatDateBR(r.date) + ' ' + D.formatMinutes(r.startMinutes) + '</option>'; }).join('')
        : '<option value="">Nenhuma aula vinculada</option>';
      await refreshGuardianChat();

      var notices = await Data.listNotices();
      $('aluno-avisos').innerHTML = notices.length
        ? notices.map(function (n) { return '<div class="item"><div class="title">' + esc(n.title) + '</div><div>' + esc(n.text) + '</div><div class="meta">' + esc(new Date(n.created_at || n.createdAt).toLocaleString('pt-BR')) + '</div></div>'; }).join('')
        : '<p class="muted">Nenhum aviso por enquanto.</p>';

      var mats = await Data.listMaterials();
      $('aluno-materiais').innerHTML = mats.length
        ? mats.map(function (m) {
            return '<div class="item"><div class="title">' + esc(m.title) + '</div><div>' + esc(m.text) + '</div>'
              + (m.link ? '<div><a href="' + esc(m.link) + '" target="_blank" rel="noopener">Link complementar</a></div>' : '') + '</div>';
          }).join('')
        : '<p class="muted">Nenhum material por enquanto.</p>';
    } catch (e) {
      $('aluno-aulas').innerHTML = '<p class="form-msg error">' + esc(e.message) + '</p>';
    }
  }

  async function refreshGuardianChat() {
    var id = $('aluno-aula-msg').value;
    var box = $('aluno-chat');
    var avBox = $('aluno-avaliacao');
    avBox.innerHTML = '';
    if (!id) { box.innerHTML = '<p class="muted">Escolha uma aula para ver as mensagens.</p>'; return; }
    try {
      var msgs = await Data.listMessages(id);
      box.innerHTML = msgs.length
        ? msgs.map(function (m) {
            return '<div class="msg ' + esc(m.author_role || m.authorRole) + '"><span class="who">' + esc(m.author_name || m.authorName) + ':</span> ' + esc(m.text) + '</div>';
          }).join('')
        : '<p class="muted">Nenhuma mensagem ainda.</p>';
      var reqs = await Data.listRequests();
      var r = reqs.find(function (x) { return x.id === id; });
      if (r && r.status === 'confirmed') {
        if (classEnded(r)) {
          avBox.innerHTML = '<h3>Avaliar esta aula</h3><p class="small">A aula já terminou. Avalie de 1 a 5 estrelas.</p>'
            + '<div class="stars" id="stars-row">'
            + [1, 2, 3, 4, 5].map(function (n) { return '<button type="button" data-star="' + n + '" aria-label="' + n + ' estrelas">★</button>'; }).join('')
            + '</div><label for="avaliacao-comentario">Comentário (opcional)</label>'
            + '<input id="avaliacao-comentario" type="text" autocomplete="off">'
            + '<div class="btn-row"><button class="btn green" id="btn-avaliar" type="button">Enviar avaliação</button></div>'
            + '<p class="form-msg" id="msg-avaliacao"></p>';
          var chosen = 0;
          var starBtns = avBox.querySelectorAll('#stars-row button');
          starBtns.forEach(function (b) {
            b.addEventListener('click', function () {
              chosen = Number(b.getAttribute('data-star'));
              starBtns.forEach(function (x) { x.classList.toggle('on', Number(x.getAttribute('data-star')) <= chosen); });
            });
          });
          $('btn-avaliar').addEventListener('click', async function () {
            if (!chosen) { setMsg('msg-avaliacao', 'Escolha de 1 a 5 estrelas.', 'error'); return; }
            try {
              await Data.createReview(id, chosen, $('avaliacao-comentario').value);
              setMsg('msg-avaliacao', 'Obrigado! Avaliação enviada.', 'ok');
              avBox.innerHTML = '<p class="form-msg ok">Avaliação enviada. Obrigado!</p>';
            } catch (e) { setMsg('msg-avaliacao', e.message, 'error'); }
          });
        } else {
          avBox.innerHTML = '<p class="small">A avaliação fica disponível após o término da aula (' + D.formatDateBR(r.date) + ' às ' + D.formatMinutes(r.startMinutes + r.duration) + ').</p>';
        }
      }
    } catch (e) {
      box.innerHTML = '<p class="form-msg error">' + esc(e.message) + '</p>';
    }
  }

  // ---------- Painel do professor ----------
  async function refreshTeacher(silent) {
    try {
      var summary = await Data.teacherSummary();
      $('prof-resumo').innerHTML =
        '<table><tr><th>Aulas confirmadas</th><td>' + summary.confirmedCount + '</td></tr>'
        + '<tr><th>Pedidos pendentes</th><td>' + summary.pendingCount + '</td></tr>'
        + '<tr><th>Canceladas</th><td>' + summary.cancelledCount + '</td></tr>'
        + '<tr><th>Horas confirmadas</th><td>' + Number(summary.confirmedHours).toFixed(1).replace('.', ',') + ' h</td></tr>'
        + '<tr><th>Receita prevista (confirmadas)</th><td><strong>' + D.formatPrice(summary.expectedRevenueCents) + '</strong></td></tr></table>'
        + '<p class="small">A receita prevista e as horas são calculadas sobre reservas confirmadas, não sobre pagamentos recebidos. Não há processamento de pagamentos.</p>';
      $('prof-alertas').innerHTML = summary.pendingCount > 0
        ? '<p><span class="alert-dot"></span><strong>' + summary.pendingCount + ' pedido(s) pendente(s)</strong> aguardando confirmação na aba Matrículas.</p>'
        : '<p class="muted">Nenhum pedido pendente no momento.</p>';

      var reqs = await Data.listRequests();
      var filtered = filtroStatus === 'todos' ? reqs : reqs.filter(function (r) { return r.status === filtroStatus; });
      $('prof-matriculas').innerHTML = filtered.length
        ? filtered.map(function (r) {
            var btns = '';
            if (r.status === 'pending' || r.status === 'cancelled') {
              btns += '<button class="btn green small" data-act="confirm" data-id="' + r.id + '" type="button">Confirmar</button>';
            }
            if (r.status === 'pending' || r.status === 'confirmed') {
              btns += '<button class="btn red small" data-act="cancel" data-id="' + r.id + '" type="button">Cancelar</button>';
            }
            if (r.status === 'cancelled') {
              btns += '<button class="btn ghost small" data-act="reactivate" data-id="' + r.id + '" type="button">Reativar</button>';
            }
            btns += '<button class="btn ghost small" data-act="delete" data-id="' + r.id + '" type="button">Excluir</button>';
            return requestCard(r, '<div class="btn-row">' + btns + '</div>');
          }).join('')
        : '<p class="muted">Nenhuma matrícula neste filtro.</p>';
      $('prof-matriculas').querySelectorAll('button[data-act]').forEach(function (b) {
        b.addEventListener('click', async function () {
          var act = b.getAttribute('data-act');
          var id = b.getAttribute('data-id');
          if (act === 'delete' && !window.confirm('Excluir este pedido definitivamente?')) return;
          try {
            await Data.requestAction(id, act);
            await refreshTeacher();
          } catch (e) { window.alert(e.message); }
        });
      });

      var notices = await Data.listNotices();
      $('prof-avisos').innerHTML = notices.length
        ? '<ul class="list">' + notices.map(function (n) { return '<li class="item"><div class="title">' + esc(n.title) + '</div><div>' + esc(n.text) + '</div></li>'; }).join('') + '</ul>'
        : '<p class="muted">Nenhum aviso publicado.</p>';

      var mats = await Data.listMaterials();
      $('prof-materiais').innerHTML = mats.length
        ? '<ul class="list">' + mats.map(function (m) { return '<li class="item"><div class="title">' + esc(m.title) + '</div><div>' + esc(m.text) + '</div>' + (m.link ? '<div><a href="' + esc(m.link) + '" target="_blank" rel="noopener">Link complementar</a></div>' : '') + '</li>'; }).join('') + '</ul>'
        : '<p class="muted">Nenhum material cadastrado.</p>';

      var sel = $('prof-aula-msg');
      var prev = sel.value;
      sel.innerHTML = reqs.length
        ? reqs.map(function (r) { return '<option value="' + r.id + '">' + esc(r.student) + ' — ' + D.formatDateBR(r.date) + ' ' + D.formatMinutes(r.startMinutes) + ' (' + statusLabel(r.status) + ')</option>'; }).join('')
        : '<option value="">Nenhuma aula</option>';
      if (prev) sel.value = prev;
      await refreshTeacherChat();

      var reviews = await Data.listReviews();
      $('prof-avaliacoes').innerHTML = reviews.length
        ? '<ul class="list">' + reviews.map(function (rv) {
            return '<li class="item"><div class="title">' + '★'.repeat(rv.stars) + '☆'.repeat(5 - rv.stars) + ' — ' + esc(rv.student_name || '') + ' (' + esc(rv.subject || '') + ', ' + D.formatDateBR(rv.date || '') + ')</div>'
              + (rv.comment ? '<div>' + esc(rv.comment) + '</div>' : '') + '</li>';
          }).join('') + '</ul>'
        : '<p class="muted">Nenhuma avaliação ainda.</p>';
    } catch (e) {
      if (!silent) window.alert(e.message);
    }
  }

  async function refreshTeacherChat() {
    var id = $('prof-aula-msg').value;
    var box = $('prof-chat');
    if (!id) { box.innerHTML = '<p class="muted">Escolha uma aula para ver as mensagens.</p>'; return; }
    try {
      var msgs = await Data.listMessages(id);
      box.innerHTML = msgs.length
        ? msgs.map(function (m) {
            return '<div class="msg ' + esc(m.author_role || m.authorRole) + '"><span class="who">' + esc(m.author_name || m.authorName) + ':</span> ' + esc(m.text) + '</div>';
          }).join('')
        : '<p class="muted">Nenhuma mensagem ainda.</p>';
    } catch (e) {
      box.innerHTML = '<p class="form-msg error">' + esc(e.message) + '</p>';
    }
  }

  // ---------- Ligações de eventos ----------
  function bind() {
    $('tab-aluno').addEventListener('click', function () { switchTab('aluno'); });
    $('tab-professor').addEventListener('click', function () { switchTab('professor'); });

    function togglePair(showBtn, hideBtn, loginForm, altForm) {
      $(showBtn).addEventListener('click', function () { show($(loginForm), false); show($(altForm), true); });
      $(hideBtn).addEventListener('click', function () { show($(altForm), false); show($(loginForm), true); });
    }
    togglePair('btn-show-cadastro-aluno', 'btn-hide-cadastro-aluno', 'form-login-aluno', 'form-cadastro-aluno');
    togglePair('btn-show-recuperar-aluno', 'btn-hide-recuperar-aluno', 'form-login-aluno', 'form-recuperar-aluno');
    togglePair('btn-show-cadastro-prof', 'btn-hide-cadastro-prof', 'form-login-prof', 'form-cadastro-prof');
    togglePair('btn-show-recuperar-prof', 'btn-hide-recuperar-prof', 'form-login-prof', 'form-recuperar-prof');

    // Login aluno
    $('form-login-aluno').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        var user = await Data.login({ email: $('aluno-email').value, password: $('aluno-password').value, remember: $('aluno-remember').checked });
        if (user.role === 'teacher') { setMsg('msg-login-aluno', 'Esta conta é de professor. Use a aba "Sou o professor".', 'error'); await Data.logout(); return; }
        setMsg('msg-login-aluno', '');
        await enterApp(user);
      } catch (err) { setMsg('msg-login-aluno', err.message, 'error'); }
    });
    // Cadastro aluno
    $('form-cadastro-aluno').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        var user = await Data.register({ name: $('cad-aluno-name').value, email: $('cad-aluno-email').value, password: $('cad-aluno-password').value, remember: true });
        setMsg('msg-cadastro-aluno', 'Conta criada. Bem-vindo(a)!', 'ok');
        await enterApp(user);
      } catch (err) { setMsg('msg-cadastro-aluno', err.message, 'error'); }
    });
    // Recuperação aluno
    $('btn-gerar-rec-aluno').addEventListener('click', async function () {
      try {
        var r = await Data.forgot($('rec-aluno-email').value);
        if (r.code) {
          $('rec-aluno-code').textContent = r.code;
          show($('rec-aluno-code-box'), true);
          setMsg('msg-gerar-rec-aluno', r.note || 'Código gerado.', 'ok');
        } else {
          setMsg('msg-gerar-rec-aluno', r.note || 'Se existir uma conta, um código foi gerado.', 'ok');
        }
      } catch (err) { setMsg('msg-gerar-rec-aluno', err.message, 'error'); }
    });
    $('form-recuperar-aluno').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await Data.reset($('rec-aluno-email').value, $('rec-aluno-code-input').value, $('rec-aluno-newpass').value);
        setMsg('msg-recuperar-aluno', 'Senha redefinida. Faça login com a nova senha.', 'ok');
      } catch (err) { setMsg('msg-recuperar-aluno', err.message, 'error'); }
    });

    // Login professor
    $('form-login-prof').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        var user = await Data.login({ email: $('prof-email').value, password: $('prof-password').value, remember: $('prof-remember').checked });
        if (user.role !== 'teacher') { setMsg('msg-login-prof', 'Esta conta é de responsável. Use a aba "Sou aluno / responsável".', 'error'); await Data.logout(); return; }
        setMsg('msg-login-prof', '');
        await enterApp(user);
      } catch (err) { setMsg('msg-login-prof', err.message, 'error'); }
    });
    // Cadastro professor
    $('form-cadastro-prof').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        var user = await Data.register({ name: $('cad-prof-name').value, email: $('cad-prof-email').value, password: $('cad-prof-password').value, teacherCode: $('cad-prof-code').value, remember: true });
        setMsg('msg-cadastro-prof', 'Conta de professor criada. Bem-vindo, professor!', 'ok');
        await enterApp(user);
      } catch (err) { setMsg('msg-cadastro-prof', err.message, 'error'); }
    });
    // Recuperação professor
    $('btn-gerar-rec-prof').addEventListener('click', async function () {
      try {
        var r = await Data.forgot($('rec-prof-email').value);
        if (r.code) {
          $('rec-prof-code').textContent = r.code;
          show($('rec-prof-code-box'), true);
          setMsg('msg-gerar-rec-prof', r.note || 'Código gerado.', 'ok');
        } else {
          setMsg('msg-gerar-rec-prof', r.note || 'Se existir uma conta, um código foi gerado.', 'ok');
        }
      } catch (err) { setMsg('msg-gerar-rec-prof', err.message, 'error'); }
    });
    $('form-recuperar-prof').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await Data.reset($('rec-prof-email').value, $('rec-prof-code-input').value, $('rec-prof-newpass').value);
        setMsg('msg-recuperar-prof', 'Senha redefinida. Faça login com a nova senha.', 'ok');
      } catch (err) { setMsg('msg-recuperar-prof', err.message, 'error'); }
    });

    // Pedido público
    $('btn-pedido-publico').addEventListener('click', function () { openPedido({ direct: false }); });
    $('btn-pedir-direto').addEventListener('click', function () { openPedido({ direct: true }); });
    $('btn-voltar-pedido').addEventListener('click', function () {
      if (currentUser) { enterApp(currentUser); } else { showView('home'); }
    });
    $('ped-duracao').addEventListener('change', function () { updatePrice(); refreshStarts(); });
    $('ped-data').addEventListener('change', refreshStarts);
    $('form-pedido').addEventListener('submit', async function (e) {
      e.preventDefault();
      var p = {
        student: $('ped-aluno').value.trim(),
        guardian: $('ped-resp').value.trim(),
        email: $('ped-email').value.trim(),
        whatsapp: $('ped-whats').value.replace(/\D/g, ''),
        subject: $('ped-materia').value,
        date: $('ped-data').value,
        startMinutes: Number($('ped-horario').value),
        duration: Number($('ped-duracao').value)
      };
      if (!p.startMinutes && p.startMinutes !== 0) { setMsg('msg-pedido', 'Escolha um horário de início válido.', 'error'); return; }
      try {
        var created;
        if (directMode && currentUser) {
          created = await Data.createRequest(p);
          setMsg('msg-pedido', 'Pedido enviado ao professor. Ele ainda NÃO é uma reserva: aguarde a confirmação.', 'ok');
          pedidoAtual = created;
        } else {
          // Pedido público: gera o código e o resumo localmente para envio.
          // O pedido só entra no sistema quando o professor o importa.
          var v = D.validateSlot({ date: p.date, startMinutes: p.startMinutes, duration: p.duration, confirmedBookings: [], now: new Date() });
          if (!v.ok) { setMsg('msg-pedido', v.errors.join(' '), 'error'); return; }
          if (mode === 'server') {
            try {
              var av = await Data.availability(p.date, p.duration);
              if (av.starts.indexOf(p.startMinutes) === -1) { setMsg('msg-pedido', 'Este horário não está mais disponível. Escolha outro.', 'error'); return; }
            } catch (err) { /* sem disponibilidade, segue com validação local */ }
          }
          pedidoAtual = Object.assign({ code: D.makeCode(), price: D.priceFor(p.duration) }, p);
        }
        var summary = D.buildPedidoSummary(pedidoAtual);
        $('pedido-resumo').textContent = summary;
        show($('pedido-resumo-box'), true);
        setMsg('msg-resumo', directMode && currentUser
          ? 'Pedido registrado na sua conta. Acompanhe em Minhas aulas.'
          : 'Copie o resumo ou envie pelo WhatsApp. O pedido NÃO é uma reserva.', 'ok');
      } catch (err) {
        setMsg('msg-pedido', err.message, 'error');
      }
    });
    $('btn-copiar-resumo').addEventListener('click', async function () {
      var text = $('pedido-resumo').textContent;
      try {
        await navigator.clipboard.writeText(text);
        setMsg('msg-resumo', 'Resumo copiado.', 'ok');
      } catch (e) {
        var ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); setMsg('msg-resumo', 'Resumo copiado.', 'ok'); }
        catch (err) { setMsg('msg-resumo', 'Não foi possível copiar automaticamente. Selecione o texto manualmente.', 'error'); }
        document.body.removeChild(ta);
      }
    });
    $('btn-whatsapp-resumo').addEventListener('click', function () {
      var num = String(CONFIG.whatsapp || '').replace(/\D/g, '');
      if (!num) {
        window.alert('O número de WhatsApp do professor ainda não foi configurado neste app. Use o botão Copiar resumo e envie por outro meio.');
        return;
      }
      var text = $('pedido-resumo').textContent;
      window.open('https://wa.me/' + num + '?text=' + encodeURIComponent(text), '_blank');
    });

    // Responsável: vincular, mensagens, sair
    $('form-vincular').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await Data.linkRequest($('vincular-codigo').value);
        setMsg('msg-vincular', 'Pedido vinculado! Suas aulas aparecem abaixo.', 'ok');
        $('vincular-codigo').value = '';
        await refreshGuardian();
      } catch (err) { setMsg('msg-vincular', err.message, 'error'); }
    });
    $('aluno-aula-msg').addEventListener('change', refreshGuardianChat);
    $('form-msg-aluno').addEventListener('submit', async function (e) {
      e.preventDefault();
      var id = $('aluno-aula-msg').value;
      var text = $('aluno-msg-text').value.trim();
      if (!id || !text) return;
      try {
        await Data.sendMessage(id, text);
        $('aluno-msg-text').value = '';
        await refreshGuardianChat();
      } catch (err) { window.alert(err.message); }
    });
    $('btn-sair-aluno').addEventListener('click', logout);

    // Professor: filtros, importar, avisos, materiais, mensagens, divulgar, sair
    $('filtros-status').querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        filtroStatus = b.getAttribute('data-filtro');
        $('filtros-status').querySelectorAll('button').forEach(function (x) { x.classList.toggle('active', x === b); });
        refreshTeacher();
      });
    });
    $('form-importar').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        var r = await Data.importRequest($('importar-texto').value);
        setMsg('msg-importar', 'Pedido importado: ' + r.student + ' — ' + D.formatDateBR(r.date) + ' ' + D.formatMinutes(r.startMinutes) + ' (' + r.code + '). Agora confirme na lista acima.', 'ok');
        $('importar-texto').value = '';
        await refreshTeacher();
      } catch (err) { setMsg('msg-importar', err.message, 'error'); }
    });
    $('form-aviso').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await Data.createNotice($('aviso-titulo').value.trim(), $('aviso-texto').value.trim());
        setMsg('msg-aviso', 'Aviso publicado.', 'ok');
        $('aviso-titulo').value = '';
        $('aviso-texto').value = '';
        await refreshTeacher();
      } catch (err) { setMsg('msg-aviso', err.message, 'error'); }
    });
    $('form-material').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await Data.createMaterial($('mat-titulo').value.trim(), $('mat-texto').value.trim(), $('mat-link').value.trim());
        setMsg('msg-material', 'Material adicionado.', 'ok');
        $('mat-titulo').value = '';
        $('mat-texto').value = '';
        $('mat-link').value = '';
        await refreshTeacher();
      } catch (err) { setMsg('msg-material', err.message, 'error'); }
    });
    $('prof-aula-msg').addEventListener('change', refreshTeacherChat);
    $('form-msg-prof').addEventListener('submit', async function (e) {
      e.preventDefault();
      var id = $('prof-aula-msg').value;
      var text = $('prof-msg-text').value.trim();
      if (!id || !text) return;
      try {
        await Data.sendMessage(id, text);
        $('prof-msg-text').value = '';
        await refreshTeacherChat();
      } catch (err) { window.alert(err.message); }
    });
    $('btn-copiar-link').addEventListener('click', async function () {
      var url = new URL('index.html?pedido=1', window.location.href).toString();
      try {
        await navigator.clipboard.writeText(url);
        setMsg('msg-link', 'Link copiado: ' + url, 'ok');
      } catch (e) {
        window.prompt('Copie o link público:', url);
      }
    });
    $('btn-sair-prof').addEventListener('click', logout);

    // Instalar PWA
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredInstallPrompt = e;
    });
    $('btn-install').addEventListener('click', async function () {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
      } else {
        document.getElementById('install-card').scrollIntoView({ behavior: 'smooth' });
      }
    });
  }

  // ---------- Inicialização ----------
  async function init() {
    fillSubjects();
    updatePrice();
    $('link-publico-label').textContent = 'Link: ' + new URL('index.html?pedido=1', window.location.href).toString();
    bind();
    await detectMode();
    if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
    // Sessão existente?
    try {
      var user = await Data.me();
      if (user) { await enterApp(user); return; }
    } catch (e) { /* sem sessão válida: fica na tela inicial */ }
    // Link público ?pedido=1 abre direto o formulário de pedido.
    var params = new URLSearchParams(window.location.search);
    if (params.get('pedido') === '1') {
      openPedido({ direct: false });
    } else {
      showView('home');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
