// Leitura mínima de WAV (RIFF): o Core confere o áudio que recebe e tira a duração dos próprios bytes.

export interface WavInfo {
  format: number; // 1 = PCM, 3 = float
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataBytes: number;
  durationMs: number;
}

export class WavError extends Error {
  override readonly name = 'WavError';
}

export function parseWav(b: Buffer): WavInfo {
  if (b.length < 12 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') {
    throw new WavError('não é WAV (RIFF/WAVE)');
  }
  let fmt: Omit<WavInfo, 'dataBytes' | 'durationMs'> & { byteRate: number } | null = null;
  let off = 12;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > b.length) throw new WavError('chunk fmt cortado');
      fmt = {
        format: b.readUInt16LE(body),
        channels: b.readUInt16LE(body + 2),
        sampleRate: b.readUInt32LE(body + 4),
        byteRate: b.readUInt32LE(body + 8),
        bitsPerSample: b.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      if (!fmt) throw new WavError('chunk data antes do fmt');
      if (fmt.format !== 1 && fmt.format !== 3) throw new WavError(`formato ${fmt.format} não suportado`);
      if (!fmt.channels || !fmt.sampleRate || !fmt.byteRate) throw new WavError('fmt inválido');
      // Tamanho declarado pode ser 0xFFFFFFFF (streaming): vale o que de fato veio.
      const dataBytes = Math.min(size, b.length - body);
      if (dataBytes <= 0) throw new WavError('WAV sem áudio');
      const durationMs = Math.round((dataBytes / fmt.byteRate) * 1000);
      if (durationMs <= 0) throw new WavError('WAV sem áudio');
      const { byteRate: _br, ...rest } = fmt;
      return { ...rest, dataBytes, durationMs };
    }
    off = body + size + (size % 2);
  }
  throw new WavError('WAV sem chunk data');
}
