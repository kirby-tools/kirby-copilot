<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI\Providers;

use Anthropic\Client as AnthropicClient;
use Anthropic\Core\Exceptions\APIException;
use Anthropic\Messages\Message;
use Anthropic\Messages\TextBlock;
use Anthropic\Messages\ToolUseBlock;
use Anthropic\RequestOptions;
use JohannSchopplich\Copilot\AI\Exception\ProviderException;
use JohannSchopplich\Copilot\AI\ProviderConfig;
use JohannSchopplich\Copilot\AI\ProviderName;
use Kirby\Exception\AuthException;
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
    public const DEFAULT_BASE_URL = 'https://api.anthropic.com/v1';
    public const DEFAULT_MAX_TOKENS = 32000;
    private const JSON_TOOL_NAME = 'json';

    public function __construct(
        private readonly ProviderConfig $config,
        private readonly AnthropicClient|null $client = null,
    ) {
    }

    /**
     * Offers the schema as a tool the model is free to call: Claude Sonnet 5.5
     * and Claude Opus 5.5 refuse a forced tool call, as does any model with
     * `thinking` enabled.
     */
    public function generateObject(array $messages, array $schema): array
    {
        [$chatMessages, $system] = $this->splitSystemPrompt([
            ...$messages,
            ['role' => 'system', 'content' => 'Respond by calling the `' . self::JSON_TOOL_NAME . '` tool.'],
        ]);

        $request = [
            'model' => $this->model(),
            'maxTokens' => self::DEFAULT_MAX_TOKENS,
            'messages' => $chatMessages,
            'system' => $system,
            'tools' => [
                [
                    'name' => self::JSON_TOOL_NAME,
                    'description' => 'Respond with a JSON object.',
                    'input_schema' => $schema,
                ],
            ],
            // Two calls of the tool would leave two answers to pick from.
            'toolChoice' => ['type' => 'auto', 'disableParallelToolUse' => true],
            ...$this->config->options,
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

        $text = $this->firstTextBlock($message->content);
        $this->assertComplete($message, $text);

        foreach ($message->content as $block) {
            if ($block instanceof ToolUseBlock && $block->name === self::JSON_TOOL_NAME) {
                return $block->input;
            }
        }

        // The model may answer in text alone.
        $object = json_decode($text ?? '', true);

        if (is_array($object) && ($object === [] || !array_is_list($object))) {
            return $object;
        }

        $this->fail(
            reason: 'response did not call the `' . self::JSON_TOOL_NAME . '` tool',
            responseExcerpt: $text,
            responseId: $message->id,
        );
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

        $this->fail(
            reason: $reason,
            responseExcerpt: $content,
            responseId: $message->id,
        );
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
        // The `baseUrl` is the versioned root the Panel calls, and the SDK
        // adds `v1/` to every path itself.
        return (string)preg_replace('#/v1/?$#', '', $this->config->baseUrl ?? self::DEFAULT_BASE_URL);
    }

    /**
     * @throws AuthException When the provider has no API key configured
     */
    private function apiKey(): string
    {
        if ($this->config->apiKey === null) {
            // TODO: Drop K4 compat in v4 – use named arg `message:` once Kirby 5 is the floor.
            throw new AuthException(
                'Missing API key in "johannschopplich.copilot.providers.' . $this->providerName()->value . '.apiKey"'
            );
        }

        return $this->config->apiKey;
    }

    private function providerName(): ProviderName
    {
        return ProviderName::Anthropic;
    }
}
