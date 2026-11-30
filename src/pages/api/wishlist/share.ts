import type { APIRoute } from 'astro';
import { sql } from '../../../lib/db';
import { getCurrentUser } from '../../../lib/auth';
import crypto from 'node:crypto';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/** Estado del enlace compartido del usuario. */
export const GET: APIRoute = async ({ cookies }) => {
  const user = await getCurrentUser(cookies);
  if (!user) return json({ error: 'No autenticado' }, 401);

  const rows = (await sql`
    SELECT token, created_at, revoked_at
    FROM wishlist_shares
    WHERE user_id = ${user.id}
    LIMIT 1
  `) as { token: string; created_at: string; revoked_at: string | null }[];

  const activo = rows[0] && !rows[0].revoked_at ? rows[0] : null;
  return json({ ok: true, compartido: Boolean(activo), token: activo?.token ?? null });
};

/** Crea el enlace o lo regenera (el anterior deja de funcionar). */
export const POST: APIRoute = async ({ cookies }) => {
  const user = await getCurrentUser(cookies);
  if (!user) return json({ error: 'No autenticado' }, 401);

  try {
    const token = crypto.randomBytes(12).toString('hex'); // 24 caracteres

    await sql`
      INSERT INTO wishlist_shares (user_id, token, created_at, revoked_at)
      VALUES (${user.id}, ${token}, now(), NULL)
      ON CONFLICT (user_id)
      DO UPDATE SET token = ${token}, created_at = now(), revoked_at = NULL
    `;

    return json({ ok: true, token });
  } catch (err) {
    console.error('Crear enlace de wishlist:', err);
    return json({ error: 'No se pudo crear el enlace.' }, 500);
  }
};

/** Desactiva el enlace. Las reservas hechas desde él se mantienen. */
export const DELETE: APIRoute = async ({ cookies }) => {
  const user = await getCurrentUser(cookies);
  if (!user) return json({ error: 'No autenticado' }, 401);

  try {
    await sql`
      UPDATE wishlist_shares
      SET revoked_at = now()
      WHERE user_id = ${user.id} AND revoked_at IS NULL
    `;
    return json({ ok: true });
  } catch (err) {
    console.error('Revocar enlace de wishlist:', err);
    return json({ error: 'No se pudo desactivar el enlace.' }, 500);
  }
};
