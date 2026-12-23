import http from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import zlib from 'node:zlib'

const requests = []
const eventStream = { 'content-type': 'text/event-stream' }

function event(index) {
  return `data: {"index":${index}}\n\n`
}

const scenarios = {
  async stream(response, { count = 8, gap = 300 }, entry) {
    response.writeHead(200, eventStream)

    for (let index = 0; index < count && !response.destroyed; index++) {
      response.write(event(index))
      entry.writtenEvents++
      await sleep(Number(gap))
    }

    response.end('data: [DONE]\n\n')
  },
  async silence(response, { seconds }) {
    response.writeHead(200, eventStream)
    response.write(event(0))
    await sleep(Number(seconds) * 1000)
    response.end(`${event(1)}data: [DONE]\n\n`)
  },
  async gzip(response) {
    response.writeHead(200, { ...eventStream, 'content-encoding': 'gzip' })
    const gzip = zlib.createGzip({ flush: zlib.constants.Z_SYNC_FLUSH })
    gzip.pipe(response)

    for (let index = 0; index < 8; index++) {
      gzip.write(event(index))
      await sleep(300)
    }

    gzip.end('data: [DONE]\n\n')
  },
  'early-hints': async function (response) {
    response.writeEarlyHints({ link: '</style.css>; rel=preload' })
    response.writeHead(200, eventStream)
    response.end(`${event(0)}data: [DONE]\n\n`)
  },
  'long-line': async function (response) {
    response.writeHead(200, eventStream)
    response.end(`data: {"text":"${'x'.repeat(2_000_000)}"}\n\ndata: [DONE]\n\n`)
  },
  'rate-limit': async function (response) {
    response.writeHead(429, { 'content-type': 'application/json', 'retry-after': '7' })
    response.end('{"error":{"message":"Slow down"}}')
  },
  'error-page': async function (response) {
    response.writeHead(502, { 'content-type': 'text/html' })
    response.end('<html><h1>502 Bad Gateway</h1></html>')
  },
  'no-answer': async function (response) {
    response.socket.destroy()
  },
  'dies-after-headers': async function (response) {
    response.writeHead(429, { 'content-type': 'application/json', 'retry-after': '7' })
    response.flushHeaders()
    await sleep(100)
    response.destroy()
  },
  'dies-mid-stream': async function (response) {
    response.writeHead(200, eventStream)

    for (let index = 0; index < 3; index++) {
      response.write(event(index))
      await sleep(200)
    }

    response.destroy()
  },
}

http
  .createServer(async (request, response) => {
    const url = new URL(request.url, 'http://provider')
    const scenario = url.pathname.split('/').pop()
    const query = Object.fromEntries(url.searchParams)

    if (scenario === 'log') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(requests))
      return
    }

    const entry = {
      id: query.id,
      method: request.method,
      headers: request.headers,
      bodyBytes: 0,
      writtenEvents: 0,
      isClosed: false,
      isFinished: false,
    }
    requests.push(entry)
    response.on('close', () => {
      entry.isClosed = true
      entry.isFinished = response.writableEnded
    })

    for await (const chunk of request) {
      entry.bodyBytes += chunk.length
    }

    if (!scenarios[scenario]) {
      response.writeHead(404, { 'content-type': 'application/json' })
      response.end(`{"error":{"message":"No scenario ${scenario}"}}`)
      return
    }

    await scenarios[scenario](response, query, entry)
  })
  .listen(9000)
