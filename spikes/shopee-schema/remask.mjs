// Uso: node remask.mjs <arquivo.json>... — reaplica maskDeep (chaves sensíveis e parâmetros de URL) no lugar.
import { readFileSync, writeFileSync } from 'node:fs';
import { maskDeep } from './lib/mask.mjs';
import { SENSITIVE_KEYS } from './keys.mjs';
for (const f of process.argv.slice(2)) writeFileSync(f, JSON.stringify(maskDeep(JSON.parse(readFileSync(f, 'utf8')), { keys: SENSITIVE_KEYS }), null, 2) + '\n');
