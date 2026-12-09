import { notFound, redirect } from 'next/navigation'
import { createClient, getUser } from '@/lib/supabase/server'
import { isUuid } from '@/lib/validation'
import EditJobForm from '@/components/jobs/EditJobForm'
import { getLocale, getT } from '@/i18n/server'
import { localePath } from '@/i18n/config'

export async function generateMetadata() {
  return { title: (await getT())('Redigera uppdrag'), robots: { index: false, follow: false } }
}

export default async function EditJobPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  if (!isUuid(id)) notFound()
  const locale = await getLocale()
  const t = await getT()
  const { data: { user } } = await getUser()
  if (!user) redirect(localePath(locale, `/login?redirect=/jobs/${id}/edit`))

  const supabase = await createClient()
  const { data: job, error } = await supabase
    .from('jobs')
    .select('id, customer_id, requested_provider_id, title, description, category, budget, location, work_type, customer_abroad, status, archived_at')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new Error('Uppdraget kunde inte hämtas.')
  if (!job || job.customer_id !== user.id) notFound()
  // Databasen nekar redigering av stängda uppdrag; sidan visar då uppdraget i stället.
  if (job.status !== 'open' || job.archived_at) redirect(localePath(locale, `/jobs/${id}`))

  const { count: offerCount } = await supabase
    .from('offers')
    .select('id', { count: 'exact', head: true })
    .eq('job_id', id)
    .neq('status', 'question')

  return (
    <div className="max-w-2xl mx-auto px-4 py-10">
      <div className="mb-8">
        <h1 className="text-3xl font-black text-gray-900 mb-2">{t('Redigera uppdrag')}</h1>
        <p className="text-gray-500">{t('Ändringarna syns direkt för alla som besöker uppdraget.')}</p>
      </div>
      {offerCount ? (
        <div role="note" className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {offerCount === 1 ? t('En leverantör har') : t('{count} leverantörer har', { count: offerCount })} {t('redan lämnat offert utifrån den nuvarande beskrivningen.')}{' '}
          {t('Uppdraget märks som redigerat, men stämmer en offert inte längre kan du skriva till leverantören i chatten.')}
        </div>
      ) : null}
      <EditJobForm
        jobId={job.id}
        askOrigin={!job.requested_provider_id}
        defaults={{
          title: job.title,
          description: job.description,
          category: job.category ?? undefined,
          budget: job.budget ? String(job.budget) : undefined,
          location: job.location ?? undefined,
          work_type: job.work_type ?? undefined,
          customer_origin: job.customer_abroad ? 'abroad' : 'sweden',
        }}
      />
    </div>
  )
}
