# Deploy — Render (hospedagem escolhida)

Escolhi o **Render** para o uso real, porque é o equilíbrio entre preço
previsível, simplicidade e disco persistente para o SQLite. Não é o mais
barato absoluto, e não é o estático gratuito, mas é o que não dá surpresa
na fatura e não exige administrar servidor.

## Por que não as outras

- **Vercel / Netlify / GitHub Pages (estático):** só servem arquivos.
  Não rodam o servidor SQLite, então as reservas não seriam
  compartilhadas entre o seu celular e o do responsável. Servem só
  para demonstração, no modo local.
- **Railway:** deploy muito fácil e plano a partir de US$ 5/mês, mas a
  cobrança é por uso, por segundo, e a fatura varia com o tráfego.
  Para um app de professor, preço fixo é melhor.
- **Fly.io:** mais barato (a partir de cerca de US$ 2 a US$ 4/mês),
  mas a configuração é por linha de comando e volume, mais trabalhosa
  para manter depois.
- **VPS (Hostinger, DigitalOcean e outros):** dá controle total, mas
  você passaria a administrar sistema, Nginx e certificado HTTPS.

## Custo aproximado

- Serviço web Starter, sempre ligado: US$ 7/mês.
- Disco persistente de 1 GB: US$ 0,25/mês.
- Total: cerca de US$ 7,25/mês, cobrado em dólar no cartão.
  O valor em reais varia com o câmbio e o IOF do dia. Confira a
  página de preços do Render antes de confirmar.
- O plano gratuito do Render não serve para o uso real: ele dorme
  após 15 minutos sem acesso e não tem disco persistente.

## Passo a passo

1. Crie uma conta no Render e um repositório no GitHub com este projeto.
   Não suba o arquivo `.env` para o GitHub. O `.gitignore` já o exclui.
2. No Render, crie um **Blueprint** e aponte para o repositório.
   O arquivo `render.yaml` já define o serviço e o disco.
3. Quando o Render pedir, defina a variável de ambiente
   `TEACHER_SETUP_CODE` com o código forte que já foi gerado para
   você (está no `.env` que te enviei, não está no zip).
   O `DB_PATH` já vem como `/data/reforco.db` no `render.yaml`.
4. Aguarde o deploy e abra a URL que o Render gerar, por exemplo
   `https://reforco-prof-igor.onrender.com`.
5. Na tela inicial, aba **Sou o professor**, crie a sua conta
   informando o código. Só o primeiro professor é aceito.
6. Copie o link público do app (`?pedido=1`) na aba Divulgar e
   envie para os responsáveis.

## Depois de no ar

- **Backup do banco:** no painel do Render, o disco fica em
  `/data/reforco.db`. Faça cópia regular desse arquivo e guarde
  fora do Render. Sem backup, se o disco for apagado, os cadastros
  e as reservas se perdem.
- **Domínio próprio:** é opcional. Dá para usar a URL do Render
  e, depois, apontar um domínio seu para ela no painel do Render.
  O HTTPS já vem incluído.
- **Atualizações:** cada push para o GitHub redeploya o app.
  O banco no disco não é apagado no redeploy.
- **Não use o modo estático** (Vercel/Netlify/GitHub Pages) para
  o uso real com os responsáveis, porque lá não há servidor
  compartilhado.
