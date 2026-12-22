// Usage: node tests/proxy-matrix/run.mjs [--keep] [part of a server name]
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { after, before, describe, it } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

const matrixRoot = import.meta.dirname
const providerUrl = 'http://127.0.0.1:9000/v1'
const requestBody = JSON.stringify({ prompt: 'x'.repeat(3000) })

const servers = [
  { name: 'php -S', port: 8101, sapi: 'cli-server' },
  { name: 'nginx + FPM', port: 8201, sapi: 'fpm-fcgi' },
  { name: 'nginx + FPM, Herd settings', port: 8202, sapi: 'fpm-fcgi' },
  { name: 'nginx + FPM, gzip for event streams', port: 8203, sapi: 'fpm-fcgi' },
  { name: 'nginx + FPM, shared host', port: 8204, sapi: 'fpm-fcgi' },
  { name: 'nginx + FPM, HTTP auth', port: 8205, sapi: 'fpm-fcgi', httpAuth: 'site:secret' },
  { name: 'Apache mod_php', port: 8301, sapi: 'apache2handler' },
  // Apache holds the response back in steps of 4 KB, so nothing here arrives
  // as it is sent and PHP never learns that a client is gone.
  { name: 'Apache + FPM', port: 8302, sapi: 'fpm-fcgi', isBuffered: true },
  { name: 'Apache + FPM, flushpackets', port: 8303, sapi: 'fpm-fcgi' },
  { name: 'Apache mod_fcgid', port: 8304, sapi: 'cgi-fcgi' },
  { name: 'Caddy + FPM', port: 8401, sapi: 'fpm-fcgi' },
  { name: 'FrankenPHP', port: 8402, sapi: 'frankenphp' },
]

const scenarios = {
  'streams events as they arrive': async (site) => {
    const response = await site.request('stream')

    assert.equal(response.status, 200)
    assert.match(response.headers['content-type'], /^text\/event-stream/)
    assert.equal(response.headers['x-copilot-upstream'], '1')
    assert.ok(response.text.endsWith('data: [DONE]\n\n'), 'the stream is incomplete')
    assertStreamed(site, response)
  },

  'decompresses a gzip answer of the provider': async (site) => {
    const response = await site.request('gzip')

    assert.equal(response.text.match(/^data: \{/gm)?.length, 8)
    assertStreamed(site, response)
  },

  'passes a line of 2 MB': async (site) => {
    const response = await site.request('long-line')

    const expectedText = `data: {"text":"${'x'.repeat(2_000_000)}"}\n\ndata: [DONE]\n\n`

    // `assert.equal` would print both strings.
    assert.ok(response.text === expectedText, `${response.text.length} characters arrived`)
  },

  'skips the early hints of the provider': async (site) => {
    const response = await site.request('early-hints')

    assert.equal(response.status, 200)
    assert.ok(response.text.endsWith('data: [DONE]\n\n'), 'the stream is incomplete')
  },

  'sends the API key of the provider and no credentials of the browser': async (site) => {
    const openaiResponse = await site.request('stream', {
      provider: 'openai',
      query: { count: 1 },
      headers: { 'x-api-key': 'key-from-the-browser' },
    })
    const anthropicResponse = await site.request('stream', {
      provider: 'anthropic',
      query: { count: 1 },
    })

    const openaiRequest = await findProviderRequest(openaiResponse.id)
    assert.equal(openaiRequest.method, 'POST')
    assert.equal(openaiRequest.bodyBytes, requestBody.length)
    assert.equal(openaiRequest.headers['content-type'], 'application/json')
    assert.equal(openaiRequest.headers.authorization, 'Bearer openai-key')
    assert.equal(openaiRequest.headers['x-api-key'], undefined)
    assert.equal(openaiRequest.headers.cookie, undefined)
    assert.equal(openaiRequest.headers['x-csrf'], undefined)

    const anthropicRequest = await findProviderRequest(anthropicResponse.id)
    assert.equal(anthropicRequest.headers['x-api-key'], 'anthropic-key')
    assert.equal(anthropicRequest.headers.authorization, undefined)
  },

  'forwards an error of the provider with its retry delay': async (site) => {
    const response = await site.request('rate-limit')

    assert.equal(response.status, 429)
    assert.equal(response.headers['x-copilot-upstream'], '1')
    assert.equal(response.headers['retry-after'], '7')
    assert.equal(response.text, '{"error":{"message":"Slow down"}}')
  },

  'forwards an error page of the provider as the provider’s': async (site) => {
    const response = await site.request('error-page')

    assert.equal(response.status, 502)
    assert.equal(response.headers['x-copilot-upstream'], '1')
    assert.match(response.text, /502 Bad Gateway/)
  },

  'answers with a 502 of its own when the provider closes the connection unanswered': async (
    site,
  ) => {
    const response = await site.request('no-answer')

    assert.equal(response.status, 502)
    assert.equal(response.headers['x-copilot-upstream'], undefined)
    assert.match(JSON.parse(response.text).message, /^Upstream request failed: /)
  },

  'answers with a 502 of its own when the provider dies after its headers': async (site) => {
    const response = await site.request('dies-after-headers')

    assert.equal(response.status, 502)
    assert.equal(response.headers['x-copilot-upstream'], undefined)
    assert.equal(response.headers['retry-after'], undefined)
    assert.match(JSON.parse(response.text).message, /^Upstream request failed: /)
  },

  'appends a failure to a stream that has started': async (site) => {
    const response = await site.request('dies-mid-stream')

    assert.equal(response.status, 200)
    assert.match(response.text, /: __KIRBY_COPILOT_PROXY_ERROR__ Upstream request failed: .+\n\n$/)
  },

  'refuses a target on another host': async (site) => {
    const response = await site.request('stream', { target: 'https://example.com/v1/stream' })

    assert.equal(response.status, 400)
    assert.equal(JSON.parse(response.text).message, 'Proxy target host not allowed: example.com')
  },

  'refuses a request without a session': async (site) => {
    const response = await site.request('stream', { hasSession: false })

    assert.ok([401, 403].includes(response.status), `answered ${response.status}`)
    assert.equal(await findProviderRequest(response.id), undefined)
  },

  'ends the request to the provider when the client aborts': async (site, test) => {
    if (site.isBuffered) return test.skip()

    const response = await site.request('stream', {
      query: { count: 40, gap: 250 },
      abortAfter: 1300,
    })
    const providerRequest = await waitForProviderClose(response.id, 8000)

    assert.equal(providerRequest.isFinished, false, 'the provider generated to the end')
    assert.ok(providerRequest.writtenEvents < 40)
  },

  'keeps a stream alive through 32 seconds of silence': async (site) => {
    const response = await site.request('silence', { query: { seconds: 32 } })

    assert.equal(response.status, 200)
    assert.equal(response.error, undefined)
    assert.ok(response.text.endsWith('data: [DONE]\n\n'), 'the stream is incomplete')
    assert.ok(response.text.includes(': keepalive\n\n'), 'no heartbeat arrived')
  },
}

const shouldKeepContainers = process.argv.includes('--keep')
const nameFilters = process.argv.slice(2).filter((argument) => !argument.startsWith('--'))
const selectedServers = servers.filter(
  (server) => nameFilters.length === 0 || nameFilters.some((part) => server.name.includes(part)),
)

describe('proxy', { concurrency: true }, () => {
  before(() => {
    assert.ok(
      existsSync(path.join(matrixRoot, '../../vendor/getkirby/cms/router.php')),
      'Kirby is missing from `vendor/`. Run `composer install` first.',
    )
    compose('up', '-d', '--build', '--wait')
  })

  after(() => {
    if (!shouldKeepContainers) compose('down', '--volumes')
  })

  for (const server of selectedServers) {
    // `php -S` serves one request at a time, and an abort only counts once PHP
    // has started on it.
    describe(server.name, { concurrency: false }, () => {
      let site

      before(async () => {
        site = await signIn(server)
      })

      for (const [scenarioName, runScenario] of Object.entries(scenarios)) {
        it(scenarioName, (test) => runScenario(site, test))
      }
    })
  }
})

function compose(...args) {
  execFileSync('docker', ['compose', ...args], { cwd: matrixRoot, stdio: 'inherit' })
}

async function signIn(server) {
  const baseUrl = `http://127.0.0.1:${server.port}`
  const httpAuthHeaders = server.httpAuth ? { authorization: `Basic ${btoa(server.httpAuth)}` } : {}
  const response = await fetchLogin(server, baseUrl, httpAuthHeaders)
  const { csrf, sapi } = await response.json()
  const cookie = response.headers
    .getSetCookie()
    .map((setCookie) => setCookie.split(';')[0])
    .join('; ')

  assert.equal(sapi, server.sapi)

  return {
    ...server,
    request: (scenario, options) =>
      requestProxy({ baseUrl, httpAuthHeaders, cookie, csrf }, scenario, options),
  }
}

/** Retries, since the web server answers before Kirby does. */
async function fetchLogin(server, baseUrl, headers) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(`${baseUrl}/matrix/login`, { headers })
      if (response.ok) return response
    } catch {}

    if (attempt === 30) assert.fail(`${server.name} does not answer`)
    await sleep(1000)
  }
}

