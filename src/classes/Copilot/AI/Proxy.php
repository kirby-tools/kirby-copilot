<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI;

use Kirby\Cms\App;
use Kirby\Cms\Response;
use Kirby\Exception\InvalidArgumentException;

/**
 * Server-side pass-through that forwards Panel AI requests to the configured
 * provider, guarding the API key and the allowed upstream hosts.
 *
 * @internal
 */
final class Proxy
{
    /**
     * Marker that opens the SSE comment line carrying an upstream failure to
     * the Panel once the response has started streaming.
     */
    public const ERROR_MARKER = '__KIRBY_COPILOT_PROXY_ERROR__';

    public const API_KEY_MARKER = '__KIRBY_COPILOT_PROXY__';

    /**
     * Response header that tells the Panel a status is not from a web server
     * in front of the site.
     */
    public const UPSTREAM_HEADER = 'X-Copilot-Upstream';

    public function __construct(
        private readonly App $kirby,
        private readonly ProxyTransport $transport,
    ) {
    }

    /**
     * Validates and forwards the current request to the upstream provider.
     *
     * Returns a 502 JSON response when the transport fails before any output
     * reached the client, `null` otherwise – because the response streamed
     * cleanly, the failure was appended to it as a marker line, or the client
     * went away.
     *
     * @throws InvalidArgumentException When the provider, its API key or the requested proxy target is invalid
     */
    public function handle(): Response|null
    {
        $kirby = $this->kirby;

        // Ensure PHP doesn't time out during long AI generations. A host can
        // disable the function, which removes it instead of making it fail.
        if (function_exists('set_time_limit')) {
            set_time_limit(0);
        }

        // PHP would otherwise end the script inside the write callback, where
        // the upstream request stays open and the provider keeps generating.
        ignore_user_abort(true);

        $providerParameter = $kirby->request()->query()->get('provider');
        $provider = ProviderName::tryFrom((string)$providerParameter)
            ?? throw new InvalidArgumentException('Invalid provider: ' . $providerParameter);

        $apiKey = $provider->apiKey($kirby);

        if ($apiKey === null) {
            throw new InvalidArgumentException('Missing API key for provider: ' . $provider->value);
        }

        $targetUrl = $kirby->request()->header('X-Proxy-Target');

        if ($targetUrl === null || $targetUrl === '') {
            throw new InvalidArgumentException('Missing X-Proxy-Target header');
        }

        // Restrict the proxy target to the requested provider's default host
        // plus the host of its configured `providers.<provider>.baseUrl`.
        // Prevents SSRF via attacker-supplied targets, and pairing the host
        // with the provider keeps one provider's key out of another's hands.
        $parsedTarget = parse_url($targetUrl);
        $targetScheme = strtolower($parsedTarget['scheme'] ?? '');
        $targetHost = strtolower($parsedTarget['host'] ?? '');

        if (!in_array($targetScheme, ['http', 'https'], true) || $targetHost === '') {
            throw new InvalidArgumentException('Invalid proxy target URL');
        }

        $allowedHosts = [$provider->defaultHost()];

        $configuredBaseUrl = ProviderName::providers($kirby)[$provider->value]['baseUrl'] ?? null;
        if (is_string($configuredBaseUrl)) {
            $configuredHost = parse_url($configuredBaseUrl, PHP_URL_HOST);
            if (is_string($configuredHost) && $configuredHost !== '') {
                $allowedHosts[] = strtolower($configuredHost);
            }
        }

        if (!in_array($targetHost, $allowedHosts, true)) {
            throw new InvalidArgumentException('Proxy target host not allowed: ' . $targetHost);
        }

        $body = file_get_contents('php://input');

        // Upstream headers that the Vercel AI SDK provider packages actually send.
        // The auth header differs per provider: `authorization` (OpenAI and
        // Mistral, Bearer), `x-api-key` (Anthropic), `x-goog-api-key` (Google).
        $allowedUpstreamHeaders = [
            'user-agent',
            'authorization',
            'x-api-key',
            'x-goog-api-key',
            'openai-organization',
            'openai-project',
            'anthropic-version',
            'anthropic-beta',
            'anthropic-dangerous-direct-browser-access',
        ];

        $markerAuthHeaders = ['authorization', 'x-api-key', 'x-goog-api-key'];

        $curlHeaders = [];
        foreach ($kirby->request()->headers() as $name => $value) {
            $lowercaseName = strtolower($name);
            if (!in_array($lowercaseName, $allowedUpstreamHeaders, true)) {
                continue;
            }

            $hasMarker = str_contains($value, self::API_KEY_MARKER);

            if (in_array($lowercaseName, $markerAuthHeaders, true)) {
                // The proxy owns the API key, so an auth header only travels
                // upstream when it carries the marker. Site-level HTTP auth
                // otherwise hands the browser's own credentials to the vendor.
                if (!$hasMarker) {
                    continue;
                }

                $value = str_replace(self::API_KEY_MARKER, $apiKey, $value);
            } elseif ($hasMarker) {
                // Only the auth arm substitutes the marker, so this one would
                // travel upstream unsubstituted; drop the header instead.
                continue;
            }

            $curlHeaders[] = "{$name}: {$value}";
        }

        // Content-Type isn't prefixed with `HTTP_` in `$_SERVER`, so Kirby's
        // `headers()` excludes it. Forward it to prevent body misinterpretation.
        $contentType = $_SERVER['CONTENT_TYPE'] ?? $_SERVER['HTTP_CONTENT_TYPE'] ?? null;
        if ($contentType !== null && $contentType !== '') {
            $curlHeaders[] = "Content-Type: {$contentType}";
        } elseif (is_string($body) && preg_match('/^\s*[\[{]/', $body)) {
            $curlHeaders[] = 'Content-Type: application/json';
        }

        $isContentTypeSet = false;
        $lastStatus = 0;

        $hasStreamStarted = false;

        $curlOptions = [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_HTTPHEADER => $curlHeaders,
            // Forward upstream status + Content-Type so upstream errors
            // (e.g. Gateway 404 JSON) surface to the client correctly.
            CURLOPT_HEADERFUNCTION => function ($curlHandle, $header) use (&$isContentTypeSet, &$lastStatus) {
                if (preg_match('/^HTTP\/\S+\s+(\d+)/', $header, $matches)) {
                    $statusCode = (int)$matches[1];
                    // 1xx responses (100 Continue, 103 Early Hints) precede
                    // the final status line; skip them so the real 2xx-5xx wins.
                    if ($statusCode < 200) {
                        return strlen($header);
                    }
                    $lastStatus = $statusCode;
                    if (!headers_sent()) {
                        http_response_code($statusCode);
                        header(self::UPSTREAM_HEADER . ': 1');
                    }
                    $isContentTypeSet = false;
                    return strlen($header);
                }

                if (!$isContentTypeSet && !headers_sent() &&
                    preg_match('/^Content-Type:\s*(.+?)\s*$/i', $header, $matches)) {
                    header('Content-Type: ' . trim($matches[1]));
                    $isContentTypeSet = true;
                }

                // Forward Retry-After and similar variants on error responses so
                // the AI SDK retry middleware honors provider backoff.
                if ($lastStatus >= 400 && !headers_sent() &&
                    preg_match('/^(Retry-After(?:-Ms)?):\s*(.+?)\s*$/i', $header, $matches)) {
                    header($matches[1] . ': ' . $matches[2]);
                }

                return strlen($header);
            },
            // Stream to stdout chunk by chunk instead of buffering the body,
            // so the Panel renders tokens as they arrive.
            CURLOPT_WRITEFUNCTION => function ($curlHandle, $chunk) use (&$hasStreamStarted) {
                $hasStreamStarted = true;
                echo $chunk;
                flush();
                // Any other length makes cURL end the upstream request.
                return connection_aborted() === 1 ? 0 : strlen($chunk);
            },
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => 0,
            CURLOPT_LOW_SPEED_LIMIT => 1,
            // Reasoning-heavy models stall silently before the first
            // token; 4 minutes covers typical first-token latency.
            CURLOPT_LOW_SPEED_TIME => 240,
            CURLOPT_SSL_VERIFYPEER => true,
            // Transparently decompress gzip/deflate/br responses so
            // WRITEFUNCTION always sees plain bytes.
            CURLOPT_ENCODING => '',
        ];

        // Fall back to the CA bundle shipped with Kirby when the system has no
        // usable `curl.cainfo`, otherwise peer verification fails outright.
        $systemCaInfo = ini_get('curl.cainfo');
        if ($systemCaInfo === false || $systemCaInfo === '' || !@is_file($systemCaInfo)) {
            $curlOptions[CURLOPT_CAINFO] = $kirby->root('kirby') . '/cacert.pem';
        }

        $result = $this->transport->stream($targetUrl, $curlOptions);

        // The editor stopped the run, so nobody is left to report to.
        if (connection_aborted() === 1) {
            return null;
        }

        if ($result->errorCode !== 0) {
            error_log("Kirby Copilot proxy cURL error ({$result->errorCode}): " . $result->errorMessage);

            $message = 'Upstream request failed: ' . $result->errorMessage;

            // Once a byte has gone out the status line is spent, so the failure
            // has to travel in the stream itself, as a comment line that every
            // SSE parser drops before any provider schema sees it. Without it
            // the truncated stream reads as a finished generation.
            if ($hasStreamStarted) {
                echo ': ' . self::ERROR_MARKER . ' ' . preg_replace('/\s+/', ' ', $message) . "\n\n";
                flush();

                return null;
            }

            // Nothing streamed yet, so the Panel can still be told outright.
            return Response::json([
                'error' => [
                    'message' => $message,
                    'code'    => $result->errorCode,
                ],
            ], 502);
        }

        return null;
    }
}
