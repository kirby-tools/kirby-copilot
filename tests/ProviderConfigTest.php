<?php

declare(strict_types = 1);

use JohannSchopplich\Copilot\AI\ProviderConfig;
use JohannSchopplich\Copilot\AI\ProviderName;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

final class ProviderConfigTest extends TestCase
{
    #[Test]
    public function defaults_the_timeout_to_120_seconds(): void
    {
        $client = (new ProviderConfig(name: ProviderName::OpenAI))->httpClient();

        $this->assertSame(120, $client->getConfig('timeout'));
    }

    #[Test]
    public function caps_the_connection_phase_at_10_seconds(): void
    {
        $client = (new ProviderConfig(name: ProviderName::OpenAI))->httpClient();

        $this->assertSame(10, $client->getConfig('connect_timeout'));
    }
}
