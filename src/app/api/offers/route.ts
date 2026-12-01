import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { canSubmitOffer } from '@/lib/marketplace-rules.mjs'
import { InputValidationError, uuidValue } from '@/lib/validation'
import { parseOfferContent, type OfferContent } from '@/lib/offer-input'
import { msg } from '@/i18n/msg.mjs'

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) return NextResponse.json({ error: 'Ej inloggad' }, { status: 401 })

  let input: OfferContent & { jobId: string }

  try {
    const body = await request.json()
    input = { jobId: uuidValue(body.job_id, msg('Uppdrag')), ...parseOfferContent(body) }
  } catch (error) {
    const message = error instanceof InputValidationError ? error.message : 'Ogiltig förfrågan.'
    return NextResponse.json({ error: message }, { status: 400 })
  }

  const [{ data: profile }, { data: job }] = await Promise.all([
    supabase.from('users').select('role, name').eq('id', user.id).single(),
    supabase.from('jobs').select('id, title, customer_id, status').eq('id', input.jobId).single(),
  ])

  if (!job) return NextResponse.json({ error: 'Uppdraget hittades inte' }, { status: 404 })
  // Recover an already committed offer after a lost HTTP response, even if the
  // customer has since accepted it and closed the job. En fråga är ännu ingen
  // offert: den blir offerten nedan.
  const { data: existing, error: existingError } = await supabase.from('offers').select('id, status').eq('job_id', input.jobId).eq('provider_id', user.id).maybeSingle()
  if (existingError) return NextResponse.json({ error: 'Offerten kunde inte kontrolleras' }, { status: 500 })
  if (existing && existing.status !== 'question') return NextResponse.json({ id: existing.id })
  if (!canSubmitOffer({
    actorId: user.id,
    actorRole: profile?.role,
    requestOwnerId: job.customer_id,
    requestStatus: job.status,
  })) {
    return NextResponse.json(
      { error: job.status !== 'open' ? msg('Uppdraget är inte längre öppet') : msg('Ej behörig att lämna offert') },
      { status: job.status !== 'open' ? 409 : 403 }
    )
  }

  // Frilansaren har ställt en fråga först. Offerten läggs på samma rad, så att
  // chatten följer med (migration 041).
  if (existing) return submitOnQuestion(supabase, existing.id, input)

  const { data: offer, error } = await supabase
    .from('offers')
    .insert({
      job_id: input.jobId,
      provider_id: user.id,
      price: input.price,
      price_type: input.price_type,
      timeline: input.timeline,
      description: input.description,
      status: 'pending',
    })
    .select('*, job:jobs(title, customer_id), provider:users(name)')
    .single()

  if (error?.code === '54000') return NextResponse.json({ error: 'För många försök. Vänta en stund och försök igen.' }, { status: 429, headers: { 'Retry-After': '3600' } })

  if (error) {
    if (error.code === '23505') {
      // En fråga eller offert från en annan flik hann före.
      const { data: saved } = await supabase.from('offers').select('id, status').eq('job_id', input.jobId).eq('provider_id', user.id).maybeSingle()
      if (saved?.status === 'question') return submitOnQuestion(supabase, saved.id, input)
      if (saved) return NextResponse.json({ id: saved.id })
      return NextResponse.json({ error: 'Du har redan skickat en offert på uppdraget' }, { status: 409 })
    }
    if (error.code === '42501') {
      return NextResponse.json({ error: 'Offerten kunde inte skickas eftersom uppdraget inte är tillgängligt' }, { status: 409 })
    }
    return NextResponse.json({ error: 'Offerten kunde inte sparas' }, { status: 500 })
  }

  return NextResponse.json(offer, { status: 201 })
}

async function submitOnQuestion(
  supabase: Awaited<ReturnType<typeof createClient>>,
  offerId: string,
  input: OfferContent,
) {
  const { error } = await supabase.rpc('offer_from_question', {
    p_offer_id: offerId,
    p_price: input.price,
    p_price_type: input.price_type,
    p_timeline: input.timeline,
    p_description: input.description,
  })
  if (error?.code === '23514') return NextResponse.json({ error: msg('Uppdraget är inte längre öppet') }, { status: 409 })
  if (error?.code === '42501') return NextResponse.json({ error: msg('Ej behörig att lämna offert') }, { status: 403 })
  if (error) return NextResponse.json({ error: 'Offerten kunde inte sparas' }, { status: 500 })
  return NextResponse.json({ id: offerId }, { status: 201 })
}
