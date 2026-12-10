import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildAdminInsights, parseEmailList } from '../src/lib/admin-insights.mjs'

const now = Date.parse('2026-10-01T12:00:00Z')
const daysAgo = days => new Date(now - days * 86_400_000).toISOString()
const user = (id, role, created_at, extra = {}) => ({ id, role, name: id, bio: null, skills: null, avatar_url: null, created_at, ...extra })

function fixture() {
  return {
    internalEmails: ['theo@example.com'],
    authUsers: [
      { id: 'theo', email: 'Theo@Example.com', email_confirmed_at: daysAgo(90) },
      { id: 'early', email: 'early@example.com', email_confirmed_at: daysAgo(60) },
      { id: 'late', email: 'late@example.com', email_confirmed_at: null, app_metadata: { provider: 'google' } },
      { id: 'buyer', email: 'buyer@example.com', email_confirmed_at: daysAgo(40) },
    ],
    users: [
      user('theo', 'customer', daysAgo(90)),
      user('early', 'provider', daysAgo(60), { bio: 'Hej', skills: ['React'], avatar_url: 'x' }),
      user('late', 'provider', daysAgo(3)),
      user('buyer', 'customer', daysAgo(40)),
    ],
    privateProfiles: [{ user_id: 'late', email_jobs: false, notification_categories: [] }],
    jobs: [
      { id: 'fake', customer_id: 'theo', requested_provider_id: null, service_id: null, title: 'Påhittat', category: 'design', budget: 5000, status: 'open', archived_at: null, created_at: daysAgo(30) },
      { id: 'real', customer_id: 'buyer', requested_provider_id: 'early', service_id: 'svc', title: 'Riktig förfrågan', category: 'webbutveckling', budget: null, status: 'open', archived_at: null, created_at: daysAgo(5) },
    ],
    offers: [
      { id: 'o1', job_id: 'fake', provider_id: 'early', price: 4000, price_type: 'fixed', status: 'pending', customer_read_at: null, created_at: daysAgo(20) },
    ],
    messages: [
      { offer_id: 'o1', sender_id: 'early', created_at: daysAgo(19) },
      { offer_id: 'o1', sender_id: 'theo', created_at: daysAgo(19) },
    ],
    services: [{ id: 'svc', provider_id: 'early', title: 'Webbplats', category: 'webbutveckling', price: 9000, created_at: daysAgo(50) }],
    reviews: [],
    outbox: [
      { kind: 'job', path: '/jobs/fake', sent_at: daysAgo(30), attempts: 1, created_at: daysAgo(30) },
      { kind: 'inquiry', path: '/jobs/real', sent_at: null, attempts: 8, created_at: daysAgo(5) },
    ],
  }
}

test('admin email lists are trimmed, lower-cased and tolerate separators', () => {
  assert.deepEqual(parseEmailList(' A@x.se, b@y.se;c@z.se \n'), ['a@x.se', 'b@y.se', 'c@z.se'])
  assert.deepEqual(parseEmailList(undefined), [])
})

test('internal accounts are excluded from demand but offers on their jobs count as interest', () => {
  const insights = buildAdminInsights(fixture(), now)
  assert.equal(insights.kpis.externalCustomers, 1)
  assert.equal(insights.kpis.externalProviders, 2)
  assert.equal(insights.kpis.externalInquiries, 1)
  assert.equal(insights.kpis.externalPublicJobs, 0)
  assert.equal(insights.kpis.internalJobs, 1)
  assert.equal(insights.kpis.realOffersOnInternalJobs, 1)
  assert.equal(insights.kpis.realOffersOnExternalJobs, 0)
  assert.equal(insights.kpis.realMessages, 1)
  assert.deepEqual(insights.internalJobs.map(job => job.id), ['fake'])
  assert.equal(insights.people.find(person => person.id === 'theo').internal, true)
})

test('jobs report notifications and providers who joined after publication', () => {
  const [fake] = buildAdminInsights(fixture(), now).internalJobs
  assert.equal(fake.notifiedDelivered, 1)
  assert.equal(fake.providersJoinedAfter, 1)
  assert.equal(fake.offers[0].messages, 2)
  assert.equal(fake.offers[0].providerName, 'early')
})

