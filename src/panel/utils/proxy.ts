import { PROXY_ERROR_MARKER, PROXY_UPSTREAM_HEADER } from '../constants'
import { CopilotError } from './error'

/** Keeps the SDK from retrying on a web server's error, each attempt a new generation. */
export function throwOnWebServerError(response: Response) {
  // The proxy marks what the provider answers and reports its own errors as JSON.
  const isWebServerError =
    response.status >= 500 &&
    !response.headers.has(PROXY_UPSTREAM_HEADER) &&
    !response.headers.get('content-type')?.startsWith('application/json')
  if (!isWebServerError) return

  const status = [response.status, response.statusText].filter(Boolean).join(' ')

  throw new CopilotError(
    response.status === 504
      ? `The web server stopped waiting for the AI model (${status}). Raise its timeout for PHP requests, such as "fastcgi_read_timeout" in nginx.`
      : `The web server answered with an error (${status}) instead of the response of the AI model.`,
  )
}

/**
 * Fails the response stream with the proxy's message when the upstream
 * request dies mid-stream. The SDK's SSE parser drops the comment line that
 * carries it, so the bytes are watched before they reach the parser.
 */
export function watchForProxyError(): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder()
  // Decoded tail of what has passed through, long enough to catch a marker
  // split across two chunks.
  let decodedTail = ''

  return new TransformStream({
    transform(chunk, controller) {
      decodedTail += decoder.decode(chunk, { stream: true })
      const markerIndex = decodedTail.indexOf(PROXY_ERROR_MARKER)

      if (markerIndex === -1) {
        controller.enqueue(chunk)
        decodedTail = decodedTail.slice(-PROXY_ERROR_MARKER.length)
        return
      }

      // The message runs to the end of the line, which may still be in flight.
      const message = decodedTail.slice(markerIndex + PROXY_ERROR_MARKER.length)
      const lineEnd = message.indexOf('\n')

      if (lineEnd !== -1) {
        controller.error(new CopilotError(message.slice(0, lineEnd).trim()))
      }
    },
    flush(controller) {
      const markerIndex = decodedTail.indexOf(PROXY_ERROR_MARKER)

      if (markerIndex !== -1) {
        controller.error(
          new CopilotError(decodedTail.slice(markerIndex + PROXY_ERROR_MARKER.length).trim()),
        )
      }
    },
  })
}
