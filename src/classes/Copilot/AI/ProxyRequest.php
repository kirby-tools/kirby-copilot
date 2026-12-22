<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI;

/**
 * @internal
 */
final readonly class ProxyRequest
{
    /**
     * @param list<string> $headers
     */
    public function __construct(
        public string $url,
        public array $headers,
        public string $body,
    ) {
    }
}