test('alerts surface failed mail, missing demand and unconfirmed accounts', () => {
  const input = fixture()
  input.users[3].created_at = daysAgo(45)
  const insights = buildAdminInsights(input, now)
  const text = insights.alerts.map(alert => alert.text).join('\n')
  assert.equal(insights.alerts[0].level, 'critical')
  assert.match(text, /misslyckats åtta gånger/)
  assert.match(text, /Inga nya uppdragsgivare de senaste 30 dagarna, men 1 nya frilansare/)
  assert.match(text, /väntat mer än två dygn utan offert/)
  assert.match(text, /1 konton har inte bekräftat/)
  assert.match(text, /1 frilansare har stängt av mejl/)
})

test('profile gaps, services and weekly buckets are computed', () => {
  const insights = buildAdminInsights(fixture(), now)
  assert.deepEqual(insights.people.find(person => person.id === 'late').missing, ['profilbild', 'beskrivning', 'kompetenser', 'tjänst'])
  assert.deepEqual(insights.people.find(person => person.id === 'early').missing, [])
  assert.equal(insights.services[0].inquiries, 1)
  assert.equal(insights.weekly.length, 8)
  assert.equal(insights.weekly.at(-1).providers, 1)
  assert.equal(insights.funnels.providers[1].count, 1)
  assert.ok(insights.events.every(event => !/Hej/.test(event.text)))
})

test('förfrågningar visar tjänsten och länkar till adminens läsvy', () => {
  const insights = buildAdminInsights(fixture(), now)
  const [inquiry] = insights.externalJobs
  assert.equal(inquiry.serviceTitle, 'Webbplats')
  assert.equal(inquiry.href, '/admin/forfragan/real')
  assert.equal(insights.internalJobs[0].href, '/jobs/fake')
  const event = insights.events.find(item => item.kind === 'inquiry')
  assert.equal(event.href, '/admin/forfragan/real')
  assert.match(event.text, /till early om tjänsten Webbplats: Riktig förfrågan/)
  assert.equal(insights.recent.offers[0].jobHref, '/jobs/fake')
})

test('accounts that cannot sign in are internal, not real customers', () => {
  const input = fixture()
  input.users.push(user('seeded', 'customer', daysAgo(120)))
  const insights = buildAdminInsights(input, now)
  const seeded = insights.people.find(person => person.id === 'seeded')
  assert.equal(seeded.internal, true)
  assert.equal(seeded.noLogin, true)
  assert.equal(insights.kpis.externalCustomers, 1)
  assert.match(insights.alerts.map(alert => alert.text).join('\n'), /1 konton saknar fungerande inloggning/)
  assert.equal(insights.externalJobs[0].customerEmail, 'buyer@example.com')
})

test('senaste aktiviteten listar nyast först och räknar bara externa senaste veckan', () => {
  const { recent } = buildAdminInsights(fixture(), now)
  assert.deepEqual(recent.signups.map(p => p.id), ['late', 'buyer', 'early', 'theo'])
  assert.equal(recent.signups7d, 1)
  assert.equal(recent.offers[0].jobTitle, 'Påhittat')
  assert.equal(recent.offers[0].customerName, 'theo')
  assert.equal(recent.offers7d, 0)
  assert.equal(recent.conversations.length, 1)
})

test('en fråga före offert är en konversation men räknas inte som offert', () => {
  const input = fixture()
  input.offers.push({ id: 'q1', job_id: 'real', provider_id: 'early', price: null, price_type: 'fixed', status: 'question', customer_read_at: null, created_at: daysAgo(2) })
  input.messages.push({ offer_id: 'q1', sender_id: 'early', created_at: daysAgo(2) })
  const insights = buildAdminInsights(input, now)
  assert.equal(insights.kpis.realOffersOnExternalJobs, 0)
  assert.equal(insights.externalJobs.find(job => job.id === 'real').offers.length, 0)
  assert.deepEqual(insights.recent.offers.map(offer => offer.id), ['o1'])
  assert.equal(insights.people.find(person => person.id === 'early').offers, 1)
  const question = insights.events.find(event => event.kind === 'question')
  assert.equal(question.href, '/admin/konversation/q1')
  assert.ok(insights.recent.conversations.some(row => row.href === '/admin/konversation/q1' && /Riktig förfrågan/.test(row.text)))
})

