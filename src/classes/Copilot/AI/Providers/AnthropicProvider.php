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
use Throwable;

/**
 * Anthropic provider backed by the official `anthropic-ai/sdk`.
 *
 * Retry is handled by the SDK.
 *
 * @internal
 */
final class AnthropicProvider implements Provider
{
    public const DEFAULT_MAX_TOKENS = 32000;

    private const DESCRIPTION_CONSTRAINT_KEYS = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'pattern', 'minItems', 'maxItems', 'uniqueItems', 'minProperties', 'maxProperties', 'not'];

    public function __construct(
        private readonly ProviderConfig $config,
        private readonly AnthropicClient|null $client = null,
    ) {
    }

    public function generateObject(array $messages, array $schema): array
    {
        $message = $this->createMessage($messages, [
            'format' => ['type' => 'json_schema', 'schema' => $this->sanitizeSchema($schema)],
        ]);
        $content = $this->textOf($message);
        $decodedContent = json_decode($content ?? '', associative: true);

        if (!is_array($decodedContent) || ($decodedContent !== [] && array_is_list($decodedContent))) {
            $this->fail(
                reason: 'response was not a JSON object',
                responseExcerpt: $content,
                responseId: $message->id,
            );
        }

        return $decodedContent;
    }

    public function generateText(array $messages): string
    {
        $message = $this->createMessage($messages);
        $text = $this->textOf($message);

        if ($text === null) {
            $this->fail(
                reason: 'response did not contain a text block',
                responseId: $message->id,
            );
        }

        return $text;
    }

    /**
     * @param list<array{role: string, content: string}> $messages
     * @param array<string, mixed> $outputConfig
     */
    private function createMessage(array $messages, array $outputConfig = []): Message
    {
        [$chatMessages, $systemPrompt] = $this->splitSystemPrompt($messages);

        $request = [
            'model' => $this->config->model,
            'maxTokens' => self::DEFAULT_MAX_TOKENS,
            'messages' => $chatMessages,
            'system' => $systemPrompt,
            ...$this->config->options,
        ];
        $outputConfig = [...$this->outputConfig(), ...$outputConfig];

        if ($outputConfig !== []) {
            $request['outputConfig'] = $outputConfig;
        }

        try {
            $message = $this->client()->messages->create(...$request);
        } catch (APIException $exception) {
            $this->fail(
                reason: 'request failed: ' . $exception->getMessage(),
                httpCode: $exception->status,
                previous: $exception,
            );
        }

        $this->assertComplete($message);

        return $message;
    }

    private function textOf(Message $message): string|null
    {
        $textParts = [];

        foreach ($message->content as $block) {
            if ($block instanceof TextBlock) {
                $textParts[] = $block->text;
            }
        }

        return $textParts !== [] ? implode('', $textParts) : null;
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
    private function assertComplete(Message $message): void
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

        $this->fail(
            reason: $reason,
            responseExcerpt: $this->textOf($message),
            responseId: $message->id,
        );
    }

    /**
     * Moves the constraint keywords Anthropic's structured output rejects into
     * the description, after the AI SDK's Anthropic provider.
     */
    private function sanitizeSchema(array $schema): array
    {
        $constraints = [];

        foreach (self::DESCRIPTION_CONSTRAINT_KEYS as $key) {
            if (isset($schema[$key]) && $schema[$key] !== false) {
                $value = is_string($schema[$key]) ? $schema[$key] : json_encode($schema[$key]);
                $constraints[] = strtolower(preg_replace('#[A-Z]#', ' $0', $key)) . ': ' . $value;
                unset($schema[$key]);
            }
        }

        if ($constraints !== []) {
            $text = implode('; ', $constraints) . '.';
            $schema['description'] = isset($schema['description']) ? $schema['description'] . "\n" . $text : $text;
        }

        foreach (['properties', '$defs', 'definitions', 'anyOf', 'allOf'] as $key) {
            if (!isset($schema[$key]) || !is_array($schema[$key])) {
                continue;
            }

            foreach ($schema[$key] as $name => $definition) {
                if (is_array($definition)) {
                    $schema[$key][$name] = $this->sanitizeSchema($definition);
                }
            }
        }

        if (isset($schema['items']) && is_array($schema['items'])) {
            $schema['items'] = $this->sanitizeSchema($schema['items']);
        }

        return $schema;
    }

    private function client(): AnthropicClient
    {
        return $this->client ?? new AnthropicClient(
            apiKey: $this->config->requireApiKey(),
            // The `baseUrl` is the versioned root the Panel calls, and the SDK
            // adds `v1/` to every path itself.
            baseUrl: (string)preg_replace('#/v1/?$#', '', $this->config->baseUrl),
            requestOptions: RequestOptions::with(transporter: $this->config->httpClient()),
        );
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
            providerName: $this->config->name,
            reason: $reason,
            model: $this->config->model,
            responseId: $responseId,
            responseExcerpt: $responseExcerpt,
            httpCode: $httpCode,
            previous: $previous,
        );
    }
}
