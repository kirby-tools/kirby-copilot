<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI;

use Kirby\Cms\App;

final readonly class Resolver
{
    /**
     * @param array<string, array<string, mixed>> $providers Per-provider config keyed by lowercase provider name
     */
    public function __construct(
        public ProviderName $defaultProvider,
        public array $providers,
        public string|null $reasoningEffort = null,
    ) {
    }

    public static function fromKirbyOptions(): self
    {
        $kirby = App::instance();
        $config = $kirby->option('johannschopplich.copilot', []);
        $reasoningEffort = $config['reasoningEffort'] ?? null;

        return new self(
            defaultProvider: ProviderName::fromOption($config['provider'] ?? null),
            providers: ProviderName::normalizeProviders($config['providers'] ?? null),
            // Sent as set, without the Panel's default or the AI SDK's mapping,
            // so a value the model rejects fails with the provider's own error.
            reasoningEffort: is_string($reasoningEffort) && $reasoningEffort !== 'provider-default' ? $reasoningEffort : null,
        );
    }

    public function forProvider(ProviderName $name): ProviderConfig
    {
        $config = $this->providers[$name->value] ?? [];

        $apiKey = ProviderName::resolveApiKey($config['apiKey'] ?? null, App::instance());

        $timeout = (int)($config['timeout'] ?? 0);

        return new ProviderConfig(
            name: $name,
            apiKey: ProviderName::isUsableApiKey($apiKey) ? $apiKey : null,
            model: isset($config['model']) ? (string)$config['model'] : null,
            // An empty value counts as unset, as in the Panel, so the key never
            // goes to openai-php's fallback host.
            baseUrl: is_string($config['baseUrl'] ?? null) && $config['baseUrl'] !== '' ? $config['baseUrl'] : null,
            // `completionModel`, `api` and `options` steer the Panel's AI SDK
            // client, `timeout` steers the HTTP client here. None of them is a
            // vendor request parameter, so all four are dropped rather than
            // forwarded.
            options: array_diff_key($config, [
                'apiKey' => true,
                'model' => true,
                'baseUrl' => true,
                'completionModel' => true,
                'api' => true,
                'options' => true,
                'timeout' => true,
            ]),
            // Zero, which a mistyped value casts to, would reach Guzzle as no
            // timeout at all.
            timeout: $timeout > 0 ? $timeout : ProviderConfig::DEFAULT_TIMEOUT,
            reasoningEffort: $this->reasoningEffort,
        );
    }
}
