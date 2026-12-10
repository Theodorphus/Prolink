export interface AdminInsightsInput {
  users: { id: string; role: 'customer' | 'provider'; name: string; bio: string | null; skills: string[] | null; avatar_url: string | null; created_at: string }[]
  authUsers: { id: string; email?: string | null; last_sign_in_at?: string | null; email_confirmed_at?: string | null; app_metadata?: { provider?: string } }[]
  privateProfiles: { user_id: string; email_jobs: boolean; email_foreign_jobs?: boolean; notification_categories: string[] }[]
  jobs: { id: string; customer_id: string; requested_provider_id: string | null; service_id: string | null; title: string; category: string | null; budget: number | null; status: 'open' | 'closed'; archived_at: string | null; created_at: string; customer_abroad?: boolean }[]
  offers: { id: string; job_id: string; provider_id: string; price: number | null; price_type: 'fixed' | 'hourly'; status: string; customer_read_at: string | null; created_at: string }[]
  messages: { offer_id: string; sender_id: string; created_at: string }[]
  services: { id: string; provider_id: string; title: string; category: string | null; price: number; created_at: string }[]
  reviews: { offer_id: string; reviewer_id: string; reviewee_id: string; rating: number; created_at: string }[]
  outbox: { kind: string; path: string; sent_at: string | null; attempts: number; available_at?: string; created_at: string }[]
  premiumSubscriptions?: { user_id: string; stripe_customer_id: string; status: string; current_period_end: string | null; cancel_at_period_end: boolean; updated_at: string }[]
  jobReviews?: { job_id: string; status: JobNotificationReview; reviewed_at: string }[]
  internalEmails: string[]
}

/** Admins beslut om mejlet till frilansarna om ett publikt uppdrag (migration 042): skickat i förtid eller stoppat. */
export type JobNotificationReview = 'approved' | 'rejected'

/**
 * active: betalar och förnyas. cancelling: uppsagd men gäller periodens slut.
 * failed: betalningen misslyckades (past_due, unpaid), förmånerna är släckta.
 * expired: Stripe sa aktiv men perioden har passerat utan besked, ger inte Premium.
 * started: öppnade betalningen men slutförde den aldrig. ended: avslutad.
 */
export type AdminPremiumState = 'active' | 'cancelling' | 'failed' | 'expired' | 'started' | 'ended'

export interface AdminPremium {
  userId: string
  name: string
  email: string | null
  internal: boolean
  state: AdminPremiumState
  /** Stripes egen status, som den webhooken senast skrev. */
  status: string
  currentPeriodEnd: string | null
  updatedAt: string
  stripeCustomerId: string
}

export interface AdminPerson {
  id: string
  name: string
  email: string | null
  role: 'customer' | 'provider'
  internal: boolean
  noLogin: boolean
  createdAt: string
  lastSignInAt: string | null
  emailConfirmed: boolean
  signInMethod: 'Google' | 'E-post'
  services: number
  offers: number
  jobs: number
  jobEmails: boolean | null
  /** Vill ha mejl även om uppdrag från utlandet (migration 043). null för uppdragsgivare. */
  foreignJobEmails: boolean | null
  premium: boolean
  categories: string[]
  missing: string[]
}

export interface AdminOffer {
  id: string
  providerId: string
  providerName: string
  providerInternal: boolean
  price: number
  priceType: 'fixed' | 'hourly'
  status: string
  createdAt: string
  customerRead: boolean
  messages: number
}

export interface AdminJob {
  id: string
  title: string
  category: string | null
  budget: number | null
  status: 'open' | 'closed' | 'archived'
  direct: boolean
  /** Uppdragsgivaren anger att den finns utanför Sverige (migration 043). */
  abroad: boolean
  /** Adminens läsvy för en förfrågan, annars den publika uppdragssidan. */
  href: string
  serviceId: string | null
  serviceTitle: string | null
  createdAt: string
  customerId: string
  customerName: string
  customerEmail: string | null
  requestedProviderName: string | null
  notifiedQueued: number
  notifiedDelivered: number
  /** Uppdragsmejl som väntar på dygnsfördröjningen för gratiskonton, och när det första går ut. */
  notifiedWaiting: number
  waitingUntil: string | null
  /** Null om admin inte fattat något beslut om mejlet. */
  notificationReview: JobNotificationReview | null
  providersJoinedAfter: number
  offers: AdminOffer[]
}

export type AdminJobReview = AdminJob & { customerInternal: boolean; recipients: number }

export interface AdminAlert {
  level: 'critical' | 'warning' | 'info'
  text: string
}

export interface AdminEvent {
  at: string
  kind: 'user' | 'job' | 'inquiry' | 'offer' | 'question' | 'service' | 'review' | 'message'
  text: string
  href: string | null
  internal: boolean
}

export interface AdminInsights {
  kpis: {
    externalUsers: number
    externalUsers7d: number
    externalProviders: number
    externalProviders30d: number
    externalCustomers: number
    externalCustomers30d: number
    externalPublicJobs: number
    externalInquiries: number
    internalJobs: number
    realOffers: number
    realOffersOnInternalJobs: number
    realOffersOnExternalJobs: number
    providersWhoOffered: number
    wonDeals: number
    services: number
    realMessages: number
    reviews: number
  }
  alerts: AdminAlert[]
  recent: {
    signups7d: number
    offers7d: number
    messages7d: number
    signups: { id: string; name: string; email: string | null; role: 'customer' | 'provider'; internal: boolean; createdAt: string }[]
    offers: { id: string; jobId: string; jobHref: string; jobTitle: string; customerName: string; providerId: string; providerName: string; internal: boolean; price: number; priceType: 'fixed' | 'hourly'; status: string; customerRead: boolean; createdAt: string }[]
    conversations: AdminEvent[]
  }
  funnels: { providers: { label: string; count: number }[]; customers: { label: string; count: number }[] }
  categories: { category: string | null; services: number; providers: number; subscribers: number; externalJobs: number; internalJobs: number; offers: number }[]
  weekly: { start: string; customers: number; providers: number; jobs: number; services: number; offers: number; messages: number }[]
  notifications: { sent7d: number; pending: number; failed: number; oldestPending: string | null; retrying: number }
  /** Alla rader, interna märkta. Siffrorna räknar bara riktiga användare. */
  premium: { rows: AdminPremium[]; members: number; cancelling: number; failed: number; started: number }
  people: AdminPerson[]
  internalJobs: AdminJob[]
  externalJobs: AdminJob[]
  /**
   * Öppna publika uppdrag som admin inte tagit ställning till, äldst först: de vars mejl till gratiskonton
   * väntar på dygnet, och varje uppdrag från en riktig kund den första veckan. recipients är hur många mejl som
   * väntar, och kan vara 0.
   */
  pendingJobReviews: AdminJobReview[]
  /** Öppna uppdrag där admin stoppat mejlet. De kan skickas ändå. */
  stoppedJobReviews: AdminJobReview[]
  services: { id: string; title: string; category: string | null; price: number; providerId: string; providerName: string; internal: boolean; createdAt: string; inquiries: number }[]
  events: AdminEvent[]
}

export function parseEmailList(value: string | undefined | null): string[]
export function buildAdminInsights(input: AdminInsightsInput, now?: number): AdminInsights
