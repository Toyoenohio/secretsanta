import type { APIRoute } from 'astro';
import { sql } from '../../../../lib/db';
import crypto from 'node:crypto';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/**
 * Reserva pública desde el enlace compartido.
 * Cualquiera con el enlace puede marcar "yo lo compro", dejando su nombre.
 * El nombre solo lo verá el amigo secreto asignado, nunca la página pública.
 */
export const POST: APIRoute = async ({ params, request }) => {
  const token = String(params.token || '');
  if (!/^[a-f0-9]{24}$/.test(token)) return json({ error: 'Enlace no válido' }, 404);

  try {
    const body = await request.json();
    const itemId = String(body.itemId || '');
    const nombre = String(body.name || '').trim().slice(0, 60);

    if (!itemId) return json({ error: 'Falta el deseo' }, 400);
    if (nombre.length < 2) {
      return json({ error: 'Escribe tu nombre para que sepan quién lo compra.' }, 400);
    }

    const dueno = (await sql`
      SELECT w.user_id
      FROM wishlist_shares s
      JOIN wishlist_items w ON w.user_id = s.user_id
      WHERE s.token = ${token} AND s.revoked_at IS NULL AND w.id = ${itemId}
      LIMIT 1
    `) as { user_id: string }[];

    if (!dueno.length) return json({ error: 'Enlace no válido' }, 404);

    // La reserva es atómica: si alguien más la tomó primero, no se pisa.
    const reserveToken = crypto.randomBytes(12).toString('hex');
    const filas = (await sql`
      UPDATE wishlist_items
      SET
        reserved_by_name = ${nombre},
        reserve_token = ${reserveToken},
        reserved_external = true,
        reserved_at = now()
      WHERE id = ${itemId}
        AND user_id = ${dueno[0].user_id}
        AND reserved_at IS NULL
        AND reserved_by_user_id IS NULL
        AND reserved_by_name IS NULL
      RETURNING id
    `) as { id: string }[];

    if (!filas.length) {
      return json({ error: 'Ese regalo ya lo tomó otra persona.' }, 409);
    }

    return json({ ok: true, releaseToken: reserveToken });
  } catch (err) {
    console.error('Reserva pública:', err);
    return json({ error: 'No se pudo registrar la reserva.' }, 500);
  }
};
