import { Luggage, Plane, Smartphone, type LucideIcon } from 'lucide-react'
import type { Language } from '../types/chat'

export interface Suggestion {
  id: string
  icon: LucideIcon
  text: Record<Language, string>
}

export const SUGGESTIONS: Suggestion[] = [
  {
    id: 'baggage',
    icon: Luggage,
    text: {
      en: 'What is the cabin baggage allowance for Economy Class?',
      hi: 'इकोनॉमी क्लास के लिए केबिन बैगेज की सीमा क्या है?',
    },
  },
  {
    id: 'flights',
    icon: Plane,
    text: {
      en: 'Find flights from Delhi to Mumbai tomorrow.',
      hi: 'कल दिल्ली से मुंबई की उड़ानें खोजें।',
    },
  },
  {
    id: 'web-checkin',
    icon: Smartphone,
    text: {
      en: 'When does web check-in open and close?',
      hi: 'वेब चेक-इन कब खुलता और बंद होता है?',
    },
  },
]
