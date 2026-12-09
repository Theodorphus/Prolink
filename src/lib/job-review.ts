import 'server-only'

import type { User } from '@supabase/supabase-js'
import { adminEmails, internalEmails } from '@/lib/admin'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * Admin får ett mejl om varje nytt publikt uppdrag från en riktig kund.
 * Frilansare med Premium har redan fått uppdragsmejlet, och övriga får det ett
 * dygn senare. Under tiden kan admin skicka det direkt eller stoppa det i
 * adminpanelen (migration 042). Uppdrag från operatörens egna konton
 * (ADMIN_EMAILS och INTERNAL_EMAILS) ger inget mejl. Uppdraget är redan
 * sparat, så fel loggas bara: det syns ändå i adminpanelen.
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
  const { error } = await admin.from('notification_outbox').upsert(recipients.map(to => ({
    recipient_email: to,
    kind: 'admin_job_review',
    subject: 'Nytt uppdrag att granska',
    body: job.customer_abroad
      ? `${customer?.name || 'En kund'} publicerade ”${job.title}” och anger att de finns utanför Sverige. Mejlet går bara till frilansare som valt att få uppdrag från utlandet: de med Premium har fått det, och övriga får det om ett dygn. I adminpanelen kan du skicka det direkt eller stoppa det.`
      : `${customer?.name || 'En kund'} publicerade ”${job.title}”. Frilansare med Premium har fått mejl om uppdraget, och övriga får det om ett dygn. I adminpanelen kan du skicka det till alla direkt eller stoppa det.`,
    path: '/admin#godkann',
    dedupe_key: `admin_job_review:${job.id}:${to}`,
  })), { onConflict: 'dedupe_key', ignoreDuplicates: true })
  if (error) console.error('[e-post] Admin-notis om nytt uppdrag kunde inte köas:', error.message)
}
