/*
 * Everfinger · recebe o Webhook da Hotmart e libera ou bloqueia o acesso do aluno no Firebase.
 * Roda como um Cloudflare Worker (grátis). Cole este arquivo inteiro no editor do Worker.
 *
 * Compra aprovada  -> cria a conta (ou reativa) e manda o e-mail "crie sua senha".
 * Reembolso, pedido de reembolso, chargeback, compra cancelada -> desativa a conta (o app volta para a tela de login).
 * Cancelamento da assinatura -> o aluno usa até o fim do período pago (claim "ate"); depois o app pede para renovar.
 *
 * Variáveis do Worker (Settings > Variables and Secrets):
 *   HOTTOK            (segredo) o código hottok da tela de Webhook da Hotmart
 *   FIREBASE_SA       (segredo) o conteúdo inteiro do arquivo .json da conta de serviço do Firebase
 *   FIREBASE_API_KEY  (texto)   a chave pública do app: AIzaSyCBU6eeAyDri59c18ah2VB11V1NNh-U-jw
 *   PRODUTOS          (texto, opcional) IDs dos produtos Hotmart do Everfinger, separados por vírgula.
 *                     Vazio = aceita qualquer produto que o Webhook enviar.
 *   NIVEIS            (texto, opcional) liga uma oferta ou produto a um nível, por exemplo
 *                     {"abc123":0,"def456":1,"ghi789":2,"prof01":3}
 *                     0 Iniciante, 1 Intermediário, 2 Avançado, 3 Professor (vê tudo).
 *   RESEND_KEY        (segredo, opcional) chave do Resend: o e-mail de senha sai de acesso@everfinger.com.br, em português.
 *                     Sem ela, usa o e-mail padrão do Firebase.
 *   EMAIL_DE          (texto, opcional) remetente, padrão: Everfinger <acesso@everfinger.com.br>
 *
 * Rota /senha: o "Esqueci minha senha" do app chama POST /senha {"email"} e recebe o mesmo e-mail.
 */

