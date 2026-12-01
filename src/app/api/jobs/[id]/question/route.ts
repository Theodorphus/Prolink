import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { canSubmitOffer } from '@/lib/marketplace-rules.mjs'
import { InputValidationError, requiredText, uuidValue } from '@/lib/validation'
import { msg } from '@/i18n/msg.mjs'

// En frilansare frågar uppdragsgivaren innan offerten. Frågan öppnar samma
// chatt som en offert, och när frilansaren sedan lämnar offert följer chatten
// med (migration 041). Svaret är konversationens id.
export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) return NextResponse.json({ error: 'Ej inloggad' }, { status: 401 })

  let jobId: string
  let messageId: string
  let content: string
  try {
    jobId = uuidValue(params.id, msg('Uppdrag'))
    const body = await request.json()
    // Webbläsaren skickar samma id vid ett nytt försök, så att en fråga vars
    // svar gick förlorat inte skickas två gånger.
    messageId = body.id ? uuidValue(body.id, msg('Meddelande')) : crypto.randomUUID()
    content = requiredText(body.content, msg('Fråga'), 2, 5000)
  } catch (error) {
    const message = error instanceof InputValidationError ? error.message : 'Ogiltig förfrågan.'
    return NextResponse.json({ error: message }, { status: 400 })
  }

  const [{ data: profile }, { data: job }, { data: existing }] = await Promise.all([
    supabase.from('users').select('role').eq('id', user.id).single(),
    supabase.from('jobs').select('id, customer_id, status').eq('id', jobId).maybeSingle(),
    supabase.from('offers').select('id').eq('job_id', jobId).eq('provider_id', user.id).maybeSingle(),
  ])

  if (!job) return NextResponse.json({ error: 'Uppdraget hittades inte' }, { status: 404 })
  // Finns konversationen redan hamnar frågan i den, även om uppdraget stängts
  // sedan dess. Annars gäller samma villkor som för en offert.
  if (!existing && !canSubmitOffer({
    actorId: user.id,
    actorRole: profile?.role,
    requestOwnerId: job.customer_id,
    requestStatus: job.status,
  })) {
    return NextResponse.json(
      { error: job.status !== 'open' ? msg('Uppdraget är inte längre öppet') : msg('Ej behörig att ställa frågor om uppdraget') },
      { status: job.status !== 'open' ? 409 : 403 }
    )
  }

  const { data: offerId, error } = await supabase.rpc('ask_question', {
    p_job_id: jobId,
    p_message_id: messageId,
    p_content: content,
  })

  if (error?.code === '54000') return NextResponse.json({ error: 'För många försök. Vänta en stund och försök igen.' }, { status: 429, headers: { 'Retry-After': '300' } })
  if (error?.code === '23514') return NextResponse.json({ error: 'Uppdraget är inte längre öppet' }, { status: 409 })
  if (error?.code === '42501') return NextResponse.json({ error: 'Ej behörig att ställa frågor om uppdraget' }, { status: 403 })
  if (error || typeof offerId !== 'string') return NextResponse.json({ error: 'Frågan kunde inte skickas' }, { status: 500 })

  return NextResponse.json({ id: offerId }, { status: 201 })
}
