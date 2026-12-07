'use strict';
/**
 * Reforço Prof. Igor — regras de domínio (compartilhado entre navegador e servidor).
 * Ano 2027, segunda a sábado, 08:00–16:00, R$ 45/h.
 * Pode ser carregado no navegador via <script> (expõe window.ReforcoDomain)
 * ou no Node via require (module.exports).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ReforcoDomain = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function () {

  var PRICE_PER_HOUR = 45;
  var OPEN_MINUTES = 8 * 60;    // 08:00
  var CLOSE_MINUTES = 16 * 60;  // 16:00
  var GAP_MINUTES = 15;
  var YEAR = 2027;

  var SUBJECTS = ['Português', 'Matemática', 'História', 'Geografia', 'Ciências', 'Biologia', 'Química'];
  var DURATIONS = [60, 90, 120, 180];

  // Feriados 2027 bloqueados (exatamente esta lista).
  var HOLIDAYS = [
    '2027-01-01', '2027-02-08', '2027-02-09', '2027-03-26', '2027-04-21',
    '2027-05-01', '2027-06-03', '2027-09-07', '2027-10-12', '2027-11-02',
    '2027-11-15', '2027-11-20', '2027-12-25'
  ];

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function dateKey(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function parseDateKey(str) {
    if (typeof str !== 'string') return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
    if (!m) return null;
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
    return d;
  }

  function isHoliday(dateStr) {
    return HOLIDAYS.indexOf(dateStr) !== -1;
  }

  function isValidDate(dateStr, now) {
    if (typeof dateStr !== 'string') return false;
    var d = parseDateKey(dateStr);
    if (!d) return false;
    if (d.getFullYear() !== YEAR) return false;
    if (d.getDay() === 0) return false; // domingo
    if (isHoliday(dateStr)) return false;
    var ref = now ? new Date(now) : new Date();
    var today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
    if (d < today) return false; // data passada
    return true;
  }

  function priceFor(duration) {
    return (duration / 60) * PRICE_PER_HOUR;
  }

  function priceCentsFor(duration) {
    return Math.round(priceFor(duration) * 100);
  }

  function formatPrice(cents) {
    var v = (typeof cents === 'number' ? cents : priceCentsFor(cents)) / 100;
    return 'R$ ' + v.toFixed(2).replace('.', ',');
  }

  function formatMinutes(min) {
    return pad(Math.floor(min / 60)) + ':' + pad(min % 60);
  }

  function formatDateBR(dateStr) {
    var d = parseDateKey(dateStr);
    if (!d) return dateStr;
    return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear();
  }

  function weekdayName(dateStr) {
    var d = parseDateKey(dateStr);
    if (!d) return '';
    return ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'][d.getDay()];
  }

  /**
   * Conflito: só reservas CONFIRMADAS bloqueiam, com 15 min de folga antes e depois.
   * confirmedBookings: [{startMinutes, durationMinutes}] ou [{start, duration}] ou
   * [{start_minutes, duration_minutes}].
   */
  function bookingRange(b) {
    var s = b.startMinutes != null ? b.startMinutes : (b.start_minutes != null ? b.start_minutes : b.start);
    var dur = b.durationMinutes != null ? b.durationMinutes : (b.duration_minutes != null ? b.duration_minutes : b.duration);
    return { start: Number(s), end: Number(s) + Number(dur) };
  }

  function hasConflict(startMinutes, duration, confirmedBookings) {
    var start = Number(startMinutes);
    var end = start + Number(duration);
    var list = confirmedBookings || [];
    for (var i = 0; i < list.length; i++) {
      var r = bookingRange(list[i]);
      // Bloqueia se [start - 15, end + 15] cruza a aula existente.
      if (start - GAP_MINUTES < r.end && end + GAP_MINUTES > r.start) return true;
    }
    return false;
  }

  function validateSlot(opts) {
    var errors = [];
    var date = opts && opts.date;
    var startMinutes = opts && opts.startMinutes;
    var duration = opts && opts.duration;
    var confirmedBookings = (opts && opts.confirmedBookings) || [];
    var now = opts && opts.now;

    if (!date || typeof date !== 'string' || !parseDateKey(date)) {
      errors.push('Data inválida. Use o formato AAAA-MM-DD.');
    } else {
      var d = parseDateKey(date);
      if (d.getFullYear() !== YEAR) errors.push('Somente datas de 2027 são aceitas.');
      if (d.getDay() === 0) errors.push('Domingos não têm aula.');
      if (isHoliday(date)) errors.push('Feriado: não há aula nesta data.');
      var ref = now ? new Date(now) : new Date();
      var today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
      if (d < today) errors.push('Datas passadas não são aceitas.');
    }

    if (DURATIONS.indexOf(Number(duration)) === -1) {
      errors.push('Duração inválida. Escolha 60, 90, 120 ou 180 minutos.');
    }

    if (startMinutes == null || isNaN(Number(startMinutes)) || Number(startMinutes) % 30 !== 0) {
      errors.push('O horário de início deve ser em intervalos de 30 minutos.');
    } else {
      var s = Number(startMinutes);
      if (s < OPEN_MINUTES) errors.push('As aulas começam a partir das 08:00.');
      if (DURATIONS.indexOf(Number(duration)) !== -1 && s + Number(duration) > CLOSE_MINUTES) {
        errors.push('A aula deve terminar até as 16:00.');
      }
    }

    if (errors.length === 0 && hasConflict(Number(startMinutes), Number(duration), confirmedBookings)) {
      errors.push('Horário indisponível: conflita com uma aula confirmada (respeitando o intervalo de 15 minutos).');
    }

    return { ok: errors.length === 0, errors: errors };
  }

  function availableStarts(date, duration, confirmedBookings) {
    var out = [];
    if (DURATIONS.indexOf(Number(duration)) === -1) return out;
    for (var s = OPEN_MINUTES; s + Number(duration) <= CLOSE_MINUTES; s += 30) {
      if (!hasConflict(s, Number(duration), confirmedBookings || [])) out.push(s);
    }
    return out;
  }

  function makeCode() {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var out = '';
    var rnd = (typeof crypto !== 'undefined' && crypto.getRandomValues)
      ? crypto.getRandomValues(new Uint8Array(6))
      : null;
    for (var i = 0; i < 6; i++) {
      var idx = rnd ? rnd[i] % chars.length : Math.floor(Math.random() * chars.length);
      out += chars[idx];
    }
    return 'IGOR-2027-' + out;
  }

  function isValidCode(code) {
    return typeof code === 'string' && /^IGOR-2027-[A-Z0-9]{6}$/.test(code.trim().toUpperCase());
  }

  // ---- Bloco PEDIDO-IGOR ----
  function buildPedidoBlock(pedido) {
    var payload = {
      code: pedido.code,
      student: pedido.student || pedido.student_name,
      guardian: pedido.guardian || pedido.guardian_name,
      email: pedido.email,
      whatsapp: pedido.whatsapp || '',
      subject: pedido.subject,
      date: pedido.date,
      startMinutes: pedido.startMinutes != null ? pedido.startMinutes : pedido.start_minutes,
      duration: pedido.duration != null ? pedido.duration : pedido.duration_minutes,
      price: priceFor(pedido.duration != null ? pedido.duration : pedido.duration_minutes)
    };
    var json = JSON.stringify(payload);
    var b64;
    if (typeof Buffer !== 'undefined') {
      b64 = Buffer.from(json, 'utf8').toString('base64');
    } else if (typeof btoa !== 'undefined') {
      b64 = btoa(unescape(encodeURIComponent(json)));
    } else {
      b64 = json;
    }
    return '--- PEDIDO-IGOR ---\n' + b64 + '\n--- FIM PEDIDO-IGOR ---';
  }

  function buildPedidoSummary(pedido) {
    var start = pedido.startMinutes != null ? pedido.startMinutes : pedido.start_minutes;
    var dur = pedido.duration != null ? pedido.duration : pedido.duration_minutes;
    var lines = [
      'Pedido de matrícula — Reforço Prof. Igor',
      'Código: ' + pedido.code,
      'Aluno(a): ' + (pedido.student || pedido.student_name),
      'Responsável: ' + (pedido.guardian || pedido.guardian_name),
      'E-mail: ' + pedido.email,
      'WhatsApp: ' + (pedido.whatsapp || '—'),
      'Matéria: ' + pedido.subject,
      'Data: ' + formatDateBR(pedido.date) + ' (' + weekdayName(pedido.date) + ')',
      'Horário: ' + formatMinutes(start) + ' às ' + formatMinutes(start + dur) + ' (' + dur + ' min)',
      'Valor: ' + formatPrice(priceCentsFor(dur)),
      '',
      'Este pedido NÃO é uma reserva. A vaga só é garantida após a confirmação do professor.',
      '',
      buildPedidoBlock(pedido)
    ];
    return lines.join('\n');
  }

  function parsePedidoBlock(text) {
    if (typeof text !== 'string' || !text) return { ok: false, error: 'Texto vazio. Cole o resumo completo do pedido.' };
    var m = text.match(/---\s*PEDIDO-IGOR\s*---\s*([\s\S]*?)\s*---\s*FIM PEDIDO-IGOR\s*---/);
    if (!m) return { ok: false, error: 'Bloco PEDIDO-IGOR não encontrado. Cole o texto completo do resumo.' };
    var raw = m[1].trim();
    var jsonStr = raw;
    // Tentar base64 primeiro; se falhar, tratar como JSON puro.
    try {
      var decoded;
      if (typeof Buffer !== 'undefined') {
        decoded = Buffer.from(raw.replace(/\s+/g, ''), 'base64').toString('utf8');
      } else if (typeof atob !== 'undefined') {
        decoded = decodeURIComponent(escape(atob(raw.replace(/\s+/g, ''))));
      } else {
        decoded = raw;
      }
      if (decoded && decoded.trim().charAt(0) === '{') jsonStr = decoded;
    } catch (e) { jsonStr = raw; }
    var data;
    try {
      data = JSON.parse(jsonStr);
    } catch (e) {
      return { ok: false, error: 'Não foi possível ler o bloco do pedido. Verifique se o texto foi colado por inteiro.' };
    }
    var errors = [];
    if (!isValidCode(data.code)) errors.push('Código do pedido inválido.');
    if (!data.student || !String(data.student).trim()) errors.push('Nome do aluno ausente.');
    if (!data.guardian || !String(data.guardian).trim()) errors.push('Nome do responsável ausente.');
    if (!data.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(data.email))) errors.push('E-mail inválido.');
    if (SUBJECTS.indexOf(data.subject) === -1) errors.push('Matéria inválida.');
    if (!parseDateKey(data.date)) errors.push('Data inválida.');
    if (DURATIONS.indexOf(Number(data.duration)) === -1) errors.push('Duração inválida.');
    if (data.startMinutes == null || isNaN(Number(data.startMinutes)) || Number(data.startMinutes) % 30 !== 0) {
      errors.push('Horário de início inválido.');
    }
    if (errors.length) return { ok: false, error: errors.join(' ') };
    return {
      ok: true,
      pedido: {
        code: String(data.code).trim().toUpperCase(),
        student: String(data.student).trim(),
        guardian: String(data.guardian).trim(),
        email: String(data.email).trim().toLowerCase(),
        whatsapp: data.whatsapp ? String(data.whatsapp).replace(/\D/g, '') : '',
        subject: data.subject,
        date: data.date,
        startMinutes: Number(data.startMinutes),
        duration: Number(data.duration),
        price: priceFor(Number(data.duration))
      }
    };
  }

  return {
    PRICE_PER_HOUR: PRICE_PER_HOUR,
    OPEN_MINUTES: OPEN_MINUTES,
    CLOSE_MINUTES: CLOSE_MINUTES,
    GAP_MINUTES: GAP_MINUTES,
    YEAR: YEAR,
    SUBJECTS: SUBJECTS,
    DURATIONS: DURATIONS,
    HOLIDAYS: HOLIDAYS,
    priceFor: priceFor,
    priceCentsFor: priceCentsFor,
    formatPrice: formatPrice,
    formatMinutes: formatMinutes,
    formatDateBR: formatDateBR,
    weekdayName: weekdayName,
    parseDateKey: parseDateKey,
    dateKey: dateKey,
    isHoliday: isHoliday,
    isValidDate: isValidDate,
    hasConflict: hasConflict,
    validateSlot: validateSlot,
    availableStarts: availableStarts,
    makeCode: makeCode,
    isValidCode: isValidCode,
    buildPedidoBlock: buildPedidoBlock,
    buildPedidoSummary: buildPedidoSummary,
    parsePedidoBlock: parsePedidoBlock
  };
});
