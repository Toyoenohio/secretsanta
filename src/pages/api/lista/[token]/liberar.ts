import type { APIRoute } from 'astro';
import { sql } from '../../../../lib/db';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/**
 * Deshace una reserva hecha desde el enlace.
 * Solo funciona con el token privado que se entregó a quien reservó,
 * así nadie más puede liberar el regalo de otro.
 */
export const POST: APIRoute = async ({ params, request }) => {
  const token = String(params.token || '');
  if (!/^[a-f0-9]{24}$/.test(token)) return json({ error: 'Enlace no válido' }, 404);

  try {
    const body = await request.json();
    const itemId = String(body.itemId || '');
    const releaseToken = String(body.releaseToken || '');

    if (!itemId || !releaseToken) return json({ error: 'Datos incompletos' }, 400);

    const filas = (await sql`
      UPDATE wishlist_items w
      SET
        reserved_by_name = NULL,
        reserve_token = NULL,
        reserved_external = false,
        reserved_at = NULL
      FROM wishlist_shares s
      WHERE w.id = ${itemId}
        AND s.user_id = w.user_id
        AND s.token = ${token}
        AND s.revoked_at IS NULL
        AND w.reserve_token = ${releaseToken}
        AND w.reserved_by_user_id IS NULL
      RETURNING w.id
    `) as { id: string }[];

    if (!filas.length) {
      return json({ error: 'No se pudo liberar. Puede que la reserva ya no exista.' }, 409);
    }

    return json({ ok: true });
  } catch (err) {
    console.error('Liberar reserva pública:', err);
    return json({ error: 'No se pudo liberar el regalo.' }, 500);
  }
};