async function requestProxy(
  { baseUrl, httpAuthHeaders, cookie, csrf },
  scenario,
  { provider = 'anthropic', query = {}, headers = {}, target, hasSession = true, abortAfter } = {},
) {
  const id = crypto.randomUUID()
  const targetUrl =
    target ?? `http://provider:9000/v1/${scenario}?${new URLSearchParams({ ...query, id })}`
  const startedAt = performance.now()
  const arrivalTimes = []
  const result = { id, text: '' }

  try {
    const response = await fetch(`${baseUrl}/api/__copilot__/proxy?provider=${provider}`, {
      method: 'POST',
      body: requestBody,
      signal: abortAfter ? AbortSignal.timeout(abortAfter) : undefined,
      headers: {
        ...httpAuthHeaders,
        ...(hasSession && { cookie, 'x-csrf': csrf }),
        'x-proxy-target': targetUrl,
        'content-type': 'application/json',
        ...headers,
      },
    })
    result.status = response.status
    result.headers = Object.fromEntries(response.headers)

    const decoder = new TextDecoder()
    for await (const chunk of response.body) {
      arrivalTimes.push(performance.now() - startedAt)
      result.text += decoder.decode(chunk, { stream: true })
    }
  } catch (error) {
    result.error = error
  }

  result.burstCount = arrivalTimes.filter(
    (time, index) => index === 0 || time - arrivalTimes[index - 1] > 120,
  ).length

  return result
}

function assertStreamed(site, response) {
  if (site.isBuffered) return

  assert.ok(response.burstCount >= 6, `the events arrived in ${response.burstCount} bursts`)
}

async function findProviderRequest(id) {
  const response = await fetch(`${providerUrl}/log`)
  const providerRequests = await response.json()

  return providerRequests.find((providerRequest) => providerRequest.id === id)
}

async function waitForProviderClose(id, timeout) {
  const deadline = performance.now() + timeout

  while (performance.now() < deadline) {
    const providerRequest = await findProviderRequest(id)
    if (providerRequest?.isClosed) return providerRequest
    await sleep(500)
  }

  assert.fail(`the request to the provider stayed open for ${timeout / 1000} seconds`)
}
