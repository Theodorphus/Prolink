import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adminJobReviewBody } from '../src/lib/job-review-text.mjs'

const body = (mail, extra = {}) => adminJobReviewBody({ customerName: 'Kund', title: 'Skriv av dokument', abroad: false, mail, ...extra })

test('mejlet till admin lovar inte att ett mejl kan stoppas när ingen får det', () => {
  const abroad = body({ sent: 0, waiting: 0 }, { abroad: true })
  assert.match(abroad, /^Kund publicerade ”Skriv av dokument” och anger att de finns utanför Sverige\. Ingen frilansare får mejl om uppdraget, eftersom ingen som tar emot uppdragsmejl i kategorin har valt att få uppdrag från utlandet\./)
  assert.match(abroad, /ta bort det om det ser ut som bluff/)
  assert.doesNotMatch(abroad, /stoppa/)
  assert.match(body({ sent: 0, waiting: 0 }), /eftersom ingen tar emot uppdragsmejl i kategorin\./)
})

test('mejlet till admin säger hur många som får uppdragsmejlet', () => {
  assert.match(body({ sent: 2, waiting: 0 }), /2 frilansare med Premium har fått mejl om uppdraget, och inga andra får det\. I adminpanelen kan du ta bort uppdraget/)
  assert.doesNotMatch(body({ sent: 2, waiting: 0 }), /stoppa/)
  assert.match(body({ sent: 2, waiting: 5 }), /2 frilansare med Premium har fått mejl om uppdraget, och 5 utan Premium får det om ett dygn\. I adminpanelen kan du skicka mejlet direkt, stoppa det eller ta bort uppdraget\.$/)
  assert.match(body({ sent: 0, waiting: 5 }), /Skriv av dokument”\. 5 frilansare utan Premium får mejl om uppdraget om ett dygn\./)
})

test('mejlet till admin pekar till panelen när kön inte gick att läsa', () => {
  assert.equal(body(null, { customerName: null }), 'En kund publicerade ”Skriv av dokument”. I adminpanelen ser du vilka frilansare som får mejl om uppdraget. Där kan du också ta bort det om det ser ut som bluff.')
})
