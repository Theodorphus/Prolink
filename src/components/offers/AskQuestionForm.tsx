'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Textarea } from '@/components/ui/Textarea'
import { Button } from '@/components/ui/Button'
import { Card, CardBody } from '@/components/ui/Card'
import { useLocalePath, useT } from '@/i18n/client'

/** Skickar en fråga om ett uppdrag och öppnar chatten med uppdragsgivaren. */
export default function AskQuestionForm({ jobId }: { jobId: string }) {
  const router = useRouter()
  const t = useT()
  const localePath = useLocalePath()
  // Samma id vid varje försök från formuläret, så att en fråga vars svar gick
  // förlorat inte skickas två gånger.
  const [requestId] = useState(() => crypto.randomUUID())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState('')

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (loading) return
    setError('')

    const formEl = e.currentTarget
    const content = String(new FormData(formEl).get('content') ?? '').trim()
    if (content.length < 2) {
      setFieldError(t('Skriv din fråga.'))
      formEl.querySelector<HTMLElement>('[name="content"]')?.focus()
      return
    }
    setFieldError('')

    setLoading(true)
    try {
      const res = await fetch(`/api/jobs/${jobId}/question`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: requestId, content }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.id) {
        setError(t(data?.error ?? 'Frågan kunde inte skickas'))
        return
      }
      router.push(localePath(`/messages/${data.id}`))
    } catch {
      setError(t('Kunde inte skicka. Kontrollera anslutningen och försök igen.'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Card>
      <CardBody>
        <form onSubmit={handleSubmit} noValidate className="space-y-5">
          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
          )}

          <Textarea
            label={t('Din fråga')}
            name="content"
            maxLength={5000}
            required
            rows={6}
            error={fieldError}
            hint={t('Frågan skickas till uppdragsgivaren och öppnar en chatt mellan er. Den kostar ingenting och binder dig inte till något.')}
            placeholder={t('Vad behöver du veta för att kunna lämna en bra offert? T.ex. omfattning, tidsplan eller vad som redan finns.')}
          />

          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="secondary" onClick={() => router.back()}>
              {t('Avbryt')}
            </Button>
            <Button type="submit" loading={loading}>
              {t('Skicka frågan')}
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  )
}
