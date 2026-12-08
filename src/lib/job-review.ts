import 'server-only'

import type { User } from '@supabase/supabase-js'
import { adminEmails, internalEmails } from '@/lib/admin'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * Ett publikt uppdrag mejlas till frilansarna först när admin godkänt det
 * (migration 042). Uppdrag från operatörens egna konton (ADMIN_EMAILS och
 * INTERNAL_EMAILS) godkänns direkt. För alla andra får admin ett mejl om att
 * något väntar. Uppdraget är redan sparat, så fel loggas bara: det ligger då
 * kvar som väntande i adminpanelen.
 */
export async function requestJobReview(job: { id: string; title: string }, user: User) {
  const admin = createAdminClient()
  // E-postadressen måste vara bekräftad, som för adminåtkomst: annars kunde
  // någon registrera en intern adress innan den ägs av ett konto.
  const email = user.email?.toLowerCase()
  if (email && user.email_confirmed_at && internalEmails().includes(email)) {
    const { error } = await admin.rpc('review_job_notifications', { p_job_id: job.id, p_approve: true })
    if (error) console.error('[uppdrag] Eget uppdrag kunde inte godkännas:', error.message)
    return
  }

  const recipients = adminEmails()
  if (recipients.length === 0) {
    console.error('[e-post] ADMIN_EMAILS saknas — ingen får veta att ett uppdrag väntar på godkännande.')
    return
  }
  const { data: customer } = await admin.from('users').select('name').eq('id', user.id).maybeSingle()
  const { error } = await admin.from('notification_outbox').upsert(recipients.map(to => ({
    recipient_email: to,
    kind: 'admin_job_review',
    subject: 'Nytt uppdrag att godkänna',
    body: `${customer?.name || 'En kund'} publicerade ”${job.title}”. Frilansarna får mejl om uppdraget först när du godkänt det i adminpanelen.`,
    path: '/admin#godkann',
    dedupe_key: `admin_job_review:${job.id}:${to}`,
  })), { onConflict: 'dedupe_key', ignoreDuplicates: true })
  if (error) console.error('[e-post] Admin-notis om nytt uppdrag kunde inte köas:', error.message)
}
