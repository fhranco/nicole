// Vercel Serverless Function: Eliminación segura de reserva desde el panel administrativo
// Valida JWT de Nicole (es_admin_clinica), limpia pagos vinculados, desvincula fichas y elimina la reserva liberando el cupo.

export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(500).json({ error: 'Faltan variables de Supabase en el servidor.' });
  }

  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Sesión no autenticada.' });
  }

  try {
    const verifyRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/es_admin_clinica`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_ANON_KEY || SUPABASE_SERVICE_ROLE_KEY,
        'Authorization': authHeader
      },
      body: '{}'
    });
    const isAdmin = await verifyRes.json();
    if (!verifyRes.ok || isAdmin !== true) {
      return res.status(403).json({ error: 'Solo el equipo clínico autorizado puede eliminar reservas.' });
    }
  } catch (_) {
    return res.status(500).json({ error: 'Error al verificar permisos clínicos.' });
  }

  const reservaId = String(req.body?.reservaId || '').trim();
  if (!/^[0-9a-f-]{20,}$/i.test(reservaId)) {
    return res.status(400).json({ error: 'ID de reserva inválido.' });
  }

  const sbHeaders = {
    'Content-Type': 'application/json',
    'apikey': SUPABASE_SERVICE_ROLE_KEY,
    'Authorization': `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`
  };

  try {
    // 1. Eliminar registros de pagos vinculados a esta reserva
    const delPagos = await fetch(`${SUPABASE_URL}/rest/v1/pagos_tuu?reserva_id=eq.${encodeURIComponent(reservaId)}`, {
      method: 'DELETE',
      headers: sbHeaders
    });
    if (!delPagos.ok) {
      const t = await delPagos.text();
      throw new Error(`No se pudieron limpiar los pagos vinculados: ${t.slice(0, 120)}`);
    }

    // 2. Desvincular fichas clínicas si existieran (preserva historial del paciente)
    await fetch(`${SUPABASE_URL}/rest/v1/fichas_ingreso_pacientes?reserva_id=eq.${encodeURIComponent(reservaId)}`, {
      method: 'PATCH',
      headers: sbHeaders,
      body: JSON.stringify({ reserva_id: null })
    });

    // 3. Eliminar la reserva (libera el horario inmediatamente)
    const delRes = await fetch(`${SUPABASE_URL}/rest/v1/reservas?id=eq.${encodeURIComponent(reservaId)}`, {
      method: 'DELETE',
      headers: sbHeaders
    });
    if (!delRes.ok) {
      const t = await delRes.text();
      throw new Error(`No se pudo eliminar la reserva: ${t.slice(0, 120)}`);
    }

    return res.status(200).json({ ok: true, deletedId: reservaId });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Error al eliminar la reserva.' });
  }
}
