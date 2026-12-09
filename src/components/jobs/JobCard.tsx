import Link from '@/components/i18n/Link'
import { formatCurrency, formatDate } from '@/lib/utils'
import { getCategoryLabel } from '@/lib/categories'
import CategoryThumb from '@/components/ui/CategoryThumb'
import { getLocale, getT } from '@/i18n/server'
import { isBoosted } from '@/lib/jobs'

export interface JobCardJob {
  id: string
  title: string
  description: string
  budget: number | null
  status?: string | null
  category: string | null
  location: string | null
  work_type: string | null
  /** Uppdragsgivaren finns utanför Sverige. Märks på kortet. */
  customer_abroad?: boolean | null
  created_at: string
  boosted_until?: string | null
  customer?: { name: string } | null
  /** Antal inkomna offerter. Utelämnas när siffran inte kan hämtas säkert. */
  offerCount?: number | null
}

/**
 * Gemensamt uppdragskort. Används på startsidan och i uppdragslistan så att
 * kategorietikett, budget, datum och avsändare presenteras likadant överallt.
 *
 * `variant` styr bara täthet: listan har mer horisontellt utrymme än rutnätet
 * på startsidan.
 */
export default async function JobCard({
  job,
  variant = 'grid',
}: {
  job: JobCardJob
  variant?: 'grid' | 'row'
}) {
  const locale = await getLocale()
  const t = await getT()
  const workType =
    job.work_type === 'remote'
      ? t('På distans')
      : job.work_type === 'onsite'
        ? t('På plats')
        : job.work_type === 'hybrid'
          ? t('Hybrid')
          : null

  const boosted = isBoosted(job)
  const featured = boosted ? (
    <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">{t('Utvalt')}</span>
  ) : null

  const abroad = job.customer_abroad ? (
    <span className="rounded-full bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-600 ring-1 ring-inset ring-slate-200">{t('Uppdragsgivare utomlands')}</span>
  ) : null

  const budget = job.budget ? formatCurrency(job.budget, locale) : t('Öppen budget')

  if (variant === 'row') {
    return (
      <Link href={`/jobs/${job.id}`} className="group block">
        <article className="surface surface-interactive p-6">
          <div className="flex items-start justify-between gap-5">
            <div className="min-w-0 flex-1">
              <div className="mb-2.5 flex items-center gap-3">
                <CategoryThumb category={job.category} size={40} />
                {/* Två rader i stället för en: på mobil delar rubriken bredd
                    med bild och budget, och en rad räckte bara till två ord. */}
                <h3 className="line-clamp-2 text-lg font-bold leading-snug tracking-[-0.02em] text-slate-900 transition-colors group-hover:text-blue-700">
                  {job.title}
                </h3>
              </div>

              <p className="mb-4 line-clamp-2 text-sm leading-6 text-slate-600">{job.description}</p>

              <div className="flex flex-wrap items-center gap-2">
                {featured}
                {abroad}
                {job.category && (
                  <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 ring-1 ring-inset ring-blue-100">
                    {getCategoryLabel(job.category, t)}
                  </span>
                )}
                {workType && (
                  <span className="rounded-full bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-600 ring-1 ring-inset ring-slate-200">
                    {workType}
                  </span>
                )}
                {job.location && (
                  <span className="text-xs font-medium text-slate-500">{job.location}</span>
                )}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-slate-100 pt-3.5 text-xs font-medium text-slate-500">
                <span>{job.customer?.name ?? t('Prolink-kund')}</span>
                <span aria-hidden>·</span>
                <span>{formatDate(job.created_at, locale)}</span>
                {typeof job.offerCount === 'number' && (
                  <>
                    <span aria-hidden>·</span>
                    <span>
                      {job.offerCount} {job.offerCount === 1 ? t('offert') : t('offerter')}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="shrink-0 text-right">
              {job.budget ? (
                <>
                  <p className="text-lg font-black tracking-[-0.02em] text-slate-900">{budget}</p>
                  <p className="mt-0.5 text-xs font-medium text-slate-500">{t('budget')}</p>
                </>
              ) : (
                <span className="inline-flex rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-600 ring-1 ring-inset ring-slate-200">
                  {t('Öppen budget')}
                </span>
              )}
            </div>
          </div>
        </article>
      </Link>
    )
  }

  return (
    <Link href={`/jobs/${job.id}`} className="group block h-full">
      <article className="surface surface-interactive flex h-full flex-col p-6">
        <div className="flex items-start justify-between gap-4">
          <CategoryThumb category={job.category} size={40} />
          <span className="rounded-full bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 ring-1 ring-inset ring-slate-200">
            {budget}
          </span>
        </div>

        {(featured || abroad) && <div className="mt-4 flex flex-wrap gap-2">{featured}{abroad}</div>}

        {job.category && (
          <p className="mt-5 text-xs font-bold uppercase tracking-wider text-blue-700">
            {getCategoryLabel(job.category, t)}
          </p>
        )}

        <h3 className="mt-2 line-clamp-2 text-lg font-black leading-snug tracking-[-0.02em] text-slate-900 transition-colors group-hover:text-blue-700">
          {job.title}
        </h3>

        {/* flex-1 på en omslutande div, se ServiceCard. */}
        <div className="mt-3 flex-1">
          <p className="line-clamp-2 text-sm leading-6 text-slate-600">{job.description}</p>
        </div>

        <div className="mt-6 flex items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs font-semibold text-slate-500">
          <span className="truncate">{job.customer?.name ?? t('Prolink-kund')}</span>
          <span className="shrink-0 text-blue-700">{t('Visa uppdrag →')}</span>
        </div>
      </article>
    </Link>
  )
}
