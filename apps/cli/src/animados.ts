// `fuco animados importar` (Task P27a): os MP4 do ~/fuco-videos/saida (com o .txt ao lado) entram no Core.
// Para cada vídeo: lê o .txt (modelo, ids, legenda sugerida) → sha256 → ffprobe (9:16, ≤ 60 s, H.264 + AAC) → copia
// para o MEDIA_ROOT (produtos/<id do principal>/video/<sha256>.mp4) → POST /v1/animados (o Core confere de novo,
// valida os produtos e passa a legenda pelo Revisor). Idempotente pelo sha256. No fim, UM lote vai ao Telegram.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseSidecarAnimado, validarVideoAnimado, type ProbeAnimado } from '@fuco/shared';

export type Probe = (path: string) => Promise<ProbeAnimado>;

interface Caller {
  call(method: string, path: string, body?: unknown): Promise<unknown>;
}

/** ffprobe de verdade (o binário do sistema). */
export const ffprobe: Probe = (path) =>
  new Promise((ok, fail) => {
    execFile('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration', '-of', 'json', path], { timeout: 30_000 }, (err, stdout) => {
      if (err) return fail(new Error(`ffprobe falhou: ${err.message.slice(0, 200)}`));
      try {
        const j = JSON.parse(stdout) as { streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number }[]; format?: { duration?: string } };
        const v = j.streams?.find((s) => s.codec_type === 'video');
        const a = j.streams?.find((s) => s.codec_type === 'audio');
        ok({ width: v?.width ?? 0, height: v?.height ?? 0, durationMs: Math.round(Number(j.format?.duration ?? 0) * 1000), videoCodec: v?.codec_name ?? null, audioCodec: a?.codec_name ?? null });
      } catch (e) {
        fail(new Error(`ffprobe: saída inválida (${e instanceof Error ? e.message : String(e)})`));
      }
    });
  });

function sha256(path: string): Promise<string> {
  return new Promise((ok, fail) => {
    const h = createHash('sha256');
    createReadStream(path).on('data', (c) => h.update(c)).on('error', fail).on('end', () => ok(h.digest('hex')));
  });
}

const existe = (p: string) => access(p).then(() => true, () => false);

export interface ResultadoArquivo {
  arquivo: string;
  status: 'importado' | 'ja_existia' | 'recusado';
  id?: string;
  modelo?: string;
  produtos?: number;
  motivo?: string;
  detalhe?: string;
}

/** Erro de regra da API (4xx) vira recusa do arquivo; o resto (rede, 5xx, chave) para tudo. */
export type RegraDaApi = (e: unknown) => { reason: string; message?: string } | null;

export async function importarAnimados(api: Caller, o: { dir: string; midia: string; probe: Probe; regra: RegraDaApi }) {
  const nomes = (await readdir(o.dir)).filter((n) => n.toLowerCase().endsWith('.mp4')).sort();
  const arquivos: ResultadoArquivo[] = [];
  for (const nome of nomes) {
    const mp4 = join(o.dir, nome);
    const recusa = (motivo: string, detalhe?: string) => arquivos.push({ arquivo: nome, status: 'recusado', motivo, ...(detalhe ? { detalhe } : {}) });
    let txt: string;
    try {
      txt = await readFile(join(o.dir, nome.replace(/\.mp4$/i, '.txt')), 'utf8');
    } catch {
      recusa('sem_txt');
      continue;
    }
    let side: ReturnType<typeof parseSidecarAnimado>;
    try {
      side = parseSidecarAnimado(txt);
    } catch (e) {
      recusa('txt_invalido', e instanceof Error ? e.message : String(e));
      continue;
    }
    const sha = await sha256(mp4);
    let probe: ProbeAnimado;
    try {
      probe = await o.probe(mp4);
    } catch (e) {
      recusa('ffprobe_falhou', e instanceof Error ? e.message : String(e));
      continue;
    }
    const problemas = validarVideoAnimado(probe);
    if (problemas.length > 0) {
      recusa('video_invalido', problemas.join(', '));
      continue;
    }
    const caminho = `produtos/${side.productIds[0]}/video/${sha}.mp4`;
    const destino = join(o.midia, caminho);
    let copiei = false;
    if (!(await existe(destino))) {
      await mkdir(dirname(destino), { recursive: true });
      await copyFile(mp4, destino);
      copiei = true;
    }
    try {
      const r = (await api.call('POST', '/v1/animados', {
        arquivo: nome, sha256: sha, caminho, tamanhoBytes: (await stat(mp4)).size, probe, modelo: side.modelo, productIds: side.productIds, legenda: side.legenda,
      })) as { id: string; novo: boolean };
      arquivos.push({ arquivo: nome, status: r.novo ? 'importado' : 'ja_existia', id: r.id, modelo: side.modelo, produtos: side.productIds.length });
    } catch (e) {
      const r = o.regra(e);
      if (!r) throw e;
      // recusado pelo Core: a cópia que acabei de fazer sai do disco
      if (copiei) await rm(destino, { force: true });
      recusa(r.reason, r.message);
    }
  }
  const lote = (await api.call('POST', '/v1/animados/lote', {})) as { id: string | null; total: number; enviado: boolean };
  const conta = (s: ResultadoArquivo['status']) => arquivos.filter((a) => a.status === s).length;
  return { ok: true, pasta: o.dir, importados: conta('importado'), jaExistiam: conta('ja_existia'), recusados: conta('recusado'), lote, arquivos };
}

