/** A body larger than this is not kept warm. */
const MAX_WARM_BODY_BYTES = 4 * 1024 * 1024

/** The prepared body sent to the pre-warm endpoint, or why it cannot be sent. */
export type WarmBody =
  | { ok: true; body: string }
  | { ok: false; reason: string }

/** Inspect one captured body without sending it. */
export function inspectWarmBody(raw: string, ttl: string | undefined): { supported: boolean; reason?: string } {
  if (ttl !== '1h') return { supported: false, reason: 'the session did not use the 1-hour cache' }
  if (raw.length > MAX_WARM_BODY_BYTES) return { supported: false, reason: 'the request is too large to keep warm' }
  if (!raw.includes('"cache_control"')) return { supported: false, reason: 'the request has no cache breakpoints' }
  const prepared = prepareWarmBody(raw)
  return prepared.ok ? { supported: true } : { supported: false, reason: prepared.reason }
}

/**
 * Turn a captured Messages body into a pre-warm body. The cache prefix and its
 * marks are preserved; the stream and max_tokens fields change so the API reads
 * the prompt without generating output.
 */
export function prepareWarmBody(raw: string): WarmBody {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'the captured request is not valid JSON' }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'the captured request is not an object' }
  }
  const body = parsed as Record<string, unknown>
  const thinking = body.thinking
  if (thinking !== null && typeof thinking === 'object' && (thinking as Record<string, unknown>).type === 'enabled') {
    return { ok: false, reason: 'extended thinking sessions are not supported yet' }
  }
  const output = body.output_config
  if (output !== null && typeof output === 'object' && 'format' in output) {
    return { ok: false, reason: 'structured output is not supported' }
  }
  const choice = body.tool_choice
  if (choice !== null && typeof choice === 'object') {
    const type = (choice as Record<string, unknown>).type
    if (type === 'tool' || type === 'any') return { ok: false, reason: 'a forced tool choice is not supported' }
  }
  if (raw.includes('"type":"image"') || raw.includes('"type": "image"')) {
    return { ok: false, reason: 'image requests are not supported' }
  }
  body.stream = false
  body.max_tokens = 0
  return { ok: true, body: JSON.stringify(body) }
}
