// Aplica el esquema de listas compartidas. Idempotente.
import fs from 'node:fs';
import { neon } from '@neondatabase/serverless';

const url = process.env.DATABASE_URL || (() => {
  const env = fs.readFileSync('.env', 'utf-8');
  const m = env.match(/^DATABASE_URL\s*=\s*["']?([^"'\n]+)/m);
  return m?.[1];
})();
if (!url) { console.error('Falta DATABASE_URL'); process.exit(1); }
const sql = neon(url);
const ddl = fs.readFileSync('schema.sql', 'utf-8');

// Sentencia por sentencia: si una falla, se ve cuál y no se pierde el resto.
const sentencias = ddl
  .split(';')
  .map((s) => s.replace(/--[^\n]*/g, '').trim())
  .filter(Boolean);

for (const sentencia of sentencias) {
  await sql.query(sentencia);
}
console.log(`Esquema aplicado (${sentencias.length} sentencias).`);
