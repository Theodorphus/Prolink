/**
 * Texten i mejlet till admin om ett nytt publikt uppdrag. Den säger vad som
 * faktiskt händer med uppdragsmejlet till frilansarna: hur många som fått det
 * direkt (Premium), hur många som får det efter dygnet (033), eller att ingen
 * får det. Förr lovade texten alltid att mejlet gick att stoppa, även när ett
 * uppdrag från utlandet inte hade någon mottagare och det inte fanns något att
 * stoppa. Uppdraget kan alltid tas bort i adminpanelen.
 *
 * mail är null om kön inte gick att läsa: då pekar texten bara till panelen.
 */
export function adminJobReviewBody({ customerName, title, abroad, mail }) {
  const intro = `${customerName || 'En kund'} publicerade ”${title}”${abroad ? ' och anger att de finns utanför Sverige' : ''}.`
  if (!mail) return `${intro} I adminpanelen ser du vilka frilansare som får mejl om uppdraget. Där kan du också ta bort det om det ser ut som bluff.`
  const { sent, waiting } = mail
  if (sent + waiting === 0) {
    const reason = abroad
      ? 'ingen som tar emot uppdragsmejl i kategorin har valt att få uppdrag från utlandet'
      : 'ingen tar emot uppdragsmejl i kategorin'
    return `${intro} Ingen frilansare får mejl om uppdraget, eftersom ${reason}. Titta på det i adminpanelen och godkänn det, eller ta bort det om det ser ut som bluff.`
  }
  if (waiting === 0) {
    return `${intro} ${sent} frilansare med Premium har fått mejl om uppdraget, och inga andra får det. I adminpanelen kan du ta bort uppdraget om det ser ut som bluff.`
  }
  const who = sent
    ? `${sent} frilansare med Premium har fått mejl om uppdraget, och ${waiting} utan Premium får det om ett dygn.`
    : `${waiting} frilansare utan Premium får mejl om uppdraget om ett dygn.`
  return `${intro} ${who} I adminpanelen kan du skicka mejlet direkt, stoppa det eller ta bort uppdraget.`
}