test('premium följer samma regel som databasen och räknar bara riktiga användare', () => {
  const input = fixture()
  const sub = (user_id, status, current_period_end, extra = {}) => ({ user_id, stripe_customer_id: `cus_${user_id}`, status, current_period_end, cancel_at_period_end: false, updated_at: daysAgo(1), ...extra })
  input.premiumSubscriptions = [
    sub('theo', 'active', daysAgo(-20)),
    sub('early', 'active', daysAgo(-10), { cancel_at_period_end: true }),
    sub('late', 'none', null, { updated_at: daysAgo(2) }),
    sub('buyer', 'active', daysAgo(2)),
  ]
  const { premium, people, alerts } = buildAdminInsights(input, now)
  const state = Object.fromEntries(premium.rows.map(row => [row.userId, row.state]))
  assert.deepEqual(state, { theo: 'active', early: 'cancelling', late: 'started', buyer: 'expired' })
  assert.deepEqual(premium.rows.map(row => row.userId), ['theo', 'early', 'buyer', 'late'])
  assert.equal(premium.rows[0].internal, true)
  assert.equal(premium.members, 1)
  assert.equal(premium.cancelling, 1)
  assert.equal(premium.started, 1)
  assert.equal(people.find(p => p.id === 'early').premium, true)
  assert.equal(people.find(p => p.id === 'buyer').premium, false)
  assert.ok(!alerts.some(alert => /Premium/.test(alert.text)))

  input.premiumSubscriptions = [sub('early', 'past_due', daysAgo(1))]
  const failed = buildAdminInsights(input, now)
  assert.equal(failed.premium.rows[0].state, 'failed')
  assert.equal(failed.premium.members, 0)
  assert.match(failed.alerts.map(alert => alert.text).join('\n'), /1 Premium-medlem har en misslyckad betalning/)
})

test('utan premiumrader blir listan tom', () => {
  const { premium } = buildAdminInsights(fixture(), now)
  assert.deepEqual(premium, { rows: [], members: 0, cancelling: 0, failed: 0, started: 0 })
})

test('nya uppdrag listas medan mejlet till gratiskonton väntar, och stoppade kan skickas ändå', () => {
  const input = fixture()
  input.privateProfiles = [
    { user_id: 'late', email_jobs: false, notification_categories: [] },
    { user_id: 'early', email_jobs: true, notification_categories: ['design', 'juridik'] },
  ]
  const job = (id, title, extra = {}) => ({ id, customer_id: 'buyer', requested_provider_id: null, service_id: null, title, category: 'design', budget: null, status: 'open', archived_at: null, created_at: daysAgo(1), ...extra })
  input.jobs.push(job('wait', 'Väntar'), job('gone', 'Stängt', { status: 'closed' }), job('stop', 'Bluff', { category: 'juridik' }), job('early-sent', 'Skickat i förtid'))
  const later = hours => new Date(now + hours * 3_600_000).toISOString()
  input.outbox.push(
    { kind: 'job', path: '/jobs/wait', sent_at: daysAgo(1), attempts: 1, available_at: daysAgo(1), created_at: daysAgo(1) },
    { kind: 'job', path: '/jobs/wait', sent_at: null, attempts: 0, available_at: later(5), created_at: daysAgo(1) },
    { kind: 'job', path: '/jobs/wait', sent_at: null, attempts: 0, available_at: later(3), created_at: daysAgo(1) },
    { kind: 'job', path: '/jobs/gone', sent_at: null, attempts: 0, available_at: later(3), created_at: daysAgo(1) },
    { kind: 'job', path: '/jobs/early-sent', sent_at: daysAgo(1), attempts: 1, available_at: daysAgo(1), created_at: daysAgo(1) },
  )
  input.jobReviews = [
    { job_id: 'stop', status: 'rejected', reviewed_at: daysAgo(1) },
    { job_id: 'early-sent', status: 'approved', reviewed_at: daysAgo(1) },
  ]
  const insights = buildAdminInsights(input, now)
  assert.deepEqual(insights.pendingJobReviews.map(row => [row.id, row.recipients, row.notifiedDelivered, row.waitingUntil]), [['wait', 2, 1, later(3)]])
  // early bevakar juridik, late har stängt av uppdragsmejl.
  assert.deepEqual(insights.stoppedJobReviews.map(row => [row.id, row.recipients]), [['stop', 1]])
  assert.match(insights.alerts.map(alert => alert.text).join('\n'), /1 nytt uppdrag väntar på granskning under Nya uppdrag högst upp, 1 med mejl som går ut/)
  assert.equal(insights.externalJobs.find(row => row.id === 'early-sent').notificationReview, 'approved')
  assert.equal(insights.externalJobs.find(row => row.id === 'real').notificationReview, null)
})

