<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI\Providers;

use Anthropic\Client as AnthropicClient;
use Anthropic\Core\Exceptions\APIException;
use Anthropic\Messages\Message;
use Anthropic\Messages\TextBlock;
use Anthropic\RequestOptions;
use JohannSchopplich\Copilot\AI\Exception\ProviderException;
use JohannSchopplich\Copilot\AI\ProviderConfig;
use JohannSchopplich\Copilot\AI\ProviderName;
use Kirby\Exception\AuthException;
use Throwable;

/**
 * Anthropic provider backed by the official `anthropic-ai/sdk`.
 *
 * Anthropic's wire format differs from OpenAI's, so this provider does not
 * extend {@see OpenAIProvider}. Retry is handled by the SDK.
 *
 * @internal
 */
final class AnthropicProvider implements Provider
{
    public const DEFAULT_BASE_URL = 'https://api.anthropic.com';
    public const DEFAULT_MAX_TOKENS = 32000;

    private const SUPPORTED_STRING_FORMATS = ['date-time', 'time', 'date', 'duration', 'email', 'hostname', 'uri', 'ipv4', 'ipv6', 'uuid'];
    private const DESCRIPTION_CONSTRAINT_KEYS = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'pattern', 'minItems', 'maxItems', 'uniqueItems', 'minProperties', 'maxProperties', 'not'];

    public function __construct(
        private readonly ProviderConfig $config,
        private readonly AnthropicClient|null $client = null,
    ) {
    }

    public function generateObject(array $messages, array $schema): array
    {
        [$chatMessages, $system] = $this->splitSystemPrompt($messages);

        $request = [
            'model' => $this->model(),
            'maxTokens' => self::DEFAULT_MAX_TOKENS,
            'messages' => $chatMessages,
            'system' => $system,
            ...$this->config->options,
            'outputConfig' => [
                ...$this->outputConfig(),
                'format' => ['type' => 'json_schema', 'schema' => $this->sanitizeSchema($schema)],
            ],
        ];

        try {
            $message = $this->client()->messages->create(...$request);
        } catch (APIException $e) {
            $this->fail(
                reason: 'request failed: ' . $this->reasonOf($e),
                httpCode: $e->status,
                previous: $e,
            );
        }

        $content = $this->firstTextBlock($message->content);
        $this->assertComplete($message, $content);
        $decoded = json_decode($content ?? '', associative: true);

        if (!is_array($decoded) || ($decoded !== [] && array_is_list($decoded))) {
            $this->fail(
                reason: 'response was not a JSON object',
                responseExcerpt: $content,
                responseId: $message->id,
            );
        }

        return $decoded;
    }

    public function generateText(array $messages): string
    {
        [$chatMessages, $system] = $this->splitSystemPrompt($messages);

        $request = [
            'model' => $this->model(),
            'maxTokens' => self::DEFAULT_MAX_TOKENS,
            'messages' => $chatMessages,
            'system' => $system,
            ...$this->config->options,
        ];
        $outputConfig = $this->outputConfig();

        if ($outputConfig !== []) {
            $request['outputConfig'] = $outputConfig;
        }

        try {
            $message = $this->client()->messages->create(...$request);
        } catch (APIException $e) {
            $this->fail(
                reason: 'request failed: ' . $this->reasonOf($e),
                httpCode: $e->status,
                previous: $e,
            );
        }

        $textParts = [];

        foreach ($message->content as $block) {
            if ($block instanceof TextBlock) {
                $textParts[] = $block->text;
            }
        }

        $text = implode('', $textParts);
        $this->assertComplete($message, $text);

        if ($textParts === []) {
            $this->fail(
                reason: 'response did not contain a text block',
                responseId: $message->id,
            );
        }

        return $text;
    }

    /**
     * @param list<array{role: string, content: string}> $messages
     * @return array{0: list<array{role: string, content: string}>, 1: string|null}
     */
    private function splitSystemPrompt(array $messages): array
    {
        $systemParts = [];
        $chatMessages = [];

        foreach ($messages as $message) {
            if (($message['role'] ?? null) === 'system') {
                $systemParts[] = $message['content'];
            } else {
                $chatMessages[] = $message;
            }
        }

        return [
            $chatMessages,
            $systemParts !== [] ? implode("\n\n", $systemParts) : null,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function outputConfig(): array
    {
        return [
            ...($this->config->reasoningEffort !== null ? ['effort' => $this->config->reasoningEffort] : []),
            ...($this->config->options['outputConfig'] ?? []),
        ];
    }

    /**
     * Keeps a cut-off or refused response from surfacing as malformed JSON or
     * passing as complete text.
     */
    private function assertComplete(Message $message, string|null $content): void
    {
        $reason = match ($message->stopReason) {
            'max_tokens' => 'response was cut off at the output token limit',
            'model_context_window_exceeded' => 'response was cut off at the context window',
            'refusal' => 'model refused the request',
            default => null,
        };

        if ($reason === null) {
            return;
        }

        $category = $message->stopDetails?->category;

        $this->fail(
            reason: $reason . ': stop reason ' . $message->stopReason . ($category !== null ? ', category ' . $category : ''),
            responseExcerpt: $content,
            responseId: $message->id,
        );
    }

    /**
     * Moves the constraint keywords Anthropic's structured output rejects into
     * the description and closes objects, after the AI SDK's Anthropic provider.
     */
    private function sanitizeSchema(array $schema, string $path = '#'): array
    {
        $constraints = [];

        foreach (self::DESCRIPTION_CONSTRAINT_KEYS as $key) {
            if (isset($schema[$key]) && $schema[$key] !== false) {
                $value = is_string($schema[$key]) ? $schema[$key] : json_encode($schema[$key]);
                $constraints[] = strtolower(preg_replace('#[A-Z]#', ' $0', $key)) . ': ' . $value;
                unset($schema[$key]);
            }
        }

        if (isset($schema['format']) && !in_array($schema['format'], self::SUPPORTED_STRING_FORMATS, true)) {
            $constraints[] = 'format: ' . $schema['format'];
            unset($schema['format']);
        }

        if ($constraints !== []) {
            $text = implode('; ', $constraints) . '.';
            $schema['description'] = isset($schema['description']) ? $schema['description'] . "\n" . $text : $text;
        }

        $additionalProperties = $schema['additionalProperties'] ?? null;
        $isPropertylessObject = !isset($schema['properties']) &&
            $additionalProperties !== false &&
            (($schema['type'] ?? null) === 'object' || $additionalProperties !== null);

        // An empty `additionalProperties` schema allows any value, like `true`.
        if ((is_array($additionalProperties) && $additionalProperties !== []) || $isPropertylessObject) {
            $this->fail(
                reason: 'schema not supported: "' . $path . '" is a map, but structured output returns only the keys listed in `properties` – list them there or use an array of key-value objects',
                httpCode: 400,
            );
        }

        if (($schema['type'] ?? null) === 'object' || isset($schema['properties'])) {
            $schema['additionalProperties'] = false;
        }

        if (isset($schema['oneOf'])) {
            $schema['anyOf'] ??= $schema['oneOf'];
            unset($schema['oneOf']);
        }

        foreach (['properties', '$defs', 'definitions', 'anyOf', 'allOf'] as $key) {
            if (!isset($schema[$key]) || !is_array($schema[$key])) {
                continue;
            }

            foreach ($schema[$key] as $name => $definition) {
                if (is_array($definition)) {
                    $schema[$key][$name] = $this->sanitizeSchema($definition, $path . '/' . $key . '/' . $name);
                }
            }
        }

        if (isset($schema['items']) && is_array($schema['items'])) {
            $schema['items'] = $this->sanitizeSchema($schema['items'], $path . '/items');
        }

        return $schema;
    }

    private function client(): AnthropicClient
    {
        return $this->client ?? new AnthropicClient(
            apiKey: $this->apiKey(),
            baseUrl: $this->baseUrl(),
            requestOptions: RequestOptions::with(transporter: $this->config->httpClient()),
        );
    }

    private function model(): string
    {
        return $this->config->model ?? $this->providerName()->defaultModel();
    }

    /**
     * @throws ProviderException Always; this is the single exit for provider failures.
     */
    private function fail(
        string $reason,
        string|null $responseExcerpt = null,
        string|null $responseId = null,
        int|null $httpCode = null,
        Throwable|null $previous = null,
    ): never {
        throw new ProviderException(
            providerName: $this->providerName(),
            reason: $reason,
            model: $this->model(),
            responseId: $responseId,
            responseExcerpt: $responseExcerpt,
            httpCode: $httpCode,
            previous: $previous,
        );
    }

    /**
     * Collapses the SDK's message to one line and appends the cause, which a
     * connection failure carries only in `previous` – its own message is the
     * bare class banner.
     */
    private function reasonOf(APIException $e): string
    {
        $reason = $e->getMessage();
        $cause = $e->getPrevious()?->getMessage();

        if ($cause !== null && $cause !== '') {
            $reason = rtrim($reason) . ': ' . $cause;
        }

        return trim((string)preg_replace('/\s+/', ' ', $reason));
    }

    /**
     * @param array<int, mixed> $blocks
     */
    private function firstTextBlock(array $blocks): string|null
    {
        foreach ($blocks as $block) {
            if ($block instanceof TextBlock) {
                return $block->text;
            }
        }

        return null;
    }

    private function baseUrl(): string
    {
        return $this->config->baseUrl ?? self::DEFAULT_BASE_URL;
    }

    /**
     * @throws AuthException When the provider has no API key configured
     */
    private function apiKey(): string
    {
        if ($this->config->apiKey === null) {
            throw new AuthException(
                message: 'Missing API key in "johannschopplich.copilot.providers.' . $this->providerName()->value . '.apiKey"'
            );
        }

        return $this->config->apiKey;
    }

    private function providerName(): ProviderName
    {
        return ProviderName::Anthropic;
    }
}