// ------------------------------------------------------------------ P27c: fábrica de animados

export interface ProdutoInsumo {
  id: string;
  nome: string;
  categoria: string;
  beneficio: string;
  foto: string;
  novo: boolean;
}

/**
 * Exporta os insumos (produtos aprovados e vigentes) para a fábrica: `<dest>/produtos.json` (id, nome, categoria,
 * benefício) e `<dest>/fotos/<id>.jpg` copiada do MEDIA_ROOT. O resto da pasta (marca, ganchos, aberturas) fica.
 */
export async function exportarInsumos(api: Caller, o: { dest: string; midia: string }) {
  const { produtos, refazer = [] } = (await api.call('GET', '/v1/animados/insumos')) as { produtos: ProdutoInsumo[]; refazer?: Refazer[] };
  await mkdir(join(o.dest, 'fotos'), { recursive: true });
  const ok: ProdutoInsumo[] = [];
  const semFoto: string[] = [];
  for (const p of produtos) {
    const origem = join(o.midia, p.foto);
    if (!(await existe(origem))) {
      semFoto.push(p.id);
      continue;
    }
    await copyFile(origem, join(o.dest, 'fotos', `${p.id}.jpg`));
    ok.push(p);
  }
  // P27f: nunca leva preço (o F não revela na tela; o preço conferido vai na legenda, na hora de publicar)
  const json = `[\n${ok.map((p) => `  ${JSON.stringify({ id: p.id, nome: p.nome, categoria: p.categoria, beneficio: p.beneficio })}`).join(',\n')}\n]\n`;
  await writeFile(join(o.dest, 'produtos.json.tmp'), json);
  await rename(join(o.dest, 'produtos.json.tmp'), join(o.dest, 'produtos.json'));
  const exportados = new Set(ok.map((p) => p.id));
  return { produtos: ok.length, novos: ok.filter((p) => p.novo).length, semFoto, refazer: refazer.filter((r) => r.productIds.every((id) => exportados.has(id))) };
}

/** P27e: animado com preço na tela descartado porque o preço mudou; a fábrica refaz com o modelo e o produto dele. */
export interface Refazer {
  creativeId: string;
  modelo: string;
  nome: string;
  productIds: string[];
}

/** Roda o render da fábrica. Devolve o código de saída e a saída (stdout + stderr). */
export type Render = (o: { cwd: string; max: number; env: Record<string, string | undefined>; args?: string[] }) => Promise<{ code: number; out: string }>;

/** Sem `args`: `node src/cli.js novos --max N`. Com `args` (P27e, refazer): `node src/cli.js <args>`. */
export const renderReal: Render = ({ cwd, max, env, args }) =>
  new Promise((ok) => {
    execFile('node', ['src/cli.js', ...(args ?? ['novos', '--max', String(max)])], { cwd, env: env as NodeJS.ProcessEnv, timeout: 2 * 3600_000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0;
      ok({ code, out: `${stdout}${stderr}${err && code === 1 && !stdout ? err.message : ''}` });
    });
  });

