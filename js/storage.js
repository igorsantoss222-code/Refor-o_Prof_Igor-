'use strict';
/**
 * Reforço Prof. Igor — armazenamento LOCAL (modo estático, navegador).
 *
 * LocalStorage: reforco-igor-db-v1 (usuários, pedidos, reservas, avisos,
 * mensagens, materiais, avaliações, códigos de recuperação).
 * Sessão persistente: reforco-igor-session-v1 (localStorage).
 * Sessão não persistente: SessionStorage.
 *
 * Senhas: SHA-256 + salt (crypto.subtle, com fallback simples se indisponível).
 *
 * ATENÇÃO: o modo local NÃO é segurança multiusuário e NÃO deve ser
 * usado como produção para dados de menores. Não há sincronização
 * entre dispositivos e quem tem acesso ao navegador pode ler os dados.
 * O acesso de professor aqui é apenas um controle de interface local.
 * Para uso real, use o servidor próprio (npm run dev).
 */
(function (root) {
  var DB_KEY = 'reforco-igor-db-v1';
  var SESSION_KEY = 'reforco-igor-session-v1';

  function emptyDb() {
    return {
      users: [],       // {id, name, email, passwordHash, salt, role, createdAt}
      requests: [],    // {id, code, student, guardian, email, whatsapp, subject, date, startMinutes, duration, price, status, userId, linked, createdAt}
      notices: [],     // {id, title, text, createdAt}
      messages: [],    // {id, requestId, authorRole, authorName, text, createdAt}
      materials: [],   // {id, title, text, link, createdAt}
      reviews: [],     // {id, requestId, stars, comment, createdAt}
      resets: []       // {code, email, expiresAt, used}
    };
  }

  function load() {
    try {
      var raw = localStorage.getItem(DB_KEY);
      if (!raw) return emptyDb();
      var db = JSON.parse(raw);
      var base = emptyDb();
      for (var k in base) if (db[k] === undefined) db[k] = base[k];
      return db;
    } catch (e) { return emptyDb(); }
  }

  function save(db) {
    try { localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch (e) { /* armazenamento cheio/bloqueado */ }
  }

  function uid() {
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function randomHex(bytes) {
    var arr = new Uint8Array(bytes);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(arr);
    } else {
      for (var i = 0; i < bytes; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    var out = '';
    for (var j = 0; j < arr.length; j++) out += ('0' + arr[j].toString(16)).slice(-2);
    return out;
  }

  function toHex(buf) {
    var b = new Uint8Array(buf);
    var out = '';
    for (var i = 0; i < b.length; i++) out += ('0' + b[i].toString(16)).slice(-2);
    return out;
  }

  async function hashPassword(password, salt) {
    var input = salt + '::' + password;
    try {
      if (typeof crypto !== 'undefined' && crypto.subtle) {
        var digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
        return toHex(digest);
      }
    } catch (e) { /* cai para o fallback */ }
    // Fallback simples (apenas para contextos sem crypto.subtle, ex.: HTTP não seguro).
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < input.length; i++) {
      h1 = Math.imul(h1 ^ input.charCodeAt(i), 16777619);
      h2 = Math.imul(h2 ^ input.charCodeAt(i), 31);
    }
    return 'fallback-' + (h1 >>> 0).toString(16) + '-' + (h2 >>> 0).toString(16);
  }

  function getSession() {
    try {
      var raw = localStorage.getItem(SESSION_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    try {
      var raw2 = sessionStorage.getItem(SESSION_KEY);
      if (raw2) return JSON.parse(raw2);
    } catch (e) {}
    return null;
  }

  function setSession(sess, persistent) {
    try {
      if (persistent) {
        localStorage.setItem(SESSION_KEY, JSON.stringify(sess));
        sessionStorage.removeItem(SESSION_KEY);
      } else {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(sess));
        localStorage.removeItem(SESSION_KEY);
      }
    } catch (e) {}
  }

  function clearSession() {
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
  }

  var api = {
    DB_KEY: DB_KEY,
    SESSION_KEY: SESSION_KEY,
    load: load,
    save: save,
    emptyDb: emptyDb,
    uid: uid,
    randomHex: randomHex,
    hashPassword: hashPassword,
    getSession: getSession,
    setSession: setSession,
    clearSession: clearSession
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ReforcoStorage = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
