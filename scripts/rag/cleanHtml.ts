import { load, type CheerioAPI } from 'cheerio'
import { INTERACTIVE_WIDGET_SELECTORS } from './constants'
import { normalizeWhitespace } from './textUtils'

const NOISE_SELECTORS: ReadonlyArray<string> = [
  'script',
  'style',
  'noscript',
  'svg',
  'iframe',
  'template',
  'header',
  'footer',
  'nav',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '.breadcrumb',
  '.pageBanner',
  '.skinnyBanner',
  '.onlyForMobLand',
  '#ZN_eA7omVjmpbNgeTY',
  '#counter',
  '#chatBotJs',
  '#chatBotCss',
  '#chatBotDelay',
  '#apiCountryBaseUrl',
  'ai-config-provider',
  '.cmp-experiencefragment--header',
  '.cmp-experiencefragment--footer',
  '.global-header',
  '.global-footer',
  '.cookie',
  '.modal',
  '[class*="popup"]',
  '[class*="advert"]',
  '[class*="promo-banner"]',
]

/**
 * Load HTML and strip navigation, footers, scripts, popups, and other non-policy chrome.
 * Interactive booking / status widgets are removed (never queried).
 */
export function loadAndCleanHtml(html: string): {
  $: CheerioAPI
  interactiveWidgetsRemoved: number
} {
  const $ = load(html)
  let interactiveWidgetsRemoved = 0

  for (const selector of NOISE_SELECTORS) {
    $(selector).remove()
  }

  for (const selector of INTERACTIVE_WIDGET_SELECTORS) {
    const matched = $(selector)
    interactiveWidgetsRemoved += matched.length
    matched.remove()
  }

  // Hide/View accordion chrome spans are decorative only.
  $('.accordion-hide, .accordion-view, .d-none').remove()

  return { $, interactiveWidgetsRemoved }
}

/**
 * Prefer the semantic main region; fall back to body when main is absent.
 */
export function selectContentRoot($: CheerioAPI): ReturnType<CheerioAPI> {
  const main = $('main').first()
  if (main.length > 0) {
    return main
  }
  return $('body').first()
}

/**
 * Drop duplicated "MORE POPULAR FLIGHTS" / footer-like containers that survive cleaning.
 */
export function removeBoilerplateContainers($: CheerioAPI, root: ReturnType<CheerioAPI>): void {
  root.find('h2, h3, h4').each((_, headingEl) => {
    const headingText = normalizeWhitespace($(headingEl).text())
    if (!/^more popular flights$/i.test(headingText)) {
      return
    }
    const container = $(headingEl).closest('.container, section, div')
    if (container.length > 0) {
      container.remove()
    } else {
      $(headingEl).remove()
    }
  })
}

export function readDocumentTitle($: CheerioAPI): string {
  const h1 = normalizeWhitespace($('main h1').first().text())
  if (h1.length > 0) {
    return h1
  }
  const title = normalizeWhitespace($('title').first().text())
  return title.replace(/\s*\|\s*Air India\s*$/i, '').trim()
}

export function readCanonicalUrl($: CheerioAPI): string | undefined {
  const href = $('link[rel="canonical"]').attr('href')
  return href && href.trim().length > 0 ? href.trim() : undefined
}

export function looksLikeBlockedOrChallengePage($: CheerioAPI, html: string): boolean {
  const sample = normalizeWhitespace(`${$('title').text()} ${$('body').text()}`).toLowerCase()
  const blockedMarkers = [
    'access denied',
    'request blocked',
    'captcha',
    'attention required',
    'cf-error',
    'sorry, you have been blocked',
  ]
  if (blockedMarkers.some((marker) => sample.includes(marker))) {
    return true
  }
  // Extremely small body with challenge scaffolding.
  return html.length < 800 && sample.includes('cloudflare')
}
