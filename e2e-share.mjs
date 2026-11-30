/**
 * Prueba de extremo a extremo de las listas compartidas, contra el sitio en producción.
 * Crea usuarios y una sala de prueba al final del proceso los borra.
 *
 * Se corre en hyrule (necesita @neondatabase/serverless y el .env del proyecto):
 *   cd /srv/secretsanta && node e2e-share.mjs
 */
import fs from 'node:fs';
import { neon } from '@neondatabase/serverless';

const BASE = 'https://amigosecreto.ciwok.com';

const url = (() => {
  const env = fs.readFileSync('.env', 'utf-8');
  return env.match(/^DATABASE_URL\s*=\s*["']?([^"'\n]+)/m)?.[1];
})();
const sql = neon(url);

const jar = (m) => [...m].map(([k, v]) => `${k}=${v}`).join('; ');
const call = async (m, ruta, opts = {}) => {
  const res = await fetch(BASE + ruta, {
    ...opts,
    headers: { 'Content-Type': 'application/json', cookie: jar(m), ...(opts.headers || {}) },
    redirect: 'manual',
  });
  for (const c of res.headers.getSetCookie?.() || []) {
    const [p] = c.split(';');
    const i = p.indexOf('=');
    m.set(p.slice(0, i), p.slice(i + 1));
  }
  const tipo = res.headers.get('content-type') || '';
  const texto = await res.text();
  let d = null;
  if (tipo.includes('json')) { try { d = JSON.parse(texto); } catch {} }
  return { status: res.status, d, html: tipo.includes('html') ? texto : null };
};

const sello = Date.now().toString().slice(-6);
const A = new Map(), B = new Map(), anon = new Map();
const emailA = `ana${sello}@example.com`;
const emailB = `beto${sello}@example.com`;

const ok = (cond, msg) => console.log(`${cond ? '✅' : '❌'} ${msg}`);
let fallos = 0;
const check = (cond, msg) => { if (!cond) fallos++; ok(cond, msg); };

try {
  await call(A, '/api/auth/register', { method: 'POST', body: JSON.stringify({ name: `Ana Prueba ${sello}`, email: emailA, password: 'prueba1234' }) });
  await call(B, '/api/auth/register', { method: 'POST', body: JSON.stringify({ name: `Beto Prueba ${sello}`, email: emailB, password: 'prueba1234' }) });

  const idA = (await sql`select id from users where email = ${emailA}`)[0].id;
  const idB = (await sql`select id from users where email = ${emailB}`)[0].id;

  // Tres deseos
  const ids = [];
  for (const titulo of ['Auriculares', 'Libro de cocina', 'Bufanda verde']) {
    const r = await call(A, '/api/wishlist', { method: 'POST', body: JSON.stringify({ title: titulo, priority: 'high', estimated_price: '20 USD' }) });
    ids.push(r.d?.item?.id);
  }
  check(ids.filter(Boolean).length === 3, 'se crean los 3 deseos');

  // Enlace
  const share = await call(A, '/api/wishlist/share', { method: 'POST' });
  const token = share.d?.token;
  check(Boolean(token), 'se genera el enlace compartido');

  // Vista pública sin sesión
  const pub = await call(anon, `/lista/${token}`);
  check((pub.html.match(/data-item-card/g) || []).length === 3, 'la página pública lista los 3 deseos');
  check(/Disponible/.test(pub.html), 'los deseos aparecen disponibles');

  // Reserva externa
  const res1 = await call(anon, `/api/lista/${token}/reservar`, { method: 'POST', body: JSON.stringify({ itemId: ids[0], name: 'Marta (prueba)' }) });
  check(res1.status === 200 && res1.d?.ok, 'un externo reserva con su nombre');

  // Reserva duplicada
  const res2 = await call(anon, `/api/lista/${token}/reservar`, { method: 'POST', body: JSON.stringify({ itemId: ids[0], name: 'Otro' }) });
  check(res2.status === 409, 'la segunda reserva del mismo deseo se rechaza');

  // Privacidad: el nombre no se publica
  const pub2 = await call(anon, `/lista/${token}`);
  check(!pub2.html.includes('Marta (prueba)'), 'el nombre no aparece en la página pública');
  check(/Ya reservado/.test(pub2.html), 'el deseo reservado se muestra como reservado');

  // La dueña ve que está reservado
  const miWish = await call(A, '/wishlist');
  check(/Reservado por alguien con el enlace/.test(miWish.html), 'la dueña ve el deseo como reservado');

  // Sala de prueba: B es el amigo secreto de A
  const code = 'PRUEBA' + sello;
  const [sala] = await sql`
    insert into rooms (code, name, organizer_id, status, drawn_at)
    values (${code}, ${'Sala prueba ' + sello}, ${idA}, 'drawn', now())
    returning id
  `;
  await sql`insert into room_members (room_id, user_id, assigned_receiver_id, has_revealed) values (${sala.id}, ${idA}, ${idB}, true)`;
  await sql`insert into room_members (room_id, user_id, assigned_receiver_id, has_revealed) values (${sala.id}, ${idB}, ${idA}, true)`;

  const vistaSanta = await call(B, `/rooms/${code}`);
  check(vistaSanta.status === 200, 'el amigo secreto puede abrir la sala');
  check(/Ya lo compra Marta \(prueba\)/.test(vistaSanta.html), 'el amigo secreto ve el nombre de quien compra');
  check(/Ya lo compra Marta \(prueba\)<\/span>/.test(vistaSanta.html), 'el nombre aparece en la etiqueta del deseo reservado');

  // Revocar el enlace
  const rev = await call(A, '/api/wishlist/share', { method: 'DELETE' });
  check(rev.status === 200, 'el enlace se desactiva');
  const pub3 = await call(anon, `/lista/${token}`);
  check(/no está disponible/.test(pub3.html || ''), 'tras desactivarlo, el enlace deja de abrir la lista');

  console.log(`\nEnlace de prueba: ${BASE}/lista/${token}`);
  console.log(`Sala de prueba: ${code}`);
} catch (e) {
  fallos++;
  console.error('ERROR:', e.message);
} finally {
  // Limpieza: sala, usuarios (cascada borra deseos y enlaces)
  await sql`delete from rooms where name like ${'Sala prueba ' + sello}`;
  await sql`delete from users where email in (${emailA}, ${emailB})`;
  const restos = await sql`select count(*)::int n from users where email in (${emailA}, ${emailB})`;
  console.log(`Limpieza: usuarios de prueba restantes = ${restos[0].n}`);
  console.log(fallos === 0 ? '\nTODO OK' : `\n${fallos} comprobación(es) fallaron`);
}
