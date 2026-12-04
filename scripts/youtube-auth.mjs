#!/usr/bin/env node
// P24: autorização única da conta do canal da Fuçô no YouTube (OAuth "App para computador", loopback + PKCE).
//
// Uso (no servidor, na raiz do repo, com YOUTUBE_CLIENT_ID e YOUTUBE_CLIENT_SECRET já no .env):
//   node scripts/youtube-auth.mjs --port 8765
// Abra a URL que aparece num navegador. Se o navegador estiver em outra máquina, antes rode nela:
//   ssh -N -L 8765:127.0.0.1:8765 <usuario>@<servidor>
// O Google volta para http://127.0.0.1:8765/ (o túnel leva ao servidor). O script troca o código pelo refresh token
// e grava YOUTUBE_REFRESH_TOKEN direto no .env. O token nunca aparece na tela, no log nem no git.
//
// Doc (conferida em 2026-12-03): developers.google.com/identity/protocols/oauth2/native-app
//   - cliente do tipo "Desktop app"; redirect http://127.0.0.1:<porta>; PKCE (S256); o fluxo copia-e-cola (OOB) acabou.
//   - escopo só https://www.googleapis.com/auth/youtube.upload (o fluxo de TV não aceita esse escopo).
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';

const ENV = resolve(process.argv.includes('--env') ? process.argv[process.argv.indexOf('--env') + 1] : '.env');
const PORT = process.argv.includes('--port') ? Number(process.argv[process.argv.indexOf('--port') + 1]) : 8765;
const SCOPE = 'https://www.googleapis.com/auth/youtube.upload';

const lerEnv = () => Object.fromEntries(readFileSync(ENV, 'utf8').split('\n').map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l.trim())).filter(Boolean).map((m) => [m[1], m[2]]));

/** Troca (ou acrescenta) uma linha CHAVE=valor no .env, sem mexer nas outras. */
export function gravarNoEnv(texto, chave, valor) {
  const linha = `${chave}=${valor}`;
  const re = new RegExp(`^${chave}=.*$`, 'm');
  return re.test(texto) ? texto.replace(re, () => linha) : `${texto.replace(/\n?$/, '\n')}${linha}\n`;
}

const env = lerEnv();
const clientId = env.YOUTUBE_CLIENT_ID;
const clientSecret = env.YOUTUBE_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error(`Falta YOUTUBE_CLIENT_ID e/ou YOUTUBE_CLIENT_SECRET em ${ENV}.`);
  process.exit(1);
}
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535) {
  console.error('Porta inválida (use --port 1024..65535).');
  process.exit(1);
}

const redirect = `http://127.0.0.1:${PORT}/`;
const verifier = randomBytes(48).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const state = randomBytes(16).toString('hex');
const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
  client_id: clientId,
  redirect_uri: redirect,
  response_type: 'code',
  scope: SCOPE,
  code_challenge: challenge,
  code_challenge_method: 'S256',
  state,
  access_type: 'offline',
  prompt: 'consent',
})}`;

const server = createServer(async (req, res) => {
  const u = new URL(req.url ?? '/', redirect);
  if (u.pathname !== '/') return void res.writeHead(404).end();
  const fim = (status, msg) => {
    res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(msg);
    server.close();
  };
  if (u.searchParams.get('state') !== state) return fim(400, 'state diferente: rode o script de novo.');
  if (u.searchParams.get('error')) return fim(400, `Autorização negada: ${u.searchParams.get('error')}`);
  const code = u.searchParams.get('code');
  if (!code) return fim(400, 'Sem código.');
  try {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirect }),
    });
    const b = await r.json();
    if (!r.ok || !b.refresh_token) {
      console.error(`Falhou: HTTP ${r.status} ${b.error ?? ''} ${b.error_description ?? ''}`.trim());
      return fim(500, 'Falhou. Veja o terminal.');
    }
    if (!String(b.scope ?? '').split(' ').includes(SCOPE)) console.error('Aviso: o escopo youtube.upload não veio na resposta. Confira o que foi marcado na tela do Google.');
    writeFileSync(ENV, gravarNoEnv(readFileSync(ENV, 'utf8'), 'YOUTUBE_REFRESH_TOKEN', b.refresh_token));
    chmodSync(ENV, 0o600);
    console.log(`Pronto: YOUTUBE_REFRESH_TOKEN gravado em ${ENV} (não foi impresso). Agora recrie o core: docker compose up -d core`);
    fim(200, 'Pronto. Pode fechar esta aba e voltar ao terminal.');
  } catch (e) {
    console.error(`Falhou: ${e instanceof Error ? e.message : String(e)}`);
    fim(500, 'Falhou. Veja o terminal.');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Esperando o Google em ${redirect}`);
  console.log('Abra esta URL no navegador e entre com a conta que gerencia o canal da Fuçô (escolha o canal da Fuçô se perguntar):\n');
  console.log(url);
});
