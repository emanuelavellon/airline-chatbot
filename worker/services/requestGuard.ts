/**
 * Phase 6.4 — Lightweight in-isolate concurrency guard for public chat endpoints.
 *
 * Cloudflare Workers free-tier has no shared rate-limit store without paid
 * primitives. This per-isolate cap reduces burst abuse on a single isolate
 * while daily D1 inference quota remains the authoritative fail-closed budget.
 */

const MAX_IN_FLIGHT_CHAT_REQUESTS = 4

let inFlightChatRequests = 0

export function tryAcquireChatSlot(): boolean {
  if (inFlightChatRequests >= MAX_IN_FLIGHT_CHAT_REQUESTS) {
    return false
  }
  inFlightChatRequests += 1
  return true
}

export function releaseChatSlot(): void {
  if (inFlightChatRequests > 0) {
    inFlightChatRequests -= 1
  }
}

/** Test-only helper to reset isolate state between unit tests. */
export function resetChatSlotForTests(): void {
  inFlightChatRequests = 0
}

export function getInFlightChatCountForTests(): number {
  return inFlightChatRequests
}

export const CHAT_CONCURRENCY_LIMIT = MAX_IN_FLIGHT_CHAT_REQUESTS
