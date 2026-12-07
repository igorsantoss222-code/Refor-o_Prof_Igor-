'use strict';
/* Reforço Prof. Igor — testes das regras de domínio.
 * Rode com: npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../js/domain.js');

// "hoje" fixo para os testes: 2027-01-04 (segunda-feira).
const NOW = new Date(2027, 0, 4, 10, 0, 0);

test('slot válido (segunda, 08:00, 60 min)', () => {
  const r = D.validateSlot({ date: '2027-01-04', startMinutes: 480, duration: 60, confirmedBookings: [], now: NOW });
  assert.equal(r.ok, true, r.errors.join('; '));
});

test('domingo bloqueado', () => {
  const r = D.validateSlot({ date: '2027-01-03', startMinutes: 480, duration: 60, confirmedBookings: [], now: NOW });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /Domingo/i.test(e)));
});

test('feriado bloqueado (01/01/2027)', () => {
  const r = D.validateSlot({ date: '2027-01-01', startMinutes: 480, duration: 60, confirmedBookings: [], now: NOW });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /Feriado/i.test(e)));
  assert.equal(D.isHoliday('2027-01-01'), true);
  assert.equal(D.isHoliday('2027-01-04'), false);
  assert.equal(D.HOLIDAYS.length, 13);
});

test('data passada bloqueada', () => {
  const r = D.validateSlot({ date: '2027-01-02', startMinutes: 480, duration: 60, confirmedBookings: [], now: NOW });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /passada/i.test(e)));
});

test('término após 16:00 bloqueado', () => {
  const r = D.validateSlot({ date: '2027-01-04', startMinutes: 900, duration: 90, confirmedBookings: [], now: NOW });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /16:00/.test(e)));
});

test('duração inválida (45 min)', () => {
  const r = D.validateSlot({ date: '2027-01-04', startMinutes: 480, duration: 45, confirmedBookings: [], now: NOW });
  assert.equal(r.ok, false);
});

test('início fora dos 30 minutos (08:15)', () => {
  const r = D.validateSlot({ date: '2027-01-04', startMinutes: 495, duration: 60, confirmedBookings: [], now: NOW });
  assert.equal(r.ok, false);
});

test('conflito com folga de 15 min: aula 08:00–09:00 bloqueia 09:00–09:14 e libera 09:15', () => {
  const confirmed = [{ startMinutes: 480, durationMinutes: 60 }];
  assert.equal(D.hasConflict(540, 60, confirmed), true); // 09:00, sem folga
  assert.equal(D.hasConflict(555, 60, confirmed), false); // 09:15, com folga de 15 min
  assert.equal(D.hasConflict(570, 60, confirmed), false); // 09:30 livre
});

test('folga de 15 min: início 09:15 (555) é livre após aula 08:00–09:00', () => {
  const confirmed = [{ startMinutes: 480, durationMinutes: 60 }];
  // 555 - 15 = 540; 540 < 540 é falso, então não há conflito.
  assert.equal(D.hasConflict(555, 60, confirmed), false);
  assert.equal(D.hasConflict(540, 60, confirmed), true);
  // E antes: aula terminando 07:45 não existe (fora do horário), mas uma aula
  // 09:30–10:30 bloqueia início 08:00 com duração 60 (término 09:00 + 15 = 09:15 < 09:30? não bloqueia).
  assert.equal(D.hasConflict(480, 60, [{ startMinutes: 570, durationMinutes: 60 }]), false);
  // Aula 09:15–10:15 bloqueia 08:00–09:00? Não: a folga é exatamente 15 min (09:00→09:15), permitida.
  assert.equal(D.hasConflict(480, 60, [{ startMinutes: 555, durationMinutes: 60 }]), false);
  // Já uma aula 09:10–10:10 deixa só 10 min de folga e bloqueia.
  assert.equal(D.hasConflict(480, 60, [{ startMinutes: 550, durationMinutes: 60 }]), true);
});

test('pedido pendente não bloqueia', () => {
  // hasConflict só recebe confirmadas; um pedido pendente nunca entra na lista.
  const confirmed = [];
  assert.equal(D.hasConflict(480, 60, confirmed), false);
  const r = D.validateSlot({ date: '2027-01-04', startMinutes: 480, duration: 60, confirmedBookings: confirmed, now: NOW });
  assert.equal(r.ok, true);
});

test('preço: 60min=R$45, 90min=R$67,50, 120min=R$90, 180min=R$135', () => {
  assert.equal(D.priceFor(60), 45);
  assert.equal(D.priceFor(90), 67.5);
  assert.equal(D.priceFor(120), 90);
  assert.equal(D.priceFor(180), 135);
  assert.equal(D.priceCentsFor(90), 6750);
  assert.equal(D.formatPrice(6750), 'R$ 67,50');
});

test('availableStarts respeita confirmadas e limite de 16:00', () => {
  const starts = D.availableStarts('2027-01-04', 60, [{ startMinutes: 480, durationMinutes: 60 }]);
  assert.ok(!starts.includes(480));
  assert.ok(!starts.includes(510)); // 08:30 cruza a folga
  assert.ok(!starts.includes(540)); // 09:00 sem folga
  assert.ok(starts.includes(570));  // 09:30 livre
  assert.ok(starts.includes(900));  // 15:00, termina 16:00
  assert.ok(!starts.includes(930)); // 15:30 terminaria 16:30
});

test('bloco PEDIDO-IGOR: build e parse (ida e volta)', () => {
  const pedido = {
    code: 'IGOR-2027-ABC123', student: 'Maria Silva', guardian: 'João Silva',
    email: 'joao@exemplo.com', whatsapp: '5531999999999', subject: 'Matemática',
    date: '2027-01-05', startMinutes: 480, duration: 90
  };
  const block = D.buildPedidoBlock(pedido);
  assert.ok(block.includes('--- PEDIDO-IGOR ---'));
  assert.ok(block.includes('--- FIM PEDIDO-IGOR ---'));
  const parsed = D.parsePedidoBlock('qualquer texto antes\n' + block + '\ntexto depois');
  assert.equal(parsed.ok, true, parsed.error || '');
  assert.equal(parsed.pedido.code, 'IGOR-2027-ABC123');
  assert.equal(parsed.pedido.student, 'Maria Silva');
  assert.equal(parsed.pedido.subject, 'Matemática');
  assert.equal(parsed.pedido.date, '2027-01-05');
  assert.equal(parsed.pedido.startMinutes, 480);
  assert.equal(parsed.pedido.duration, 90);
  assert.equal(parsed.pedido.price, 67.5);

  const summary = D.buildPedidoSummary(pedido);
  const parsed2 = D.parsePedidoBlock(summary);
  assert.equal(parsed2.ok, true);
  assert.equal(parsed2.pedido.email, 'joao@exemplo.com');
});

test('parsePedidoBlock rejeita texto sem bloco e código inválido', () => {
  assert.equal(D.parsePedidoBlock('sem bloco nenhum').ok, false);
  const bad = D.buildPedidoBlock({
    code: 'XXXX', student: 'A', guardian: 'B', email: 'a@b.com',
    subject: 'Matemática', date: '2027-01-05', startMinutes: 480, duration: 60
  });
  assert.equal(D.parsePedidoBlock(bad).ok, false);
});

test('matérias: exatamente as 7 solicitadas, sem Física', () => {
  assert.deepEqual(D.SUBJECTS, ['Português', 'Matemática', 'História', 'Geografia', 'Ciências', 'Biologia', 'Química']);
  assert.ok(!D.SUBJECTS.includes('Física'));
  assert.deepEqual(D.DURATIONS, [60, 90, 120, 180]);
});