const LIBERA = new Set(['PURCHASE_APPROVED', 'PURCHASE_COMPLETE']);
const BLOQUEIA = new Set(['PURCHASE_CANCELED', 'PURCHASE_REFUNDED', 'PURCHASE_CHARGEBACK', 'PURCHASE_PROTEST']);
// Cancelar a assinatura só para as próximas cobranças: o aluno usa até o fim do período pago (claim "ate").
const CANCELA = 'SUBSCRIPTION_CANCELLATION';
const DIA = 86400000;
const IT = 'https://identitytoolkit.googleapis.com/v1/';

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/senha') return esqueciSenha(req, env);
    if (req.method === 'GET') return new Response('Everfinger webhook ativo.');
    if (req.method !== 'POST') return new Response('Método não aceito', { status: 405 });

    let ev;
    try { ev = await req.json(); } catch (e) { return new Response('JSON inválido', { status: 400 }); }

    const hottok = req.headers.get('x-hotmart-hottok') || ev.hottok || '';
    if (!env.HOTTOK || hottok !== env.HOTTOK) return new Response('hottok inválido', { status: 401 });

    const nome = ev.event || '';
    const d = ev.data || {};
    const email = String((d.buyer && d.buyer.email) || (d.subscriber && d.subscriber.email) || (d.user && d.user.email) || '').trim().toLowerCase();
    const produto = String((d.product && d.product.id) || '');
    const oferta = String((d.purchase && d.purchase.offer && d.purchase.offer.code) || (d.offer && d.offer.code) || '');

    if (!LIBERA.has(nome) && !BLOQUEIA.has(nome) && nome !== CANCELA) return ok('ignorado: ' + nome);
    if (!email) return ok('sem e-mail');
    if (/@example\.(com|org)$/.test(email)) return ok('teste da Hotmart recebido: ' + nome);
    const lista = String(env.PRODUTOS || '').split(',').map(s => s.trim()).filter(Boolean);
    if (lista.length && produto && !lista.includes(produto)) return ok('outro produto: ' + produto);

    try {
      const sa = JSON.parse(env.FIREBASE_SA);
      const fb = await firebase(sa);
      const user = await fb.buscar(email);

      if (BLOQUEIA.has(nome)) {
        if (user && !user.disabled) await fb.atualizar({ localId: user.localId, disableUser: true });
        return ok('bloqueado: ' + email);
      }

      if (nome === CANCELA) {
        if (!user) return ok('cancelamento sem conta: ' + email);
        // conta já bloqueada (reembolso, chargeback) continua bloqueada
        if (user.disabled) return ok('cancelamento: conta já bloqueada: ' + email);
        const fim = fimDoPeriodo(d);
        let at = {};
        try { at = JSON.parse(user.customAttributes || '{}'); } catch (e) {}
        at.ate = fim.ate;
        await fb.atualizar({ localId: user.localId, customAttributes: JSON.stringify(at) });
        return ok('cancelamento: ' + email + ' usa até ' + new Date(fim.ate).toISOString().slice(0, 10) + ' (' + fim.pelo + ')');
      }

      let niveis = {};
      try { niveis = JSON.parse(String(env.NIVEIS || '{}').replace(/[\u201c\u201d\u201e\u2033]/g, '"')); } catch (e) {}
      let nivel = oferta in niveis ? niveis[oferta] : produto in niveis ? niveis[produto] : null;
      // Compra com cupom chega com outro código de oferta: descobre o nível pelo nome do plano.
      let pelo = 'oferta';
      if (nivel == null) {
        const nomes = [d.subscription && d.subscription.plan && d.subscription.plan.name, d.purchase && d.purchase.offer && d.purchase.offer.description];
        for (const t of nomes) { const n = nivelPeloNome(t); if (n != null) { nivel = n; pelo = 'plano "' + t + '"'; break; } }
      }
      // Sem nível conhecido: libera só o Iniciante (nunca tudo) e avisa na resposta do webhook.
      const aviso = nivel == null ? ' · ATENÇÃO: oferta "' + oferta + '" sem nível, liberado como Iniciante' : pelo === 'oferta' ? '' : ' (pelo ' + pelo + ')';
      if (nivel == null) nivel = 0;
      nivel = +nivel;
      const nomeAluno = (d.buyer && d.buyer.name) || '';

      if (!user) {
        const novo = await fb.criar({ email, password: senhaAleatoria(), displayName: nomeAluno || undefined, emailVerified: true });
        await fb.atualizar({ localId: novo.localId, customAttributes: JSON.stringify({ nivel }) });
        await enviarEmailSenha(env, email, fb, nomeAluno, true);
        return ok('criado: ' + email + ' · nível ' + nivel + aviso);
      }

      const mud = { localId: user.localId };
      if (user.disabled) mud.disableUser = false;
      {
        let at = {};
        try { at = JSON.parse(user.customAttributes || '{}'); } catch (e) {}
        // a compra mais recente manda: troca de plano para cima ou para baixo muda o nível
        let muda = at.nivel !== nivel;
        at.nivel = nivel;
        // compra nova ou assinatura de novo: tira a data de fim de um cancelamento anterior
        if (nome === 'PURCHASE_APPROVED' && at.ate != null) { delete at.ate; muda = true; }
        if (muda) mud.customAttributes = JSON.stringify(at);
      }
      if (Object.keys(mud).length > 1) await fb.atualizar(mud);
      // reativada, ou conta que nunca entrou no app (ex.: o envio do e-mail falhou numa tentativa anterior)
      if (user.disabled || (!user.lastLoginAt && nome === 'PURCHASE_APPROVED')) await enviarEmailSenha(env, email, fb, nomeAluno, true);
      return ok('liberado: ' + email + ' · nível ' + nivel + aviso);
    } catch (e) {
      // 500 faz a Hotmart tentar de novo mais tarde.
      return new Response('erro: ' + e.message, { status: 500 });
    }
  },
};

// Fim do período pago: a próxima cobrança que não vai acontecer. Sem data usável, conta a partir do cancelamento
// (ou de hoje) um mês, ou um ano se o plano for anual. Nunca bloqueia na hora e nunca deixa aberto para sempre.
function data(v) {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' || /^\d+$/.test(String(v)) ? +v : Date.parse(v);
  if (!isFinite(n)) return null;
  return n < 1e11 ? n * 1000 : n;
}
function fimDoPeriodo(d) {
  const s = d.subscription || {};
  const agora = Date.now();
  const prox = data(d.date_next_charge) || data(s.date_next_charge) || data(s.next_charge_date);
  if (prox && prox > agora - 400 * DIA && prox < agora + 400 * DIA) return { ate: prox, pelo: 'próxima cobrança' };
  const plano = [s.plan && s.plan.name, d.plan && d.plan.name, d.purchase && d.purchase.offer && d.purchase.offer.description].join(' ').toLowerCase();
  const anual = /anual|annual/.test(plano);
  const base = data(d.cancellation_date) || data(s.cancellation_date) || agora;
  return { ate: Math.max(base, agora) + (anual ? 366 : 31) * DIA, pelo: 'sem data da Hotmart, ' + (anual ? '1 ano' : '1 mês') };
}

function nivelPeloNome(t) {
  const n = String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/professor/.test(n)) return 3;
  if (/avancado/.test(n)) return 2;
  if (/intermediario/.test(n)) return 1;
  if (/iniciante/.test(n)) return 0;
  return null;
}

function ok(t) { return new Response(t, { status: 200 }); }

function senhaAleatoria() {
  const b = new Uint8Array(24); crypto.getRandomValues(b);
  return b64u(b);
}

const APP = 'https://everfinger.com.br/app';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };

