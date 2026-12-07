'use strict';
/* Reforço Prof. Igor — configuração do app.
 *
 * whatsapp: preencha com DDI + DDD + número, apenas dígitos.
 * Exemplo (Brasil): '5531999999999' (55 = Brasil, 31 = DDD, número).
 * Sem número configurado, o botão WhatsApp informa o problema e
 * o botão Copiar continua funcionando normalmente.
 *
 * mode: 'auto' | 'server' | 'local'
 *  - 'auto': tenta GET /api/health; se responder, usa o servidor;
 *    senão, usa o modo local (navegador). Depois de detectar o
 *    servidor, o app NÃO troca silenciosamente para local se a API
 *    cair: mostra aviso de offline.
 *  - 'server': exige o servidor; sem ele, mostra erro.
 *  - 'local': nunca tenta o servidor; usa só o navegador.
 */
var CONFIG = {
  mode: 'auto',
  whatsapp: '5535998118275'
};
if (typeof window !== 'undefined') window.CONFIG = CONFIG;
if (typeof module !== 'undefined' && module.exports) module.exports = CONFIG;
