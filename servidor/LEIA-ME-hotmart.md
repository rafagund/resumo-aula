# Venda na Hotmart com acesso automático ao Everfinger

Como funciona: o aluno compra na Hotmart → a Hotmart avisa o servidor (Webhook) → o servidor cria a conta dele no Firebase e o Firebase manda um e-mail "crie sua senha". Se ele cancelar, pedir reembolso ou der chargeback, a conta é desativada e o app volta para a tela de login.

O servidor é o arquivo `hotmart-worker.js`, rodando grátis na Cloudflare (onde já está o DNS do noteyou.com.br). Não precisa de plano pago no Firebase nem de conta nova.

## 1. Pegar a chave do Firebase (2 min)
1. Abra console.firebase.google.com → projeto **SEMPRE DEDO**.
2. Engrenagem ⚙ → **Configurações do projeto** → aba **Contas de serviço**.
3. Clique em **Gerar nova chave privada** → **Gerar chave**. Baixa um arquivo `.json`.
4. Guarde esse arquivo: ele dá acesso de administrador às contas. Não mande para ninguém.

## 2. Ajustar o e-mail que o aluno recebe (3 min)
1. Firebase → **Authentication** → aba **Modelos** (Templates) → **Redefinição de senha**.
2. Lápis para editar. Idioma: português. Nome do remetente: `Everfinger`.
3. Assunto: `Seu acesso ao Everfinger: crie sua senha`.
4. Texto sugerido: "Olá! Use o link abaixo para criar ou trocar sua senha do Everfinger. Depois entre em noteyou.com.br/violao com este e-mail."
   (O mesmo e-mail serve para o "Esqueci minha senha".)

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

## Níveis (opcional)
O app tem "Seu nível" em Trilhas. Sem nada configurado, o aluno escolhe. Se cada nível for uma oferta diferente na Hotmart, crie a variável `NIVEIS` no Worker, por exemplo:
`{"codigoOfertaIniciante":0,"codigoOfertaIntermediario":1,"codigoOfertaAvancado":2,"codigoOfertaProfessor":3}`
(0 Iniciante, 1 Intermediário, 2 Avançado, 3 Professor). Pode usar o ID do produto no lugar do código da oferta. Aí o nível vem da compra e o aluno não troca.
Hoje o nível só destaca a trilha do aluno; não bloqueia conteúdo dos outros níveis.

## Se algo falhar
Worker → **Logs** (Observabilidade) mostra cada aviso da Hotmart. Quando o servidor dá erro, a Hotmart tenta de novo sozinha. Em último caso, crie o aluno à mão como antes.
