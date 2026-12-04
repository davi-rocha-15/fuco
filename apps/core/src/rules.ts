import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { LinkRules } from '@fuco/shared';
import { z } from 'zod';

const rule = z.object({
  affiliateHosts: z.array(z.string()),
  affiliatePathRegex: z.string(),
  productHosts: z.array(z.string()),
  requiredParams: z.array(z.string()),
  fonte: z.string().optional(),
  alternates: z.array(z.object({ hosts: z.array(z.string()), pathRegex: z.string(), requiredParams: z.array(z.string()).min(1) })).optional(),
});
const rulesSchema = z.object({ shopee: rule, ml: rule, tiktok: rule });

/** config/link-rules.json na raiz do repo (vale para src/ e dist/). */
export const DEFAULT_LINK_RULES_PATH = fileURLToPath(new URL('../../../config/link-rules.json', import.meta.url));

export function loadLinkRules(path: string = DEFAULT_LINK_RULES_PATH): LinkRules {
  const parsed = rulesSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  for (const r of Object.values(parsed)) {
    new RegExp(r.affiliatePathRegex); // regex inválida falha no boot
    for (const a of r.alternates ?? []) new RegExp(a.pathRegex);
  }
  return parsed as LinkRules;
}
