<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI;

use Kirby\Cms\App;
use Kirby\Exception\Exception;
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
     * Request headers that the AI SDK's providers send, without the one that
     * carries the API key.
     */
    private const FORWARDED_HEADERS = [
        'user-agent',
        'openai-organization',
        'openai-project',
        'anthropic-version',
        'anthropic-beta',
    ];

    public function __construct(
        private readonly App $kirby,
        private readonly ProxyTransport $transport,
    ) {
    }

    /**
     * @throws InvalidArgumentException When the provider, its API key or the requested proxy target is invalid
     * @throws Exception When the transport fails before any output reached the client
     */
    public function handle(): void
    {
        // A host can disable either function, which removes it instead of
        // making it fail.
        if (function_exists('set_time_limit')) {
            set_time_limit(0);
        }

        // PHP would otherwise end the script inside the relay's write, where
        // the upstream request stays open and the provider keeps generating.
        if (function_exists('ignore_user_abort')) {
            ignore_user_abort(true);
        }

        $providerParameter = $this->kirby->request()->query()->get('provider');
        $provider = ProviderName::tryFrom((string)$providerParameter)
            ?? throw new InvalidArgumentException('Invalid provider: ' . $providerParameter);

        $apiKey = $provider->apiKey($this->kirby)
            ?? throw new InvalidArgumentException('Missing API key for provider: ' . $provider->value);

        $request = new ProxyRequest(
            url: $this->targetUrl($provider),
            headers: $this->upstreamHeaders($provider, $apiKey),
            body: (string)file_get_contents('php://input'),
        );

        $relay = new ProxyRelay();
        $result = $this->transport->stream($request, $relay);

        if ($result->errorCode === 0 || $relay->isClientGone()) {
            return;
        }

        error_log("Kirby Copilot proxy cURL error ({$result->errorCode}): " . $result->errorMessage);

        $message = 'Upstream request failed: ' . $result->errorMessage;

        if (!$relay->hasStarted()) {
            $relay->discardHeaders();

            // TODO: Drop K4 compat in v4 – use named args `message:` and `httpCode:` once Kirby 5 is the floor.
            throw new Exception(['fallback' => $message, 'httpCode' => 502]);
        }

        $relay->fail($message);
    }

    /**
     * Prevents SSRF and keeps one provider's key out of another's hands.
     */
    private function targetUrl(ProviderName $provider): string
    {
        $targetUrl = $this->kirby->request()->header('X-Proxy-Target');

        if ($targetUrl === null || $targetUrl === '') {
            throw new InvalidArgumentException('Missing X-Proxy-Target header');
        }

        $parsedTarget = parse_url($targetUrl);
        $targetScheme = strtolower($parsedTarget['scheme'] ?? '');
        $targetHost = strtolower($parsedTarget['host'] ?? '');

        if (!in_array($targetScheme, ['http', 'https'], true) || $targetHost === '') {
            throw new InvalidArgumentException('Invalid proxy target URL');
        }

        $allowedHosts = [$provider->defaultHost()];

        $configuredBaseUrl = ProviderName::providers($this->kirby)[$provider->value]['baseUrl'] ?? null;
        if (is_string($configuredBaseUrl)) {
            $configuredHost = parse_url($configuredBaseUrl, PHP_URL_HOST);
            if (is_string($configuredHost) && $configuredHost !== '') {
                $allowedHosts[] = strtolower($configuredHost);
            }
        }

        if (!in_array($targetHost, $allowedHosts, true)) {
            throw new InvalidArgumentException('Proxy target host not allowed: ' . $targetHost);
        }

        return $targetUrl;
    }

    /**
     * @return list<string>
     */
    private function upstreamHeaders(ProviderName $provider, string $apiKey): array
    {
        // Never the request's own `Authorization`: with HTTP auth in front of
        // the site, it holds the credentials of the browser.
        $headers = [$provider->authHeader($apiKey)];

        foreach ($this->kirby->request()->headers() as $name => $value) {
            if (in_array(strtolower($name), self::FORWARDED_HEADERS, true)) {
                $headers[] = "{$name}: {$value}";
            }
        }

        // Content-Type isn't prefixed with `HTTP_` in `$_SERVER`, so Kirby's
        // `headers()` excludes it. Forward it to prevent body misinterpretation.
        $environment = $this->kirby->environment();
        $contentType = $environment->get('CONTENT_TYPE') ?? $environment->get('HTTP_CONTENT_TYPE');
        if ($contentType !== null && $contentType !== '') {
            $headers[] = "Content-Type: {$contentType}";
        }

        return $headers;
    }
}
