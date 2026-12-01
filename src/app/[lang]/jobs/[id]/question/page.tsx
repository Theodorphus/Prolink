import { notFound, redirect } from 'next/navigation'
import { createClient, getUser } from '@/lib/supabase/server'
import AskQuestionForm from '@/components/offers/AskQuestionForm'
import { Card, CardBody } from '@/components/ui/Card'
import { formatCurrency } from '@/lib/utils'
import { isUuid } from '@/lib/validation'
import { getLocale, getT } from '@/i18n/server'
import { localePath } from '@/i18n/config'
import { translateListing } from '@/lib/content-translation'

export async function generateMetadata() {
  const t = await getT()
  return {
    title: t('Ställ en fråga'),
    description: t('Fråga uppdragsgivaren om uppdraget innan du lämnar offert.'),
    robots: { index: false, follow: false },
  }
}

export default async function AskQuestionPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  if (!isUuid(id)) notFound()
  const locale = await getLocale()
  const t = await getT()
  const supabase = await createClient()
  const { data: { user } } = await getUser()

  if (!user) redirect(localePath(locale, `/login?redirect=/jobs/${id}/question`))

  const [{ data: profile }, { data: job }, { data: existing }] = await Promise.all([
    supabase.from('users').select('role').eq('id', user.id).single(),
    supabase.from('jobs').select('id, customer_id, title, description, budget, status, archived_at').eq('id', id).maybeSingle(),
    supabase.from('offers').select('id').eq('job_id', id).eq('provider_id', user.id).maybeSingle(),
  ])

  if (!job) notFound()
  // En fråga eller offert finns redan: samtalet fortsätter i den chatten.
  if (existing) redirect(localePath(locale, `/messages/${existing.id}`))
  if (profile?.role !== 'provider' || job.customer_id === user.id || job.status !== 'open' || job.archived_at) {
    redirect(localePath(locale, `/jobs/${id}`))
  }

  const shown = await translateListing('job', job, locale)

  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="page-heading mb-2 text-2xl">{t('Ställ en fråga')}</h1>
      <p className="mb-6 text-sm leading-6 text-slate-600">
        {t('Undrar du något innan du kan sätta ett pris? Fråga uppdragsgivaren här. När du vet tillräckligt lämnar du offert, och chatten följer med.')}
      </p>

      <Card className="mb-6 border-blue-200 bg-blue-50">
        <CardBody>
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-blue-500">{t('Uppdrag')}</p>
          <p className="font-semibold text-gray-900">{shown.title}</p>
          <p className="mt-1 line-clamp-2 text-sm text-gray-600">{shown.description}</p>
          {job.budget && (
            <p className="mt-2 text-sm font-medium text-blue-600">{t('Budget')}: {formatCurrency(job.budget, locale)}</p>
          )}
        </CardBody>
      </Card>

      <AskQuestionForm jobId={job.id} />
    </div>
  )
}
