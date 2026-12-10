'use client'

import type { ButtonHTMLAttributes } from 'react'

/**
 * En knapp i ett adminformulär som frågar innan formuläret skickas, för det
 * som inte går att ångra. Adminpanelen är bara på svenska, så frågan
 * översätts inte.
 */
export function ConfirmButton({ question, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { question: string }) {
  return <button {...props} onClick={event => { if (!window.confirm(question)) event.preventDefault() }} />
}
