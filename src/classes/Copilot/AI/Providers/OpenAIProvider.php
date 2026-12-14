<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI\Providers;

use Closure;
use JohannSchopplich\Copilot\AI\Exception\ProviderException;
use JohannSchopplich\Copilot\AI\ProviderConfig;
use JohannSchopplich\Copilot\AI\ProviderName;
use Kirby\Exception\AuthException;
use OpenAI;
use OpenAI\Contracts\ClientContract;
use OpenAI\Exceptions\ErrorException;
use OpenAI\Exceptions\RateLimitException;
use OpenAI\Exceptions\ServerException;
use OpenAI\Exceptions\TransporterException;
use OpenAI\Exceptions\UnserializableResponse;
use OpenAI\Responses\Chat\CreateResponse;
use Throwable;

/**
 * OpenAI provider backed by `openai-php/client`.
 *
 * Doubles as the transport for any OpenAI-compatible endpoint
 * (Mistral, Gemini's `/v1beta/openai/`, OpenRouter, Azure, Ollama, …).
 *
 * @internal
 */
class OpenAIProvider implements Provider
{
    public const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
    private const MAX_RETRIES = 3;
    private const MAX_RETRY_DELAY = 60;

    public function __construct(
        protected readonly ProviderConfig $config,
        protected readonly ClientContract|null $client = null,
        protected readonly Closure|null $sleep = null,
    ) {
    }

    public function generateObject(array $messages, array $schema): array
    {
        $request = [
            'model' => $this->model(),
            'messages' => $messages,
            'response_format' => [
                'type' => 'json_schema',
                'json_schema' => [
                    'name' => 'structured_response',
                    'strict' => true,
                    'schema' => $schema,
                ],
            ],
            ...$this->reasoningEffortParameter(),
            ...$this->config->options,
        ];

        $response = $this->withRetry(fn () => $this->client()->chat()->create($request));

        $content = $this->textContent($response);
        $decoded = json_decode($content, associative: true);

        if (!is_array($decoded) || ($decoded !== [] && array_is_list($decoded))) {
            $this->fail(
                reason: 'response was not a JSON object',
                responseExcerpt: $content,
                responseId: $response->id,
            );
        }

        return $decoded;
    }

    public function generateText(array $messages): string
    {
        $request = [
            'model' => $this->model(),
            'messages' => $messages,
            ...$this->reasoningEffortParameter(),
            ...$this->config->options,
        ];

        $response = $this->withRetry(fn () => $this->client()->chat()->create($request));

        return $this->textContent($response);
    }

    private function reasoningEffortParameter(): array
    {
        return $this->config->reasoningEffort !== null
            ? ['reasoning_effort' => $this->config->reasoningEffort]
            : [];
    }

    private function textContent(CreateResponse $response): string
    {
        $choice = $response->choices[0];
        $content = $choice->message->content;

        $reason = match ($choice->finishReason) {
            'length' => 'response was cut off at the output token limit',
            'model_length' => 'response was cut off at the context window',
            'content_filter' => 'response was withheld by the content filter',
            'refusal' => 'model refused the request',
            'error' => 'response stopped on a provider error',
            default => null,
        };

        if ($reason !== null) {
            $this->fail(
                reason: $reason . ': finish reason ' . $choice->finishReason,
                responseExcerpt: $content,
                responseId: $response->id,
            );
        }

        if (!is_string($content)) {
            $this->fail(
                reason: 'response did not contain text content',
                responseId: $response->id,
            );
        }

        return $content;
    }

    /**
     * @template T
     * @param Closure(): T $operation
     * @return T
     */
    protected function withRetry(Closure $operation): mixed
    {
        $sleep = $this->sleep ?? \sleep(...);

        for ($attempt = 0; ; $attempt++) {
            try {
                return $operation();
            } catch (
                ErrorException
                | RateLimitException
                | ServerException
                | TransporterException
                | UnserializableResponse $e
            ) {
                if (!$this->isRetriable($e) || $attempt >= self::MAX_RETRIES) {
                    $this->fail(
                        reason: 'request failed: ' . $e->getMessage(),
                        responseExcerpt: $this->responseBodyOf($e),
                        httpCode: $this->statusOf($e),
                        previous: $e,
                    );
                }

                $sleep($this->retryDelay($e, $attempt));
            }
        }
    }

    protected function client(): ClientContract
    {
        return $this->client ?? OpenAI::factory()
            ->withApiKey($this->apiKey())
            ->withBaseUri($this->baseUrl())
            ->withHttpClient(new ResponseBodyNormalizer($this->config->httpClient()))
            ->make();
    }

    protected function model(): string
    {
        return $this->config->model ?? $this->providerName()->defaultModel();
    }

    /**
     * @throws ProviderException Always; this is the single exit for provider failures.
     */
    protected function fail(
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

    protected function isRetriable(Throwable $e): bool
    {
        return match (true) {
            $e instanceof RateLimitException,
            $e instanceof ServerException,
            $e instanceof TransporterException => true,
            $e instanceof ErrorException => $e->getStatusCode() === 429 || $e->getStatusCode() >= 500,
            default => false,
        };
    }

    protected function statusOf(Throwable $e): int|null
    {
        return match (true) {
            $e instanceof ErrorException => $e->getStatusCode(),
            $e instanceof RateLimitException => 429,
            $e instanceof ServerException,
            $e instanceof UnserializableResponse => $e->response->getStatusCode(),
            default => null,
        };
    }

    protected function responseBodyOf(Throwable $e): string|null
    {
        $response = match (true) {
            $e instanceof ErrorException,
            $e instanceof RateLimitException,
            $e instanceof ServerException,
            $e instanceof UnserializableResponse => $e->response,
            default => null,
        };

        return $response !== null ? (string)$response->getBody() : null;
    }

    protected function retryDelay(Throwable $e, int $attempt): int
    {
        $response = match (true) {
            $e instanceof ErrorException,
            $e instanceof RateLimitException,
            $e instanceof ServerException,
            $e instanceof UnserializableResponse => $e->response,
            default => null,
        };

        $header = $response?->getHeaderLine('Retry-After') ?? '';

        if ($header !== '') {
            // RFC 9110 allows both a delay in seconds and an HTTP date.
            $seconds = is_numeric($header)
                ? (int)$header
                : $this->secondsUntilHttpDate($header);

            if ($seconds !== null) {
                // Capped because `sleep()` does not count against
                // `max_execution_time`, floored because a `0` or an expired
                // date would otherwise retry straight back into the limit.
                return max(1, min(self::MAX_RETRY_DELAY, $seconds));
            }
        }

        return 2 ** $attempt;
    }

    private function secondsUntilHttpDate(string $httpDate): int|null
    {
        $timestamp = strtotime($httpDate);

        return $timestamp === false ? null : $timestamp - time();
    }

    protected function baseUrl(): string
    {
        return $this->config->baseUrl ?? static::DEFAULT_BASE_URL;
    }

    /**
     * @throws AuthException When the provider has no API key configured
     */
    protected function apiKey(): string
    {
        if ($this->config->apiKey === null) {
            throw new AuthException(
                message: 'Missing API key in "johannschopplich.copilot.providers.' . $this->providerName()->value . '.apiKey"'
            );
        }

        return $this->config->apiKey;
    }

    protected function providerName(): ProviderName
    {
        return ProviderName::OpenAI;
    }
}
