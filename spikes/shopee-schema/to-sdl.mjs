// Uso: node to-sdl.mjs <introspection.json> > schema.graphql
import { readFileSync } from 'node:fs';
const raw = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const s = (raw.body ?? raw).data.__schema;
const ty = (t) => t.kind === 'NON_NULL' ? ty(t.ofType) + '!' : t.kind === 'LIST' ? `[${ty(t.ofType)}]` : t.name;
const desc = (d, ind = '') => d ? `${ind}"""${d.replace(/\s+/g, ' ').trim()}"""\n` : '';
const args = (a) => a?.length ? `(${a.map((x) => `${x.name}: ${ty(x.type)}${x.defaultValue != null ? ' = ' + x.defaultValue : ''}`).join(', ')})` : '';
const dep = (f) => f.isDeprecated ? ` @deprecated(reason: ${JSON.stringify(f.deprecationReason ?? '')})` : '';
const out = [`schema { query: ${s.queryType.name}${s.mutationType ? `, mutation: ${s.mutationType.name}` : ''} }`];
const order = (n) => (n === 'Query' ? 0 : n === 'Mutation' ? 1 : 2);
for (const t of [...s.types].filter((t) => !t.name.startsWith('__')).sort((a, b) => order(a.name) - order(b.name) || a.name.localeCompare(b.name))) {
  if (t.kind === 'SCALAR') { if (!['String','Int','Float','Boolean','ID'].includes(t.name)) out.push(desc(t.description) + `scalar ${t.name}`); continue; }
  if (t.kind === 'ENUM') { out.push(desc(t.description) + `enum ${t.name} {\n${t.enumValues.map((v) => desc(v.description, '  ') + '  ' + v.name + dep(v)).join('\n')}\n}`); continue; }
  if (t.kind === 'INPUT_OBJECT') { out.push(desc(t.description) + `input ${t.name} {\n${t.inputFields.map((f) => desc(f.description, '  ') + `  ${f.name}: ${ty(f.type)}${f.defaultValue != null ? ' = ' + f.defaultValue : ''}`).join('\n')}\n}`); continue; }
  if (t.kind === 'UNION') { out.push(`union ${t.name} = ${t.possibleTypes.map((p) => p.name).join(' | ')}`); continue; }
  const kw = t.kind === 'INTERFACE' ? 'interface' : 'type';
  out.push(desc(t.description) + `${kw} ${t.name} {\n${t.fields.map((f) => desc(f.description, '  ') + `  ${f.name}${args(f.args)}: ${ty(f.type)}${dep(f)}`).join('\n')}\n}`);
}
console.log(out.join('\n\n'));
