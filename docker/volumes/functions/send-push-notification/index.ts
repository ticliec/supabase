// Edge Function para enviar notificaciones push (Web Push + VAPID) a TODOS los
// dispositivos suscritos de un usuario.
// Deploy: supabase functions deploy send-push-notification
// Secretos requeridos: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:...)

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

const VAPID_PRIVATE_KEY = Deno.env.get('VAPID_PRIVATE_KEY') || ''
const VAPID_PUBLIC_KEY = Deno.env.get('VAPID_PUBLIC_KEY') || ''
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') || 'mailto:admin@orbita.com'

const JSON_HEADERS = { 'Content-Type': 'application/json' }

interface NotificationPayload {
  userId: string
  tipo: string
  titulo: string
  mensaje: string
  url?: string
  icono?: string
  datos?: Record<string, unknown>
}

interface StoredSubscription {
  subscription: webpush.PushSubscription
  endpoint: string
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS })
}

serve(async (req) => {
  try {
    if (req.method !== 'POST') {
      return json({ error: 'Method not allowed' }, 405)
    }

    const payload: NotificationPayload = await req.json()
    const { userId, tipo, titulo, mensaje, url, icono, datos } = payload

    if (!userId || !titulo || !mensaje) {
      return json({ error: 'userId, titulo y mensaje son requeridos' }, 400)
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    )

    const baseLog = { user_id: userId, tipo, titulo, mensaje, url, datos }

    if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
      console.error('Faltan VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY')
      await supabase.from('push_notifications_log').insert({
        ...baseLog,
        enviado: false,
        error: 'VAPID no configurado en el servidor',
      })
      return json({ ok: false, error: 'VAPID no configurado en el servidor' }, 500)
    }

    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)

    // Todas las suscripciones (dispositivos) del usuario
    const { data: subs, error: subError } = await supabase.rpc('get_user_push_subscription', {
      p_user_id: userId,
    })

    if (subError || !subs || subs.length === 0) {
      console.log('Usuario sin suscripciones activas:', userId, subError?.message)
      await supabase.from('push_notifications_log').insert({
        ...baseLog,
        enviado: false,
        dispositivos_enviados: 0,
        dispositivos_fallidos: 0,
        error: subError?.message ?? 'Usuario no tiene suscripción activa',
      })
      return json({ ok: false, error: 'Usuario no tiene suscripción activa' }, 404)
    }

    const notificationPayload = JSON.stringify({ titulo, mensaje, url, icono, tipo, datos })

    const results = await Promise.allSettled(
      (subs as StoredSubscription[]).map((s) =>
        webpush.sendNotification(s.subscription, notificationPayload, {
          TTL: 60 * 60 * 24, // si el dispositivo está apagado, reintenta hasta 24 h
          urgency: 'normal',
        }),
      ),
    )

    let enviados = 0
    const errores: string[] = []
    const caducados: string[] = []

    results.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        enviados++
        return
      }
      const err = r.reason as { statusCode?: number; body?: string; message?: string }
      // 404/410: la suscripción ya no existe (app desinstalada o permiso revocado)
      if (err.statusCode === 404 || err.statusCode === 410) {
        caducados.push((subs as StoredSubscription[])[i].endpoint)
      }
      errores.push(`${err.statusCode ?? 'ERR'}: ${err.body ?? err.message ?? 'desconocido'}`.slice(0, 200))
    })

    if (caducados.length > 0) {
      await supabase.from('push_subscriptions').delete().in('endpoint', caducados)
    }

    const fallidos = results.length - enviados

    await supabase.from('push_notifications_log').insert({
      ...baseLog,
      enviado: enviados > 0,
      dispositivos_enviados: enviados,
      dispositivos_fallidos: fallidos,
      error: errores.length > 0 ? errores.join(' | ').slice(0, 1000) : null,
    })

    if (enviados === 0) {
      return json({ ok: false, error: 'No se pudo entregar a ningún dispositivo', fallidos }, 502)
    }

    return json({ ok: true, enviados, fallidos, caducados: caducados.length })
  } catch (error) {
    console.error('Error en edge function:', error)
    return json({ error: String(error) }, 500)
  }
})