/** "novos: gerados 3, compilados 1, já existiam 9, falhas 0 | ..." → números (null = linha ausente). */
export function resumoRender(out: string): { gerados: number; compilados: number; falhas: number } | null {
  const m = /novos: gerados (\d+), compilados (\d+), já existiam \d+, falhas (\d+)/.exec(out);
  return m ? { gerados: Number(m[1]), compilados: Number(m[2]), falhas: Number(m[3]) } : null;
}

/**
 * Fábrica diária (timer das 03h): insumos → render (`node src/cli.js novos --max N`, sem ANTHROPIC_API_KEY) →
 * importar (lote no Telegram; com auto-aprovação, entra direto). Avisa no Telegram se o render falhar ou se sair
 * 0 vídeo com produto novo disponível.
 */
export async function fabrica(api: Caller, o: { videos: string; midia: string; max: number; env: Record<string, string | undefined>; render: Render; probe: Probe; regra: RegraDaApi }) {
  const insumos = await exportarInsumos(api, { dest: join(o.videos, 'insumos'), midia: o.midia });
  const env = { ...o.env };
  delete env.ANTHROPIC_API_KEY;
  const alertas: string[] = [];
  // P27e: antes dos novos, refaz os vídeos com preço na tela descartados (preço mudou), um por vez.
  const refeitos: { creativeId: string; codigo: number }[] = [];
  for (const rf of insumos.refazer) {
    const x = await o.render({ cwd: o.videos, max: 1, env, args: rf.productIds.length > 1 ? [rf.modelo, '--ids', rf.productIds.join(',')] : [rf.modelo, '--id', rf.productIds[0]!] });
    refeitos.push({ creativeId: rf.creativeId, codigo: x.code });
    if (x.code !== 0) {
      await api.call('POST', '/v1/animados/alerta', { motivo: 'render_falhou', detalhe: `refazer ${rf.nome} ${rf.productIds.map((p) => p.slice(0, 8)).join(',')}: saída ${x.code}\n${x.out.slice(-400)}` });
      if (!alertas.includes('render_falhou')) alertas.push('render_falhou');
    }
  }
  const r = await o.render({ cwd: o.videos, max: o.max, env });
  const resumo = resumoRender(r.out);
  const cauda = r.out.split('\n').filter((l) => /ERRO|Error|novos:/.test(l)).slice(-6).join('\n') || r.out.slice(-400);
  if (r.code !== 0 || !resumo || resumo.falhas > 0) {
    await api.call('POST', '/v1/animados/alerta', { motivo: 'render_falhou', detalhe: `saída ${r.code}${resumo ? `, ${resumo.falhas} falha(s)` : ', sem resumo'}\n${cauda}` });
    if (!alertas.includes('render_falhou')) alertas.push('render_falhou');
  } else if (resumo.gerados + resumo.compilados + refeitos.filter((x) => x.codigo === 0).length === 0 && insumos.novos > 0) {
    await api.call('POST', '/v1/animados/alerta', { motivo: 'zero_videos', detalhe: `${insumos.novos} produto(s) aprovado(s) sem vídeo animado e o render não gerou nada.\n${cauda}` });
    alertas.push('zero_videos');
  }
  let importacao: Awaited<ReturnType<typeof importarAnimados>> | { ok: false; erro: string };
  try {
    importacao = await importarAnimados(api, { dir: join(o.videos, 'saida'), midia: o.midia, probe: o.probe, regra: o.regra });
  } catch (e) {
    const erro = e instanceof Error ? e.message : String(e);
    await api.call('POST', '/v1/animados/alerta', { motivo: 'importar_falhou', detalhe: erro }).catch(() => undefined);
    alertas.push('importar_falhou');
    importacao = { ok: false, erro };
  }
  return { ok: alertas.length === 0, insumos, refeitos, render: { codigo: r.code, ...(resumo ?? {}) }, importacao, alertas };
}
