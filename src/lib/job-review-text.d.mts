export interface AdminJobReviewText {
  customerName: string | null
  title: string
  abroad: boolean
  /** Uppdragsmejlen i kön: sent har gått iväg direkt (Premium), waiting väntar på dygnet. null om kön inte gick att läsa. */
  mail: { sent: number; waiting: number } | null
}

export function adminJobReviewBody(input: AdminJobReviewText): string
