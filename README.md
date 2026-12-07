# Reforço Prof. Igor

PWA independente em português brasileiro. HTML, CSS e JavaScript nativos.
Servidor próprio opcional em Node.js 22.13+ e SQLite (`node:sqlite`), sem SDK,
serviço de autenticação ou banco de dados proprietário. **Nenhuma dependência npm externa.**

Aulas de reforço em Português, Matemática, História, Geografia, Ciências, Biologia
e Química (7 matérias, sem Física). R$ 45/hora. Ano 2027, segunda a sábado,
08:00 às 16:00.

## 1. Configuração e execução

1. Instale Node.js 22.13 ou superior (preferencialmente a versão LTS atual).
2. Edite `js/config.js`: preencha `whatsapp` com DDI + DDD + número, apenas dígitos
   (exemplo: `5531999999999`). Sem número configurado, o botão WhatsApp informa
   o problema; copiar continua funcionando.
3. Na pasta do projeto, execute `npm install`.
4. Copie `.env.example` para `.env` e defina `TEACHER_SETUP_CODE` como uma senha
   exclusiva, longa e aleatória. Não compartilhe essa senha com os responsáveis.
   Não envie `.env` ao Git.
5. Execute `npm run dev` e acesse `http://localhost:5173`. Em Criação de conta,
   marque **Sou o professor** e informe o código. Apenas o primeiro administrador
   é aceito. Crie os acessos de responsável sem marcar essa opção.
6. Execute `npm test` para testar regras de domínio e integração do servidor.
   `npm run build` gera a versão estática em `dist/`. `npm run preview` serve
   essa pasta no modo local.

O navegador precisa de um contexto seguro para a instalação, o service worker e
a criptografia (HTTPS ou localhost). Abrir `index.html` diretamente com `file://`
não é suportado.

## 2. Dois modos, com limites explícitos

**Servidor próprio (recomendado para uso real):** `npm run dev` ou `npm start`.
O navegador detecta `/api/health` e usa o servidor para cadastros, sessões,
pedidos, reservas, avisos, mensagens, avaliações e materiais. As confirmações
são transações SQLite `BEGIN IMMEDIATE`: somente uma confirmação conflitante
consegue ser salva. A regra de 15 minutos é verificada novamente no servidor.
Senhas são derivadas com scrypt e salt aleatório; tokens de sessão são aleatórios
e seus hashes ficam no SQLite. A sessão persistente dura até 90 dias; a não
persistente dura um dia no servidor e fica na sessão do navegador. O professor
vê alertas dentro do painel, com atualização automática a cada 15 segundos
enquanto o painel está aberto (sem interromper formulários). Não há push do
sistema operacional. A API fica indisponível offline; o aplicativo não troca
silenciosamente para dados locais após já detectar o servidor.

**Estático/local:** `npm run build` e publique `dist/` ou use `npm run preview`.
LocalStorage contém `reforco-igor-db-v1` (inclui pedidos, cadastros e hashes/salts
das senhas) e `reforco-igor-session-v1` (sessão persistente ou SessionStorage).
Não existe sincronização entre dispositivos, segurança multiusuário efetiva nem
reserva global. O acesso de professor é apenas um controle de interface local e
não uma barreira de segurança contra quem tem acesso ao navegador. Os dados não
devem ser usados como sistema de produção para dados de menores. A exclusão dos
dados do navegador apaga os registros. O acesso público gera apenas o pedido;
não grava um pedido em outro dispositivo. A disponibilidade exibida neste modo
considera apenas os dados existentes neste navegador. Para forçar modo local,
altere `CONFIG.mode` para `local`. Não altere o modo durante a operação com
dados reais; as bases são distintas.

**Recuperação de senha:** nas duas abas de login há "Esqueci minha senha".
Como não há envio de e-mail, o sistema gera um código de recuperação de uso
único, válido por 48 horas, que aparece na tela para o próprio usuário. O usuário
informa o código e a nova senha na mesma tela. Em produção, o professor pode
comunicar o código ao responsável por outro meio. Não há verificação de e-mail
nem recuperação automática por e-mail.

## 3. Fluxo de matrícula

- Professor: aba Divulgar → copiar link público (`?pedido=1`).
- Responsável: escolher dia, duração, horário, informar dados, gerar resumo;
  copiar ou enviar pelo WhatsApp. O resumo contém o código e o bloco
  `PEDIDO-IGOR`, necessário para importação. Não é enviado automaticamente
  nem é uma reserva.
- Professor: aba Matrículas → Importar pedido → colar o texto completo →
  confirmar. O servidor revalida conflitos, feriados e intervalo. Pedidos
  pendentes não bloqueiam horários; cancelamentos liberam. O professor pode
  reativar com nova validação ou excluir.
- Responsável: no mesmo app publicado, criar conta com o e-mail do pedido →
  Minhas aulas → Vincular pedido → inserir o código. O código é de uso único
  e deve ser tratado como confidencial. Sem conta, a confirmação só pode ser
  comunicada pelo professor. Depois de vincular, aparecem aulas, mensagens e
  materiais na área autenticada. No modo local, isso só funciona quando ambos
  usam o mesmo navegador com a mesma base.
- Responsáveis já cadastrados podem pedir aulas diretamente no app. O pedido
  também depende de confirmação do professor.
