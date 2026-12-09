import type { Metadata } from 'next'
import { isUuid } from '@/lib/validation'
import Pagination from '@/components/ui/Pagination'
import JsonLd from '@/components/seo/JsonLd'
import { metaDescription, pageMetadata } from '@/lib/seo'
import { absoluteUrl } from '@/lib/site'
import { emptyBeyondLastPage, pageNumber, PAGE_SIZE } from '@/lib/pagination'
import { notFound } from 'next/navigation'
import Link from '@/components/i18n/Link'
import Image from 'next/image'
import { createClient, getUser } from '@/lib/supabase/server'
import { PUBLIC_JOB_FIELDS } from '@/lib/jobs'
import { Card, CardBody } from '@/components/ui/Card'
import { formatCurrency, formatDate } from '@/lib/utils'
import { getCategoryLabel } from '@/lib/categories'
import EditProfileForm from '@/components/profile/EditProfileForm'
import SwitchRoleButton from '@/components/profile/SwitchRoleButton'
import DeleteJobButton from '@/components/jobs/DeleteJobButton'
import ReviewCard from '@/components/reviews/ReviewCard'
import StarRating from '@/components/reviews/StarRating'
import TrustPanel, { type CompanyVerification, type ReferenceRequest } from '@/components/profile/TrustPanel'
import { profileCompleteness, responseTimeLabel, websiteLabel, WORK_MODES } from '@/lib/trust.mjs'
import Portfolio, { type PortfolioItem } from '@/components/profile/Portfolio'
import ProfileCompleteness from '@/components/profile/ProfileCompleteness'
import { getLocale, getT } from '@/i18n/server'
import { localePath } from '@/i18n/config'
import { translateListings } from '@/lib/content-translation'
import PremiumPanel, { type PremiumStatus } from '@/components/profile/PremiumPanel'
import { premiumConfigured } from '@/lib/stripe'
import { subscriptionActive } from '@/lib/premium'

export async function generateMetadata(props: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const params = await props.params
  if (!isUuid(params.id)) notFound()
  const locale = await getLocale()
  const t = await getT()
  const supabase = await createClient()
  const { data } = await supabase.from('users').select('name, bio, role, skills').eq('id', params.id).maybeSingle()
  if (!data?.name) return { title: t('Profil'), robots: { index: false, follow: false } }

  const isProvider = data.role === 'provider'
  const skills = (data.skills ?? []).slice(0, 3).join(', ')
  return {
    ...pageMetadata({
      title: `${data.name} – ${isProvider ? t('Frilansare') : t('Uppdragsgivare')}`,
      description: metaDescription(
        isProvider
          ? (skills ? t('{name} är frilansare på Prolink med kompetens inom {skills}.', { name: data.name, skills }) : t('{name} är frilansare på Prolink.', { name: data.name }))
          : t('{name} är uppdragsgivare på Prolink.', { name: data.name }),
        data.bio,
      ),
      path: `/profile/${params.id}`,
      locale,
    }),
    // Uppdragsgivares profiler är tunna och ingår inte i sitemapen; bara
    // frilansares profiler är avsedda att hittas i sök.
    ...(!isProvider ? { robots: { index: false, follow: true } } : {}),
  }
}

