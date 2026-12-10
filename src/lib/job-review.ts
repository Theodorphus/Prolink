import 'server-only'

import type { User } from '@supabase/supabase-js'
import { adminEmails, internalEmails } from '@/lib/admin'
import { createAdminClient } from '@/lib/supabase/admin'
import { adminJobReviewBody } from '@/lib/job-review-text.mjs'

/**
 * Admin får ett mejl om varje nytt publikt uppdrag från en riktig kund.
 * Frilansare med Premium har redan fått uppdragsmejlet, och övriga får det ett
 * dygn senare. Under tiden kan admin skicka det direkt eller stoppa det i
 * adminpanelen (migration 042), och uppdraget kan tas bort där. Mejlet säger
 * hur många som får uppdragsmejlet, eftersom ett uppdrag från utlandet kan
 * sakna mottagare. Uppdrag från operatörens egna konton (ADMIN_EMAILS och
 * INTERNAL_EMAILS) ger inget mejl. Uppdraget är redan sparat, så fel loggas
 * bara: det syns ändå i adminpanelen.
 */
export async function notifyAdminsOfJob(job: { id: string; title: string; customer_abroad?: boolean }, user: User) {
  // E-postadressen måste vara bekräftad, som för adminåtkomst: annars kunde
  // någon registrera en intern adress för att slippa granskas.
  const email = user.email?.toLowerCase()
  if (email && user.email_confirmed_at && internalEmails().includes(email)) return

  const recipients = adminEmails()
  if (recipients.length === 0) {
    console.error('[e-post] ADMIN_EMAILS saknas — ingen får veta att ett nytt uppdrag kan granskas.')
    return
  }
  const admin = createAdminClient()
  const { data: customer } = await admin.from('users').select('name').eq('id', user.id).maybeSingle()
  // Uppdragsmejlen köades av triggern när uppdraget sparades. De till
  // gratiskonton väntar på dygnet (033).
  const { data: queued, error: queueError } = await admin.from('notification_outbox').select('available_at').eq('kind', 'job').eq('path', `/jobs/${job.id}`)
  if (queueError) console.error('[e-post] Uppdragsmejlen kunde inte räknas för admin-notisen:', queueError.message)
  const now = Date.now()
  const waiting = queued?.filter(row => Date.parse(row.available_at) > now).length ?? 0
  const mail = queued ? { sent: queued.length - waiting, waiting } : null
  const body = adminJobReviewBody({ customerName: customer?.name ?? null, title: job.title, abroad: Boolean(job.customer_abroad), mail })
  const { error } = await admin.from('notification_outbox').upsert(recipients.map(to => ({
    recipient_email: to,
    kind: 'admin_job_review',
    subject: 'Nytt uppdrag att granska',
    body,
    path: '/admin#godkann',
    dedupe_key: `admin_job_review:${job.id}:${to}`,
  })), { onConflict: 'dedupe_key', ignoreDuplicates: true })
  if (error) console.error('[e-post] Admin-notis om nytt uppdrag kunde inte köas:', error.message)
}
