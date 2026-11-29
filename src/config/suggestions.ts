import { Luggage, PawPrint, Plane, Smartphone, type LucideIcon } from 'lucide-react'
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
      en: 'What is the checked baggage allowance?',
      hi: 'चेक-इन सामान की सीमा क्या है?',
    },
  },
  {
    id: 'flights',
    icon: Plane,
    text: {
      en: 'Find flights from Delhi to Mumbai',
      hi: 'दिल्ली से मुंबई की उड़ानें खोजें',
    },
  },
  {
    id: 'web-checkin',
    icon: Smartphone,
    text: {
      en: 'How does web check-in work?',
      hi: 'वेब चेक-इन कैसे काम करता है?',
    },
  },
  {
    id: 'pets',
    icon: PawPrint,
    text: {
      en: 'Can I travel with a pet?',
      hi: 'क्या मैं पालतू जानवर के साथ यात्रा कर सकता हूँ?',
    },
  },
]