test('ett nytt uppdrag från en riktig kund listas en vecka även när inga mejl väntar', () => {
  const input = fixture()
  const job = (id, extra = {}) => ({ id, customer_id: 'buyer', requested_provider_id: null, service_id: null, title: id, category: 'design', budget: null, status: 'open', archived_at: null, created_at: daysAgo(1), ...extra })
  input.jobs.push(
    // Ingen har valt uppdrag från utlandet, så inget mejl köades.
    job('abroad', { customer_abroad: true }),
    // Bara frilansare med Premium bevakar kategorin, och de har redan fått mejlet.
    job('premium-only', { created_at: daysAgo(2) }),
    job('old', { created_at: daysAgo(8) }),
    job('approved'),
    job('removed', { status: 'closed', archived_at: daysAgo(0) }),
    job('own', { customer_id: 'theo' }),
  )
  input.outbox.push({ kind: 'job', path: '/jobs/premium-only', sent_at: daysAgo(2), attempts: 1, available_at: daysAgo(2), created_at: daysAgo(2) })
  input.jobReviews = [{ job_id: 'approved', status: 'approved', reviewed_at: daysAgo(1) }]
  const insights = buildAdminInsights(input, now)
  assert.deepEqual(insights.pendingJobReviews.map(row => [row.id, row.recipients, row.notifiedQueued]), [['premium-only', 0, 1], ['abroad', 0, 0]])
  assert.match(insights.alerts.map(alert => alert.text).join('\n'), /2 nya uppdrag väntar på granskning under Nya uppdrag högst upp\./)
})

test('ett stoppat uppdrag från utlandet skickas bara till frilansare som valt sådana', () => {
  const input = fixture()
  input.privateProfiles = [
    { user_id: 'late', email_jobs: true, email_foreign_jobs: true, notification_categories: [] },
    { user_id: 'early', email_jobs: true, notification_categories: [] },
  ]
  const job = (id, extra = {}) => ({ id, customer_id: 'buyer', requested_provider_id: null, service_id: null, title: id, category: 'design', budget: null, status: 'open', archived_at: null, created_at: daysAgo(1), ...extra })
  input.jobs.push(job('abroad', { customer_abroad: true }), job('home'))
  input.jobReviews = [
    { job_id: 'abroad', status: 'rejected', reviewed_at: daysAgo(1) },
    { job_id: 'home', status: 'rejected', reviewed_at: daysAgo(1) },
  ]
  const insights = buildAdminInsights(input, now)
  const stopped = Object.fromEntries(insights.stoppedJobReviews.map(row => [row.id, [row.abroad, row.recipients]]))
  assert.deepEqual([stopped.abroad, stopped.home], [[true, 1], [false, 2]])
  assert.deepEqual(insights.people.filter(p => p.role === 'provider').map(p => [p.id, p.foreignJobEmails]).sort(), [['early', false], ['late', true]])
})
