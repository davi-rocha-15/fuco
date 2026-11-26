/** Troca cada segredo no texto: 1º = APP_ID, 2º = SECRET, demais = ***. */
export function maskSecrets(text, secrets) {
  let out = String(text);
  secrets.forEach((s, i) => {
    if (!s) return;
    const tag = i === 0 ? '***APP_ID***' : i === 1 ? '***SECRET***' : '***';
    out = out.split(String(s)).join(tag);
  });
  return out;
}

/** Copia o valor mascarando chaves sensíveis (valor inteiro) e segredos dentro de strings. */
export function maskDeep(value, { secrets = [], keys = [] } = {}) {
  const ks = new Set(keys.map((k) => k.toLowerCase()));
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const o = {};
      for (const [k, x] of Object.entries(v)) o[k] = ks.has(k.toLowerCase()) && x !== null ? '***' : walk(x);
      return o;
    }
    if (typeof v === 'string') return maskUrlParams(maskSecrets(v, secrets));
    if (typeof v === 'number' && secrets.includes(String(v))) return '***';
    return v;
  };
  return walk(value);
}

const PARAMS = ['gads_t_sig', 'utm_content', 'sub_id', 'subid', 'aff_sub', 'aff_id', 'affiliate_id', 'mmp_pid'];
/** Mascara parâmetros de query que carregam token ou id de afiliado. utm_source=an_<id> vira an_***. */
export function maskUrlParams(text) {
  let out = String(text).replace(/([?&])utm_source=an_[^&#\s"]*/g, '$1utm_source=an_***');
  for (const k of PARAMS) out = out.replace(new RegExp(`([?&]${k}=)[^&#\\s"]*`, 'gi'), '$1***');
  return out;
}
