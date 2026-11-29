import type { ChatRequest, ChatResponse, Language } from '../types/chat'
import type { ChatService } from './chatService'

/**
 * Temporary mock used during Phase 1 so the UI can be tested without
 * consuming any AI resources. It never states real airline policies,
 * prices or flight availability: it only describes what the real
 * assistant will do once the backend exists.
 */

type Topic = 'greeting' | 'baggage' | 'flights' | 'checkin' | 'general'

const TOPIC_KEYWORDS: Record<Exclude<Topic, 'general'>, string[]> = {
  greeting: [' hello ', ' hi ', ' hey ', ' namaste ', 'नमस्ते', 'हैलो'],
  baggage: ['baggage', 'luggage', 'bag', 'सामान', 'बैगेज'],
  flights: ['flight', 'fly', 'ticket', 'fare', 'उड़ान', 'फ्लाइट', 'टिकट'],
  checkin: ['check-in', 'check in', 'checkin', 'boarding', 'चेक-इन', 'चेक इन', 'बोर्डिंग'],
}

export const MOCK_ERROR_TRIGGER = 'simulate error'

const RESPONSES: Record<Language, Record<Topic, string>> = {
  en: {
    greeting: `**Namaste!** 🙏 I'm Maharaja, a demo AI assistant.

Right now I'm running in **mock mode**, so my replies are placeholders used to test this interface. Try one of the suggested questions in the sidebar.`,
    baggage: `Great question about **baggage**.

In a later phase, I will answer this using **retrieved official Air India sources** and cite them. In this mock mode I can't share any allowance or fee, because I must never invent airline policies.

- Official policy pages will be retrieved and cited
- Answers will be available in English and Hindi`,
    flights: `I can see you're interested in **flights**.

A future phase will add a search over **clearly labelled simulated flight data**. Until then, I won't show any flight, schedule or price.

| Capability | Status |
| --- | --- |
| Chat interface | ✅ Ready |
| Simulated flight search | ⏳ Planned |
| Real bookings | ❌ Out of scope |`,
    checkin: `Questions about **check-in** will be answered from **official Air India sources** in a later phase.

For now this is a *mock reply* used to test message rendering, scrolling and the loading indicator.`,
    general: `Thanks for your message. This is a **mock reply** used to test the chat interface.

Once the backend is connected, I will:

1. Answer policy questions using retrieved official sources
2. Search clearly labelled simulated flight data
3. Reply in English or Hindi`,
  },
  hi: {
    greeting: `**नमस्ते!** 🙏 मैं Maharaja हूँ, एक डेमो AI सहायक।

अभी मैं **मॉक मोड** में चल रहा हूँ, इसलिए मेरे उत्तर केवल इस इंटरफ़ेस के परीक्षण के लिए हैं। साइडबार में दिए गए सुझाए गए प्रश्नों में से कोई एक आज़माएँ।`,
    baggage: `**सामान (बैगेज)** के बारे में अच्छा प्रश्न।

अगले चरण में, मैं इसका उत्तर **आधिकारिक Air India स्रोतों** से प्राप्त जानकारी के आधार पर दूँगा और स्रोत भी बताऊँगा। मॉक मोड में मैं कोई सीमा या शुल्क नहीं बता सकता, क्योंकि मुझे कभी भी एयरलाइन नीतियाँ नहीं गढ़नी चाहिए।

- आधिकारिक नीति पृष्ठों से जानकारी ली जाएगी और उद्धृत की जाएगी
- उत्तर अंग्रेज़ी और हिंदी में उपलब्ध होंगे`,
    flights: `मुझे दिख रहा है कि आप **उड़ानों** के बारे में जानना चाहते हैं।

भविष्य के चरण में **स्पष्ट रूप से चिह्नित सिम्युलेटेड उड़ान डेटा** पर खोज जोड़ी जाएगी। तब तक मैं कोई उड़ान, समय-सारणी या किराया नहीं दिखाऊँगा।

| क्षमता | स्थिति |
| --- | --- |
| चैट इंटरफ़ेस | ✅ तैयार |
| सिम्युलेटेड उड़ान खोज | ⏳ योजना में |
| वास्तविक बुकिंग | ❌ दायरे से बाहर |`,
    checkin: `**चेक-इन** से जुड़े प्रश्नों का उत्तर अगले चरण में **आधिकारिक Air India स्रोतों** से दिया जाएगा।

अभी यह एक *मॉक उत्तर* है, जिसका उपयोग संदेश प्रदर्शन, स्क्रॉलिंग और लोडिंग संकेतक के परीक्षण के लिए किया जा रहा है।`,
    general: `आपके संदेश के लिए धन्यवाद। यह चैट इंटरफ़ेस के परीक्षण के लिए एक **मॉक उत्तर** है।

बैकएंड जुड़ने के बाद, मैं:

1. आधिकारिक स्रोतों के आधार पर नीति संबंधी प्रश्नों के उत्तर दूँगा
2. स्पष्ट रूप से चिह्नित सिम्युलेटेड उड़ान डेटा खोजूँगा
3. अंग्रेज़ी या हिंदी में उत्तर दूँगा`,
  },
}

export function detectTopic(text: string): Topic {
  // Punctuation becomes spaces so " hi " matches "Hi!" but not "Delhi".
  const normalized = ` ${text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}-]+/gu, ' ')} `
  for (const [topic, keywords] of Object.entries(TOPIC_KEYWORDS)) {
    if (keywords.some((keyword) => normalized.includes(keyword))) {
      return topic as Topic
    }
  }
  return 'general'
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Request aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(new DOMException('Request aborted', 'AbortError'))
      },
      { once: true },
    )
  })
}

interface MockOptions {
  delayMs?: number
}

export function createMockChatService({ delayMs = 900 }: MockOptions = {}): ChatService {
  return {
    async sendMessage(request: ChatRequest, signal?: AbortSignal): Promise<ChatResponse> {
      await wait(delayMs, signal)

      const lastUserMessage = [...request.messages].reverse().find((m) => m.role === 'user')
      const text = lastUserMessage?.content ?? ''

      if (text.toLowerCase().includes(MOCK_ERROR_TRIGGER)) {
        throw new Error('Simulated network error')
      }

      return { reply: RESPONSES[request.language][detectTopic(text)] }
    },
  }
}
