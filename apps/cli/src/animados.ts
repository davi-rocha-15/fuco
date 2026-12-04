// `fuco animados importar` (Task P27a): os MP4 do ~/fuco-videos/saida (com o .txt ao lado) entram no Core.
// Para cada vídeo: lê o .txt (modelo, ids, legenda sugerida) → sha256 → ffprobe (9:16, ≤ 60 s, H.264 + AAC) → copia
// para o MEDIA_ROOT (produtos/<id do principal>/video/<sha256>.mp4) → POST /v1/animados (o Core confere de novo,
// valida os produtos e passa a legenda pelo Revisor). Idempotente pelo sha256. No fim, UM lote vai ao Telegram.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, copyFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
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