export default async function ProfilePage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string; premium?: string }> }) {
  const searchParams = await props.searchParams
  const page = pageNumber(searchParams.page)
  const params = await props.params
  if (!isUuid(params.id)) notFound()
  const locale = await getLocale()
  const t = await getT()
  const supabase = await createClient()
  const { data: { user } } = await getUser()

  // Endast publika kolumner. Telefon ligger i user_private_profiles bakom egen
  // RLS och hämtas bara för den inloggade ägaren nedan.
  const { data: profile, error: detailError } = await supabase
    .from('users')
    .select('id, role, name, bio, skills, hourly_rate, avatar_url, linkedin_url, website_url, location, work_mode, created_at')
    .eq('id', params.id)
    .single()

  if (detailError && detailError.code !== 'PGRST116') throw new Error('Sidan kunde inte hämtas.')
  if (!profile) notFound()

  const isOwn = user?.id === params.id
  const isProvider = profile.role === 'provider'

  const { data: privateProfile, error: privateError } = isOwn
    ? await supabase
        .from('user_private_profiles')
        .select('phone, email_jobs, email_foreign_jobs, email_messages, notification_categories, locale')
        .eq('user_id', params.id)
        .maybeSingle()
    : { data: null, error: null }

  if (privateError) throw new Error('Dina inställningar kunde inte hämtas.')

  const [{ data: jobs, count: jobCount, error: jobError }, { data: reviews, count: reviewCount, error: reviewError }, { data: services, count: serviceCount, error: serviceError }] = await Promise.all([
    supabase
      .from('jobs')
      .select(PUBLIC_JOB_FIELDS, { count: 'exact' })
      .eq('customer_id', params.id)
      // Arkiverade uppdrag låg kvar med samma papperskorgsikon, så det såg ut
      // som att arkiveringen inte hade fungerat.
      .is('archived_at', null)
      .order('created_at', { ascending: false })
      .order('id').range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1).then(emptyBeyondLastPage),
    // reviews har två främmande nycklar till users, reviewer_id och
    // reviewee_id, så en inbäddning som bara säger users är tvetydig och
    // avvisas av PostgREST med 300, vilket tog ner hela profilsidan.
    supabase
      .from('reviews')
      .select('*, reviewer:users!reviews_reviewer_id_fkey(id, name, avatar_url)', { count: 'exact' })
      .eq('reviewee_id', params.id)
      .order('created_at', { ascending: false }).order('id').range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1).then(emptyBeyondLastPage),
    supabase
      .from('services')
      .select('id, title, description, price, delivery_time, category', { count: 'exact' })
      .eq('provider_id', params.id)
      .order('created_at', { ascending: false }).order('id').range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1).then(emptyBeyondLastPage),
  ])

  if (jobError || reviewError || serviceError) throw new Error('Profilens innehåll kunde inte hämtas.')
  // Premium-rutten visas bara för frilansaren själv, och bara när betalningar är på.
  let premiumStatus: PremiumStatus | null = null
  if (isOwn && isProvider && premiumConfigured()) {
    const { data: subscription } = await supabase.from('premium_subscriptions')
      .select('status, current_period_end, cancel_at_period_end').eq('user_id', params.id).maybeSingle()
    premiumStatus = {
      active: subscriptionActive(subscription),
      cancelAtPeriodEnd: subscription?.cancel_at_period_end ?? false,
      periodEnd: subscription?.current_period_end ?? null,
      hasCustomer: Boolean(subscription),
    }
  }
  const { data: summary, error: summaryError } = await supabase.rpc('review_summary', { p_user_id: params.id }).single()
  if (summaryError) throw new Error('Omdömen kunde inte hämtas.')
  const avgRating = (summary as { average: number | null }).average

  // Förtroendesignaler utanför Prolink: verifierat företag och referenser från
  // tidigare kunder. Ägaren ser dessutom sina egna uppgifter och inbjudningar.
  const [{ data: badgeRows, error: badgeError }, { data: externalReferences, error: externalError }, own, { data: portfolioRows, error: portfolioError }, { data: responseRows }] = await Promise.all([
    supabase.rpc('company_badge', { p_user_id: params.id }),
    supabase.rpc('external_reference_list', { p_user_id: params.id }),
    isOwn && isProvider
      ? Promise.all([supabase.rpc('my_company_verification'), supabase.rpc('my_reference_requests')])
      : Promise.resolve(null),
    supabase.from('portfolio_items').select('id, title, description, url, image_url').eq('user_id', params.id).order('created_at').limit(6),
    isProvider ? supabase.rpc('provider_response_time', { p_user_id: params.id }) : Promise.resolve({ data: null }),
  ])
  if (badgeError || externalError || portfolioError || own?.some(result => result.error)) throw new Error('Profilens referenser kunde inte hämtas.')
  const portfolio = (portfolioRows ?? []) as PortfolioItem[]
  const shownServices = await translateListings('service', services ?? [], locale)
  const shownJobs = await translateListings('job', jobs ?? [], locale)
  const response = (responseRows as { median_hours: number | null; samples: number }[] | null)?.[0]
  const responseTimeText = response ? responseTimeLabel(response.median_hours === null ? null : Number(response.median_hours), response.samples) : null
  const responseTime = responseTimeText ? t(responseTimeText) : null
  const place = [profile.location, isProvider && profile.work_mode ? t(WORK_MODES[profile.work_mode as keyof typeof WORK_MODES]) : null].filter(Boolean).join(' · ')
  const ownCompany = own ? ((own[0].data ?? []) as CompanyVerification[])[0] ?? null : null
  const ownReferences = own ? (own[1].data ?? []) as ReferenceRequest[] : []
  const completeness = own ? profileCompleteness({
    ...profile,
    services: serviceCount ?? 0,
    portfolio: portfolio.length,
    companySubmitted: Boolean(ownCompany && ownCompany.status !== 'rejected'),
    referencesRequested: ownReferences.length,
  }) : null
  const badge = (badgeRows as { company_name: string; f_skatt: boolean }[] | null)?.[0] ?? null
  const references = (externalReferences ?? []) as { id: string; client_name: string; client_company: string | null; rating: number; comment: string | null; submitted_at: string }[]
  const referenceAverage = references.length ? references.reduce((sum, reference) => sum + reference.rating, 0) / references.length : null

  // Strukturerad data bara för frilansare, samma urval som sitemapen.
  const profileData = isProvider ? {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    dateCreated: profile.created_at,
    mainEntity: {
      '@type': 'Person',
      name: profile.name,
      url: absoluteUrl(localePath(locale, `/profile/${profile.id}`)),
      ...(profile.bio ? { description: profile.bio.slice(0, 500) } : {}),
      ...(profile.avatar_url ? { image: profile.avatar_url } : {}),
      ...(profile.skills?.length ? { knowsAbout: profile.skills } : {}),
      ...(profile.linkedin_url || profile.website_url ? { sameAs: [profile.linkedin_url, profile.website_url].filter(Boolean) } : {}),
    },
  } : null

  return (
    <div className="mx-auto max-w-5xl px-4 py-14 sm:px-6">
      {profileData && <JsonLd data={profileData} />}
      <div className="grid gap-8 lg:grid-cols-3">

        <div className="space-y-4">
          <Card>
            <CardBody className="space-y-4 text-center">
              <div className="relative mx-auto flex h-24 w-24 items-center justify-center overflow-hidden rounded-full bg-blue-100 text-3xl font-black text-blue-700">
                {profile.avatar_url ? (
                  <Image
                    src={profile.avatar_url}
                    alt={profile.name}
                    fill
                    sizes="96px"
                    className="object-cover"
                  />
                ) : (
                  profile.name?.[0]?.toUpperCase()
                )}
              </div>

              <div>
                <h1 className="page-heading text-xl">{profile.name}</h1>
                <p className="muted mt-1 text-xs font-semibold uppercase tracking-wider">
                  {isProvider ? t('Frilansare') : t('Uppdragsgivare')}
                </p>
                {badge && (
                  <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-200" title={t('Kontrollerat av Prolink mot Bolagsverket och Skatteverket')}>
                    <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                    {t('Verifierat företag')}{badge.f_skatt ? ` · ${t('F-skatt')}` : ''}
                  </p>
                )}
                {badge && <p className="muted mt-1 text-xs">{badge.company_name}</p>}
                {place && <p className="mt-2 text-sm font-medium text-slate-600">{place}</p>}
                {responseTime && <p className="mt-1 text-xs font-semibold text-emerald-700">{responseTime}</p>}
              </div>

              {avgRating !== null ? (
                <div className="flex flex-col items-center gap-1.5 border-y border-slate-100 py-4">
                  <StarRating value={Math.round(avgRating)} readonly size="sm" />
                  <p className="text-xs font-medium text-slate-600">
                    {t('{rating} av 5', { rating: avgRating.toFixed(1) })} · {reviewCount} {reviewCount === 1 ? t('omdöme') : t('omdömen')}
                  </p>
                </div>
              ) : referenceAverage === null ? (
                <p className="muted border-y border-slate-100 py-4 text-xs">
                  {t('Inga omdömen ännu')}
                </p>
              ) : null}

              {referenceAverage !== null && (
                <a href="#referenser" className={`flex flex-col items-center gap-1.5 border-b border-slate-100 pb-4 ${avgRating === null ? 'border-t pt-4' : ''}`}>
                  <StarRating value={Math.round(referenceAverage)} readonly size="sm" />
                  <span className="text-xs font-medium text-slate-600">
                    {t('{rating} av 5', { rating: referenceAverage.toFixed(1) })} · {references.length} {references.length === 1 ? t('referens') : t('referenser')} {t('från tidigare kunder')}
                  </span>
                </a>
              )}

              {profile.bio && (
                <p className="text-left text-sm leading-6 text-slate-600">{profile.bio}</p>
              )}

              {isProvider && profile.hourly_rate && (
                <div className="rounded-xl bg-slate-50 px-4 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{t('Timpris')}</p>
                  <p className="mt-0.5 text-lg font-black text-slate-900">
                    {formatCurrency(profile.hourly_rate, locale)}<span className="text-sm font-semibold text-slate-500">{t('/tim')}</span>
                  </p>
                </div>
              )}

              {profile.skills && profile.skills.length > 0 && (
                <div className="text-left">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">{t('Kompetenser')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {profile.skills.map((skill: string) => (
                      <span
                        key={skill}
                        className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 ring-1 ring-inset ring-blue-100"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {profile.linkedin_url && (
                <a
                  href={profile.linkedin_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline"
                >
                  <svg className="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
                    <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.064 2.064 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
                  </svg>
                  {t('LinkedIn-profil')}
                </a>
              )}

              {profile.website_url && (
                <a
                  href={profile.website_url}
                  target="_blank"
                  rel="noopener noreferrer nofollow ugc"
                  className="flex items-center justify-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline"
                >
                  <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 21a9 9 0 100-18 9 9 0 000 18zm0 0c2.5-2.4 3.75-5.4 3.75-9S14.5 5.4 12 3m0 18c-2.5-2.4-3.75-5.4-3.75-9S9.5 5.4 12 3M3.6 9h16.8M3.6 15h16.8" />
                  </svg>
                  {websiteLabel(profile.website_url)}
                </a>
              )}

              <p className="muted text-xs">{t('Medlem sedan')} {formatDate(profile.created_at, locale)}</p>

              {/* Kontakt kräver inloggning först när förfrågan skickas,
                  inte för att läsa profilen eller skriva förfrågan. */}
              {!isOwn && isProvider && (
                <Link
                  href={`/jobs/create?provider=${profile.id}`}
                  className="block rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-blue-800 hover:shadow-lg"
                >
                  {t('Skicka förfrågan')}
                </Link>
              )}
            </CardBody>
          </Card>
        </div>

        <div className="space-y-8 lg:col-span-2">

          {completeness && <ProfileCompleteness percent={completeness.percent} missing={completeness.missing} />}

          {premiumStatus && <PremiumPanel status={premiumStatus} justSubscribed={searchParams.premium === 'ok'} />}

          {isOwn && (
            <div id="redigera" className="scroll-mt-24">
            <EditProfileForm
              profile={{
                ...profile,
                ...privateProfile,
                phone: privateProfile?.phone ?? null,
              }}
            />
            </div>
          )}

          {own && (
            <div id="fortroende" className="scroll-mt-24">
              <TrustPanel company={ownCompany} references={ownReferences} />
            </div>
          )}

          {isProvider && <Portfolio userId={profile.id} items={portfolio} editable={isOwn} name={profile.name} />}

          {/* Kontot har en roll i taget, eftersom user_role är ett enum med
              två värden och fjorton ställen i koden grindar på det. Den som
              vill både köpa och sälja byter i stället roll här; befintliga
              uppdrag, tjänster och omdömen påverkas inte av bytet. */}
          {isOwn && (
            <section className="rounded-panel border border-line-soft bg-surface-card p-6">
              <h2 className="font-bold text-slate-900">
                {isProvider ? t('Vill du också köpa tjänster?') : t('Vill du också erbjuda tjänster?')}
              </h2>
              <p className="muted mt-1.5 text-sm font-medium">
                {isProvider
                  ? t('Byt till uppdragsgivare för att publicera uppdrag och ta emot offerter. Dina tjänster döljs för andra tills du byter tillbaka, och dina omdömen finns kvar.')
                  : t('Byt till frilansare för att lägga upp tjänster och lämna offerter på uppdrag. Dina uppdrag och omdömen finns kvar.')}
              </p>
              <div className="mt-4">
                <SwitchRoleButton currentRole={profile.role} userId={profile.id} />
              </div>
            </section>
          )}

          {/* En tidigare leverantör kan inte ta emot förfrågningar, eftersom
              databasen kräver leverantörsrollen hos mottagaren. Tjänsterna
              visas därför bara för ägaren tills hen byter tillbaka. */}
          {(isProvider || (isOwn && services && services.length > 0)) && (
            <section id="tjanster" className="scroll-mt-24">
              <div className="mb-4 flex items-end justify-between gap-4">
                <h2 className="page-heading text-xl">
                  {isOwn ? t('Dina tjänster') : t('Tjänster')}
                </h2>
                {isOwn && isProvider && (
                  <Link href="/services/create" className="text-sm font-semibold text-blue-700 hover:underline">
                    {t('Ny tjänst')}
                  </Link>
                )}
              </div>

              {!isProvider && (
                <p className="muted mb-4 text-sm font-medium">
                  {t('Dina tjänster är dolda för andra medan du är uppdragsgivare. Byt tillbaka till frilansare för att visa dem igen.')}
                </p>
              )}

              {services && services.length > 0 ? (
                <div className="grid gap-3.5 sm:grid-cols-2">
                  {shownServices.map((service) => (
                    <Link key={service.id} href={`/services/${service.id}`} className="group block">
                      <article className="surface surface-interactive flex h-full flex-col gap-2.5 p-5">
                        {service.category && (
                          <span className="self-start rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 ring-1 ring-inset ring-blue-100">
                            {getCategoryLabel(service.category, t)}
                          </span>
                        )}
                        <h3 className="font-bold tracking-[-0.02em] text-slate-900 transition-colors group-hover:text-blue-700">
                          {service.title}
                        </h3>
                        {/* flex-1 på en omslutande div, se ServiceCard. */}
                        <div className="flex-1">
                          <p className="line-clamp-2 text-sm leading-6 text-slate-600">{service.description}</p>
                        </div>
                        <div className="flex items-end justify-between border-t border-slate-100 pt-3">
                          <p className="font-black text-slate-900">{formatCurrency(service.price, locale)}</p>
                          <p className="text-xs font-medium text-slate-500">{service.delivery_time}</p>
                        </div>
                      </article>
                    </Link>
                  ))}
                </div>
              ) : (
                <div className="surface px-6 py-10 text-center">
                  <p className="muted text-sm">
                    {isOwn
                      ? t('Du har inte publicerat några tjänster ännu.')
                      : t('Den här frilansaren har inga publicerade tjänster ännu.')}
                  </p>
                  {isOwn && (
                    <Link
                      href="/services/create"
                      className="mt-4 inline-flex rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-800"
                    >
                      {t('Publicera en tjänst')}
                    </Link>
                  )}
                </div>
              )}
            </section>
          )}

          {(!isProvider || isOwn || (jobs && jobs.length > 0)) && (
            <section>
              <div className="mb-4 flex items-end justify-between gap-4">
                <h2 className="page-heading text-xl">
                  {isOwn ? t('Dina uppdrag') : t('Publicerade uppdrag')}
                </h2>
                {isOwn && (
                  <Link href="/jobs/create" className="text-sm font-semibold text-blue-700 hover:underline">
                    {t('Nytt uppdrag')}
                  </Link>
                )}
              </div>

              {jobs && jobs.length > 0 ? (
                <div className="space-y-3">
                  {shownJobs.map((job) => (
                    <Card key={job.id}>
                      <CardBody className="flex items-center justify-between gap-4">
                        <Link href={`/jobs/${job.id}`} className="group min-w-0 flex-1">
                          <h3 className="truncate font-semibold text-slate-900 transition-colors group-hover:text-blue-700">
                            {job.title}
                          </h3>
                          <p className="muted mt-0.5 text-xs">{formatDate(job.created_at, locale)}</p>
                        </Link>
                        <div className="flex shrink-0 items-center gap-3">
                          <span
                            className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${
                              job.status === 'open'
                                ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                                : 'bg-slate-50 text-slate-600 ring-slate-200'
                            }`}
                          >
                            {job.status === 'open' ? t('Öppet') : t('Stängt')}
                          </span>
                          {isOwn && <DeleteJobButton jobId={job.id} compact />}
                        </div>
                      </CardBody>
                    </Card>
                  ))}
                </div>
              ) : (
                <div className="surface px-6 py-10 text-center">
                  <p className="muted text-sm">
                    {isOwn ? t('Du har inte publicerat några uppdrag ännu.') : t('Inga publicerade uppdrag ännu.')}
                  </p>
                </div>
              )}
            </section>
          )}

          {references.length > 0 && (
            <section id="referenser" className="scroll-mt-24">
              <h2 className="page-heading text-xl">{t('Referenser från tidigare kunder')} ({references.length})</h2>
              {/* Lagen kräver att det framgår hur omdömen kontrolleras. */}
              <p className="muted mb-4 mt-1 text-sm">
                {t('Lämnade av kunder som {name} bjudit in via e-post. Prolink har kontrollerat att omdömet kom från kundens e-postadress, men inte att uppdraget utfördes via Prolink.', { name: profile.name })}
              </p>
              <div className="surface divide-y divide-slate-100 px-6">
                {references.map(reference => (
                  <div key={reference.id} className="py-4">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-gray-900">
                        {reference.client_name}{reference.client_company ? `, ${reference.client_company}` : ''}
                      </p>
                      <span className="shrink-0 text-xs text-gray-500">{formatDate(reference.submitted_at, locale)}</span>
                    </div>
                    <StarRating value={reference.rating} readonly size="sm" />
                    <p className="mt-1 text-xs font-medium text-slate-500">{t('Extern kund · verifierad via e-post')}</p>
                    {reference.comment && <p className="mt-2 text-sm leading-relaxed text-gray-600">{reference.comment}</p>}
                  </div>
                ))}
              </div>
            </section>
          )}

          <section>
            <h2 className="page-heading mb-4 text-xl">
              {t('Omdömen')}{(reviewCount ?? 0) > 0 ? ` (${reviewCount})` : ''}
            </h2>
            {reviews && reviews.length > 0 ? (
              <div className="surface divide-y divide-slate-100 px-6">
                {reviews.map((review) => (
                  <ReviewCard key={review.id} review={{ ...review, reviewer: Array.isArray(review.reviewer) ? review.reviewer[0] : review.reviewer }} />
                ))}
              </div>
            ) : (
              <div className="surface px-6 py-10 text-center">
                <p className="muted text-sm">
                  {t('Inga omdömen ännu. Omdömen kan bara lämnas efter ett genomfört uppdrag.')}
                </p>
              </div>
            )}
          </section>
        </div>

      </div>
      <Pagination page={page} total={Math.max(jobCount ?? 0, reviewCount ?? 0, isProvider || isOwn ? serviceCount ?? 0 : 0)} pageSize={PAGE_SIZE} pathname={`/profile/${params.id}`} params={searchParams} />
    </div>
  )
}
