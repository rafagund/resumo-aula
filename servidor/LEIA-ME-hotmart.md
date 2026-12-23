# Venda na Hotmart com acesso automático ao Everfinger

Como funciona: o aluno compra na Hotmart → a Hotmart avisa o servidor (Webhook) → o servidor cria a conta dele no Firebase e o Firebase manda um e-mail "crie sua senha". Se ele cancelar, pedir reembolso ou der chargeback, a conta é desativada e o app volta para a tela de login.

O servidor é o arquivo `hotmart-worker.js`, rodando grátis na Cloudflare (onde já estão os seus domínios). Não precisa de plano pago no Firebase nem de conta nova.

## 1. Pegar a chave do Firebase (2 min)
1. Abra console.firebase.google.com → projeto **SEMPRE DEDO**.
2. Engrenagem ⚙ → **Configurações do projeto** → aba **Contas de serviço**.
3. Clique em **Gerar nova chave privada** → **Gerar chave**. Baixa um arquivo `.json`.
4. Guarde esse arquivo: ele dá acesso de administrador às contas. Não mande para ninguém.

## 2. Ajustar o e-mail que o aluno recebe (3 min)
1. Firebase → **Authentication** → aba **Modelos** (Templates) → **Redefinição de senha**.
2. Lápis para editar. Idioma: português. Nome do remetente: `Everfinger`.
3. Assunto: `Seu acesso ao Everfinger: crie sua senha`.
4. Texto sugerido: "Olá! Use o link abaixo para criar ou trocar sua senha do Everfinger. Depois entre em everfinger.com.br/app com este e-mail."
   (O mesmo e-mail serve para o "Esqueci minha senha".)
   Se o Firebase disser que "as atualizações de modelos de e-mail estão indisponíveis" (acontece em projetos novos no plano grátis), pule este item: o servidor já pede o e-mail padrão do Firebase em português. Só confira em ⚙ **Configurações do projeto** → **Geral** que o **Nome público** é `Everfinger`, porque é esse nome que aparece no e-mail.

## 3. Criar o servidor na Cloudflare (5 min)
1. dash.cloudflare.com → **Workers e Pages** → **Criar** → **Criar Worker**.
2. Nome: `everfinger-hotmart` → **Implantar** (Deploy).
3. **Editar código** → apague tudo → cole o conteúdo de `hotmart-worker.js` → **Implantar**.
4. Volte ao Worker → **Configurações** → **Variáveis e segredos** → adicione:
   - `FIREBASE_SA` (tipo Segredo): cole o conteúdo inteiro do `.json` do passo 1.
   - `FIREBASE_API_KEY` (Texto): `AIzaSyCBU6eeAyDri59c18ah2VB11V1NNh-U-jw`
   - `HOTTOK` (Segredo): fica para o passo 4.
5. Copie o endereço do Worker, algo como `https://everfinger-hotmart.SEU-NOME.workers.dev`. Abrindo no navegador deve aparecer "Everfinger webhook ativo."

## 4. Ligar a Hotmart (5 min)
1. Hotmart → **Ferramentas** → **Ver todas** → **Webhook (API e notificações)**.
2. Copie o **hottok** que aparece nessa tela e cole no segredo `HOTTOK` do Worker (passo 3.4).
3. **Cadastrar Webhook**: nome `Everfinger`, URL = endereço do Worker, versão **2.0.0**, produto = **só o Everfinger** (não marque o seu outro produto).
4. Eventos: Compra aprovada, Compra completa, Compra cancelada, Compra reembolsada, Chargeback, Pedido de reembolso, Cancelamento de assinatura.
5. Salve e use **Enviar teste**. O teste usa um e-mail falso e o servidor responde "teste da Hotmart recebido" sem criar conta.

## 5. Testar de verdade
Faça uma compra com um cupom de 100% (ou o menor preço) com outro e-mail seu. Em 1 minuto chega o e-mail "crie sua senha", e o aluno aparece em Firebase → Authentication → Usuários. Reembolse e confira que ele fica **Desativado**.

## Níveis (planos mensais)
Plano do aluno por nível, R$ 10 a mais a cada nível:

| Nível | Preço | Número em NIVEIS |
|---|---|---|
| Iniciante | R$ 47/mês | 0 |
| Intermediário | R$ 57/mês | 1 |
| Avançado | R$ 67/mês | 2 |
| Professor (opcional) | a definir | 3 |

1. Na Hotmart, no produto Everfinger (assinatura mensal), crie uma **oferta** para cada nível com esses preços. Cada oferta tem um **código** (aparece no link de checkout, depois de `off=`).
2. No Worker, crie a variável `NIVEIS` (Texto) com os códigos, por exemplo:
   `{"abc123":0,"def456":1,"ghi789":2}`
3. Pronto: quem compra recebe o nível da oferta. Se trocar de plano, vale o da compra mais recente. Cada renovação mensal aprovada mantém o acesso; cancelamento da assinatura desativa a conta.
4. Os botões da página de vendas apontam para o link de cada oferta.

Sem `NIVEIS`, o aluno escolhe o nível sozinho em Trilhas.

## Se algo falhar
Worker → **Logs** (Observabilidade) mostra cada aviso da Hotmart. Quando o servidor dá erro, a Hotmart tenta de novo sozinha. Em último caso, crie o aluno à mão como antes.

## 6. E-mail de senha com o domínio everfinger.com.br (Resend)
O e-mail padrão do Firebase sai em inglês, de `noreply@everfinger-2674a.firebaseapp.com`, e o Gmail costuma mandar para o spam. Com o Resend (grátis até 3.000 e-mails por mês) ele sai de `acesso@everfinger.com.br`, em português, com o nome Everfinger.
1. Crie a conta em resend.com.
2. **Domains** → **Add Domain** → `everfinger.com.br` (região: São Paulo, se aparecer).
3. Clique em **Auto configure** (Cloudflare) ou copie os registros DNS para Cloudflare → everfinger.com.br → **DNS** → **Records**, com a nuvem cinza (DNS only). Espere ficar **Verified**.
4. **API Keys** → **Create API Key** (permissão *Sending access*) → copie a chave (começa com `re_`).
5. No Worker → Settings → **+ Add variable**: `RESEND_KEY`, valor = a chave, **Secret**.
6. **Edit code** → cole a versão nova do `hotmart-worker.js` → **Deploy**.
7. Teste: no app, "Esqueci minha senha" com o seu e-mail (depois que o site estiver atualizado), ou uma compra teste.
