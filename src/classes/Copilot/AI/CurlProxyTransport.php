<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI;

/**
 * @internal
 */
final class CurlProxyTransport implements ProxyTransport
{
    public function __construct(
        private readonly string $fallbackCaFile,
    ) {
    }

    public function stream(ProxyRequest $request, ProxyRelay $relay): ProxyTransportResult
    {
        // Disable output buffering for real-time streaming.
        while (ob_get_level()) {
            ob_end_clean();
        }

        // Sent before the first byte, when the web server decides whether to
        // buffer. `no-transform` keeps CDNs such as Cloudflare from compressing
        // the event stream, which buffers chunks.
        header('Cache-Control: no-store, no-transform');
        // Disable nginx proxy buffering.
        header('X-Accel-Buffering: no');

        $curlOptions = [
            CURLOPT_POSTFIELDS => $request->body,
            CURLOPT_HTTPHEADER => $request->headers,
            CURLOPT_HEADERFUNCTION => function ($curlHandle, string $line) use ($relay): int {
                $relay->header($line);

                return strlen($line);
            },
            // Any length but the chunk's makes cURL end the request.
            CURLOPT_WRITEFUNCTION => fn ($curlHandle, string $chunk): int => $relay->write($chunk) ? strlen($chunk) : 0,
            // cURL calls the progress function about once a second, also
            // while the provider sends nothing.
            CURLOPT_NOPROGRESS => false,
            CURLOPT_XFERINFOFUNCTION => fn (): int => $relay->keepAlive() ? 0 : 1,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_LOW_SPEED_LIMIT => 1,
            // Reasoning-heavy models stall silently before the first
            // token; 4 minutes covers typical first-token latency.
            CURLOPT_LOW_SPEED_TIME => 240,
            // Transparently decompress gzip/deflate/br responses so the
            // relay always sees plain bytes.
            CURLOPT_ENCODING => '',
        ];

        $systemCaInfo = ini_get('curl.cainfo');
        if ($systemCaInfo === false || $systemCaInfo === '' || !@is_file($systemCaInfo)) {
            $curlOptions[CURLOPT_CAINFO] = $this->fallbackCaFile;
        }

        $curlHandle = curl_init($request->url);
        curl_setopt_array($curlHandle, $curlOptions);
        curl_exec($curlHandle);

        return new ProxyTransportResult(curl_errno($curlHandle), curl_error($curlHandle));
    }
}
