<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI;

use Closure;
use Kirby\Cms\App;
use Kirby\Exception\InvalidArgumentException;

enum ProviderName: string
{
    case OpenAI = 'openai';
    case Google = 'google';
    case Anthropic = 'anthropic';
    case Mistral = 'mistral';

    public function defaultModel(): string
    {
        return match ($this) {
            self::OpenAI => 'gpt-6.2-sol',
            self::Anthropic => 'claude-sonnet-5-5',
            self::Google => 'gemini-4-hydrogen',
            self::Mistral => 'mistral-large-4-0',
        };
    }

    public function defaultBaseUrl(): string
    {
        return match ($this) {
            self::OpenAI => 'https://api.openai.com/v1',
            self::Anthropic => 'https://api.anthropic.com/v1',
            self::Google => 'https://generativelanguage.googleapis.com/v1beta',
            self::Mistral => 'https://api.mistral.ai/v1',
        };
    }

    /**
     * Returns the host of the default base URL, which the AI SDK's provider
     * shares, for the proxy target allow-list.
     */
    public function defaultHost(): string
    {
        return (string)parse_url($this->defaultBaseUrl(), PHP_URL_HOST);
    }

    public function authHeader(string $apiKey): string
    {
        return match ($this) {
            self::OpenAI, self::Mistral => 'Authorization: Bearer ' . $apiKey,
            self::Anthropic => 'X-Api-Key: ' . $apiKey,
            self::Google => 'X-Goog-Api-Key: ' . $apiKey,
        };
    }

    /**
     * Resolves the `provider` option, which no fallback replaces: another
     * provider would receive the content of the site.
     */
    public static function fromOption(mixed $name): self
    {
        $name ??= self::Google->value;

        if (!is_string($name)) {
            throw new InvalidArgumentException(
                message: 'Invalid provider: expected string, got ' . get_debug_type($name)
            );
        }

        return self::tryFrom(strtolower($name)) ?? throw new InvalidArgumentException(
            message: 'Unknown provider "' . $name . '" – set "johannschopplich.copilot.provider" to one of: ' .
            implode(', ', array_column(self::cases(), 'value'))
        );
    }

    /**
     * Normalizes a raw `providers` option into the shape every consumer
     * expects: lowercased keys, so `providers.OpenAI` and `providers.openai`
     * resolve identically, and array entries only.
     *
     * @return array<string, array<string, mixed>>
     */
    public static function normalizeProviders(mixed $providers): array
    {
        if (!is_array($providers)) {
            return [];
        }

        return array_change_key_case(array_filter($providers, 'is_array'), CASE_LOWER);
    }

    /**
     * @return array<string, array<string, mixed>>
     */
    public static function providers(App $kirby): array
    {
        $config = $kirby->option('johannschopplich.copilot', []);

        return self::normalizeProviders($config['providers'] ?? null);
    }

    public static function resolveApiKey(mixed $apiKey, App $kirby): mixed
    {
        return $apiKey instanceof Closure ? $apiKey($kirby) : $apiKey;
    }

    /**
     * Shared by the providers and the Panel's `hasApiKey` flag, so the Panel
     * never reports a key the server would reject.
     */
    public static function isUsableApiKey(mixed $apiKey): bool
    {
        return is_string($apiKey) && $apiKey !== '';
    }

    public function apiKey(App $kirby): string|null
    {
        $apiKey = self::resolveApiKey(
            self::providers($kirby)[$this->value]['apiKey'] ?? null,
            $kirby,
        );

        return self::isUsableApiKey($apiKey) ? $apiKey : null;
    }
}