- Após o horário de término de uma aula confirmada, o responsável pode avaliar
  de 1 a 5 estrelas. Materiais têm texto e link complementar; não há upload de
  arquivos. A receita prevista e as horas são calculadas sobre reservas
  confirmadas, não pagamentos recebidos. Não há processamento de pagamentos.

## 4. Regras fixas

Ano de 2027, segunda a sábado, 08:00–16:00. Inícios a cada 30 minutos; aulas de
60, 90, 120 e 180 minutos; intervalo mínimo de 15 minutos entre aulas; término
até 16:00. R$ 45/h. Feriados exatamente conforme especificação em `js/domain.js`
(2027-01-01, 2027-02-08, 2027-02-09, 2027-03-26, 2027-04-21, 2027-05-01,
2027-06-03, 2027-09-07, 2027-10-12, 2027-11-02, 2027-11-15, 2027-11-20,
2027-12-25). Domingos e datas passadas bloqueadas. Somente as sete matérias
solicitadas.

## 5. Publicação

**Vercel / Netlify / GitHub Pages:** hospedagem estática independente. Use
`npm run build`, diretório `dist`, sem backend. `vercel.json` e `netlify.toml`
estão incluídos. Para GitHub Pages, publique o conteúdo de `dist` por meio de
GitHub Actions ou branch de publicação (a pasta contém `.nojekyll`). O PWA usa
caminhos relativos, inclusive para subdiretórios. Esses destinos estáticos não
fornecem o SQLite persistente deste projeto. Não anuncie reservas compartilhadas
nesse modo.

**Uso real multiaparelho:** execute o servidor Node em hospedagem com processo
persistente, disco persistente para `DB_PATH`, HTTPS e domínio público,
preferencialmente com proxy reverso para TLS. Sirva frontend e API na mesma
origem. Configure variáveis de ambiente no servidor e faça backups consistentes
do SQLite. Não publique o banco nem `.env`. Em Vercel/Netlify, a versão estática
funciona, mas este servidor SQLite não foi adaptado a funções serverless ou
armazenamento efêmero. GitHub Pages não executa backend. Não há link público
criado pelo projeto até que seja hospedado.

## 6. Instalação PWA

Botão Instalar o app mostra instruções para Chrome, Samsung Internet, Firefox e
Safari iOS. O manifesto tem ícones 180, 192 e 512 px e preferência por tela
cheia/standalone. A interface também funciona como site em navegadores modernos.
Suporte à instalação e ausência das barras dependem do sistema e navegador. Em
navegadores internos de WhatsApp, Instagram e Facebook, abra externamente antes
de instalar. O service worker guarda os arquivos da interface, não respostas
privadas de API.

## 7. Antes de usar dados reais

Configure HTTPS, código de administrador forte, backups, política de privacidade
e consentimento/informação apropriada aos responsáveis. A proteção de dados de
crianças e adolescentes exige atenção especial à LGPD. Esta entrega não inclui
verificação de e-mail, recuperação automática de senha, auditoria externa de
segurança, política jurídica pronta, upload de anexos nem notificações push.
Faça teste de aceitação com dispositivos reais. O professor deve validar a
identidade do responsável e tratar o código de vinculação como segredo. Em caso
de necessidade, procure suporte técnico para manutenção do servidor e proteção
de dados.

## Arquivos

`index.html`, `css/style.css`, `js/app.js`, `js/config.js`, `js/domain.js`,
`js/storage.js`, `assets/manifest.webmanifest`, ícones, `sw.js`,
`server/index.js`, `scripts/build.js`, `scripts/preview.js`,
`tests/domain.test.js`, `package.json`, `.env.example`, `README.md`,
`.gitignore`, `vercel.json`, `netlify.toml`.

## API (modo servidor)

Todas as respostas são JSON; erros vêm como `{error: "mensagem em pt-BR"}`.

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/health` | Saúde do servidor |
| POST | `/api/auth/register` | Cadastro (professor com `teacherCode`, responsável sem) |
| POST | `/api/auth/login` | Login |
| POST | `/api/auth/logout` | Logout |
| GET | `/api/me` | Usuário da sessão |
| POST | `/api/auth/forgot` | Gera código de recuperação (48h, uso único) |
| POST | `/api/auth/reset` | Redefine a senha com o código |
| GET | `/api/availability?date&duration` | Horários livres |
| POST | `/api/requests` | Criar pedido (logado ou público) |
| POST | `/api/requests/import` | Importar PEDIDO-IGOR (professor) |
| GET | `/api/requests` | Listar (professor: todos; responsável: vinculados + seu e-mail) |
| POST | `/api/requests/link` | Vincular pedido pelo código (uso único) |
| POST | `/api/requests/:id/confirm` | Confirmar (professor, transação) |
| POST | `/api/requests/:id/cancel` | Cancelar (professor) |
| POST | `/api/requests/:id/reactivate` | Reativar (professor, revalida) |
| POST | `/api/requests/:id/delete` | Excluir (professor) |
| GET/POST | `/api/notices` | Avisos |
| GET/POST | `/api/materials` | Materiais (título, texto, link) |
| GET/POST | `/api/messages?requestId=` | Mensagens por aula |
| GET/POST | `/api/reviews` | Avaliações (1–5, após o término) |
| GET | `/api/teacher/summary` | Resumo do professor |
