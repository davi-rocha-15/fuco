import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('deploy', () => {
  it('recusa importar dado de exemplo em produção, antes de qualquer chamada remota', () => {
    const r = spawnSync('node', ['scripts/deploy.mjs', '--import-exemplo'], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('recusado');
  });
});
