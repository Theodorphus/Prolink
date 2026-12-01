'use client'

import { useState } from 'react'
import Link from '@/components/i18n/Link'
import { useRouter } from 'next/navigation'
import { Card, CardBody, CardFooter } from '@/components/ui/Card'
import { StatusBadge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import LinkifiedText from '@/components/ui/LinkifiedText'
import { formatCurrency } from '@/lib/utils'
import { useLocale, useT } from '@/i18n/client'

import type { Offer } from '@/types/database'

interface OfferCardProps {
  offer: Offer & { provider?: { name: string } | null }
  isOwner: boolean
  currentUserId?: string
}

export default function OfferCard({ offer, isOwner, currentUserId }: OfferCardProps) {
  const router = useRouter()
  const t = useT()
  const locale = useLocale()
  const [loading, setLoading] = useState<'accept' | 'reject' | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function updateStatus(status: 'accepted' | 'rejected') {
    setLoading(status === 'accepted' ? 'accept' : 'reject')
    setError(null)
    try {
      const res = await fetch(`/api/offers/${offer.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      if (res.ok) {
        router.refresh()
        return
      }
      const body = await res.json().catch(() => null)
      setError(t(body?.error ?? 'Något gick fel. Försök igen.'))
    } catch {
      setError(t('Kunde inte nå servern. Kontrollera din uppkoppling.'))
    } finally {
      setLoading(null)
    }
  }

  const isOwnOffer = currentUserId === offer.provider_id

  return (
    <Card>
      <CardBody>
        <div className="flex items-start justify-between gap-4 mb-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-blue-100 flex items-center justify-center font-semibold text-blue-700 text-sm">
              {offer.provider?.name?.[0]?.toUpperCase()}
            </div>
            <div>
              <Link href={`/profile/${offer.provider_id}`} className="font-medium text-gray-900 hover:text-blue-600 text-sm">
                {offer.provider?.name}
              </Link>
              <p className="text-xs text-gray-500">{offer.price_type === 'hourly' ? t('Timpris') : t('Fast pris')}</p>
            </div>
          </div>
          <div className="text-right">
            <p className="font-bold text-blue-600">{offer.price !== null && formatCurrency(offer.price, locale)}</p>
            <StatusBadge status={offer.status} />
          </div>
        </div>

        <LinkifiedText text={offer.description ?? ''} className="text-sm text-gray-700 mb-2 whitespace-pre-wrap" />
        <p className="text-xs text-gray-500">{t('Tidsestimat')}: {offer.timeline}</p>
      </CardBody>

      {(isOwner || isOwnOffer) && (
        <CardFooter>
          {error && (
            <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="flex gap-3">
            <Link
              href={`/offers/${offer.id}`}
              className="flex-1 text-center bg-gray-100 text-gray-900 text-sm font-medium px-3 py-1.5 rounded-lg hover:bg-gray-200 transition-colors"
            >
              {isOwnOffer ? t('Din offert') : t('Visa detaljer & chatta')}
            </Link>
            {isOwner && offer.status === 'pending' && (
              <>
                <Button
                  size="sm"
                  onClick={() => updateStatus('accepted')}
                  loading={loading === 'accept'}
                  disabled={!!loading}
                >
                  {t('Acceptera')}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => updateStatus('rejected')}
                  loading={loading === 'reject'}
                  disabled={!!loading}
                >
                  {t('Avslå')}
                </Button>
              </>
            )}
          </div>
        </CardFooter>
      )}
    </Card>
  )
}
