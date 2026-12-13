export interface PhoneticFields {
  phonetic?: string | null
  phoneticUk?: string | null
  phoneticUs?: string | null
}

/**
 * 卡片音标展示：有英美两套时并列，单侧音标标出口音，
 * 只有通用音标时保持原样。
 */
export function formatPhonetics(word?: PhoneticFields | null): string {
  if (word == null) return ''
  const uk = (word.phoneticUk || '').trim()
  const us = (word.phoneticUs || '').trim()
  if (uk && us) {
    return uk === us ? `英/美 ${uk}` : `英 ${uk} · 美 ${us}`
  }
  if (uk) return `英 ${uk}`
  if (us) return `美 ${us}`
  return (word.phonetic || '').trim()
}

export function hasPhonetics(word?: PhoneticFields | null): boolean {
  return formatPhonetics(word).length > 0
}