// "Esqueci minha senha" do app: POST /senha {"email": "..."}
async function esqueciSenha(req, env) {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return new Response('Método não aceito', { status: 405, headers: CORS });
  let email = '';
  try { email = String((await req.json()).email || '').trim().toLowerCase(); } catch (e) {}
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return new Response('e-mail inválido', { status: 400, headers: CORS });
  try {
    const fb = await firebase(JSON.parse(env.FIREBASE_SA));
    const user = await fb.buscar(email);
    // resposta igual exista ou não a conta, para não revelar quem é aluno
    if (user && !user.disabled) await enviarEmailSenha(env, email, fb, user.displayName || '', false);
    return new Response('ok', { headers: CORS });
  } catch (e) {
    return new Response('erro: ' + e.message, { status: 500, headers: CORS });
  }
}

// Gera o link de criar/trocar senha pela conta de serviço e manda pelo Resend (remetente @everfinger.com.br, em português).
// Sem RESEND_KEY, cai no e-mail padrão do Firebase.
async function enviarEmailSenha(env, email, fb, nome, novo) {
  if (!env.RESEND_KEY) {
    const r = await fetch(IT + 'accounts:sendOobCode?key=' + env.FIREBASE_API_KEY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Referer: APP, 'X-Firebase-Locale': 'pt-BR' },
      body: JSON.stringify({ requestType: 'PASSWORD_RESET', email }),
    });
    if (!r.ok) throw new Error('e-mail de senha: ' + (await r.text()));
    return;
  }
  const j = await fb.link({ requestType: 'PASSWORD_RESET', email, returnOobLink: true, continueUrl: APP });
  const u = new URL(j.oobLink);
  u.searchParams.set('lang', 'pt-BR');
  const link = u.toString();
  const ola = nome ? 'Olá, ' + esc(nome.split(' ')[0]) + '!' : 'Olá!';
  const titulo = novo ? 'Seu acesso ao Everfinger está pronto' : 'Troque sua senha do Everfinger';
  const frase = novo
    ? 'Obrigado pela compra! Clique no botão abaixo para criar a sua senha.'
    : 'Recebemos um pedido para trocar a sua senha. Clique no botão abaixo para criar uma nova.';
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#161616">
<p style="font-size:22px;font-weight:bold;margin:0 0 16px">Everfinger</p>
<p style="font-size:16px;margin:0 0 8px">${ola}</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 24px">${frase}</p>
<p style="margin:0 0 24px"><a href="${link}" style="display:inline-block;background:#161616;color:#fff;text-decoration:none;font-weight:bold;padding:14px 24px;border-radius:999px">Criar minha senha</a></p>
<p style="font-size:14px;line-height:1.5;color:#555;margin:0 0 8px">Depois, entre em <a href="${APP}" style="color:#161616">everfinger.com.br/app</a> com este e-mail: <b>${esc(email)}</b></p>
<p style="font-size:13px;line-height:1.5;color:#888;margin:24px 0 0">Se você não pediu isso, pode ignorar este e-mail. O link vale por 1 hora; se expirar, use "Esqueci minha senha" no app.</p>
</div>`;
  const text = `${ola}\n\n${frase}\n\n${link}\n\nDepois, entre em ${APP} com este e-mail: ${email}\n\nO link vale por 1 hora; se expirar, use "Esqueci minha senha" no app.`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.RESEND_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_DE || 'Everfinger <acesso@everfinger.com.br>', to: [email], subject: titulo, html, text }),
  });
  if (!r.ok) throw new Error('Resend: ' + (await r.text()));
}

function esc(t) { return String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

async function firebase(sa) {
  const tk = await tokenGoogle(sa);
  const base = IT + 'projects/' + sa.project_id + '/accounts';
  const call = async (url, body) => {
    const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && j.error.message) || ('HTTP ' + r.status));
    return j;
  };
  return {
    async buscar(email) { const j = await call(base + ':lookup', { email: [email] }); return (j.users && j.users[0]) || null; },
    criar: body => call(base, body),
    atualizar: body => call(base + ':update', body),
    link: body => call(IT + 'projects/' + sa.project_id + '/accounts:sendOobCode', body),
  };
}

async function tokenGoogle(sa) {
  const agora = Math.floor(Date.now() / 1000);
  const enc = o => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const cab = enc({ alg: 'RS256', typ: 'JWT' });
  const corpo = enc({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/identitytoolkit',
    aud: 'https://oauth2.googleapis.com/token',
    iat: agora, exp: agora + 3600,
  });
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s/g, '');
  const chave = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const ass = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', chave, new TextEncoder().encode(cab + '.' + corpo));
  const jwt = cab + '.' + corpo + '.' + b64u(new Uint8Array(ass));
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + jwt,
  });
  const j = await r.json();
  if (!j.access_token) throw new Error('token Google: ' + JSON.stringify(j));
  return j.access_token;
}

function b64u(bytes) {
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
