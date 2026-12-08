import 'server-only'

import Stripe from 'stripe'

// Betalningar är valfria: saknas nycklarna döljs all Premium-text i
// gränssnittet och rutterna svarar 503, så att sajten fungerar som förut.
export function premiumConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PREMIUM_PRICE_ID)
}

// Engångsbetalningar, till exempel lyft av uppdrag, behöver bara nyckeln och
// webhooken som registrerar betalningen. Inget Premium-pris krävs.
export function paymentsConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET)
}

// Testnycklar börjar med sk_test_ (eller rk_test_ för begränsade nycklar).
export function stripeTestMode(): boolean {
  return !/^[sr]k_live_/.test(process.env.STRIPE_SECRET_KEY ?? '')
}

// Kunden i Stripes översikt, i samma läge som nyckeln sajten använder nu.
// En kund som skapades med den andra nyckeln finns inte där.
export function stripeCustomerUrl(customerId: string): string {
  return `https://dashboard.stripe.com/${stripeTestMode() ? 'test/' : ''}customers/${encodeURIComponent(customerId)}`
}

let client: Stripe | null = null
export function getStripe(): Stripe {
  if (!process.env.STRIPE_SECRET_KEY) throw new Error('Stripe is not configured')
  return (client ??= new Stripe(process.env.STRIPE_SECRET_KEY))
}
