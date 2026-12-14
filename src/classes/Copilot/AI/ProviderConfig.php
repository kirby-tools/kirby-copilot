<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI;

use GuzzleHttp\Client as GuzzleClient;
use Kirby\Exception\AuthException;

final readonly class ProviderConfig
{
    public const DEFAULT_TIMEOUT = 120;

    public string $model;
    public string $baseUrl;

    /**
     * @param array<string, mixed> $options Provider-specific pass-through options merged into the request payload
     * @param string|null $reasoningEffort The `reasoningEffort` option as set, which an effort in `$options` overrides
     */
    public function __construct(
        public ProviderName $name,
        public string|null $apiKey = null,
        string|null $model = null,
        string|null $baseUrl = null,
        public array $options = [],
        public int $timeout = self::DEFAULT_TIMEOUT,
        public string|null $reasoningEffort = null,
    ) {
        $this->model = $model ?? $name->defaultModel();
        $this->baseUrl = $baseUrl ?? $name->defaultBaseUrl();
    }

    public function requireApiKey(): string
    {
        return $this->apiKey ?? throw new AuthException(
            message: 'Missing API key in "johannschopplich.copilot.providers.' . $this->name->value . '.apiKey"'
        );
    }

    /**
     * Builds the HTTP client both provider SDKs talk through. Left to
     * discovery, both SDKs take an unconfigured client, and a stalled socket
     * then blocks forever.
     */
    public function httpClient(): GuzzleClient
    {
        return new GuzzleClient([
            'timeout' => $this->timeout,
            // Fixed, so an unreachable host fails as one and not as a slow one.
            'connect_timeout' => 10,
        ]);
    }
}
