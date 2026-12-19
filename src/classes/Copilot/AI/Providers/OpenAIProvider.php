<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI\Providers;

use Closure;
use JohannSchopplich\Copilot\AI\Exception\ProviderException;
use JohannSchopplich\Copilot\AI\ProviderConfig;
use JohannSchopplich\Copilot\AI\ProviderName;
use OpenAI;
use OpenAI\Contracts\ClientContract;
use OpenAI\Exceptions\ErrorException;
use OpenAI\Exceptions\RateLimitException;
use OpenAI\Exceptions\ServerException;
use OpenAI\Exceptions\TransporterException;
use OpenAI\Exceptions\UnserializableResponse;
use OpenAI\Responses\Chat\CreateResponse;
use Psr\Http\Message\ResponseInterface;
use Throwable;

/**
 * Provider for OpenAI, Gemini, and Mistral through `openai-php/client`, as
 * all three serve OpenAI's Chat Completions API. A custom `baseUrl` for
 * `openai` or `mistral` points it at any other compatible endpoint
 * (OpenRouter, Azure, Ollama, …).
 *
 * @internal
 */
final class OpenAIProvider implements Provider
{
    private const MAX_RETRIES = 3;
    private const MAX_RETRY_DELAY = 60;

    public function __construct(
        private readonly ProviderConfig $config,
        private readonly ClientContract|null $client = null,
        private readonly Closure|null $sleep = null,
    ) {
    }

    public function generateObject(array $messages, array $schema): array
    {
        $request = [
            'model' => $this->config->model,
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
        $decodedContent = json_decode($content, associative: true);

        if (!is_array($decodedContent) || ($decodedContent !== [] && array_is_list($decodedContent))) {
            $this->fail(
                reason: 'response was not a JSON object',
                responseExcerpt: $content,
                responseId: $response->id,
            );
        }

        return $decodedContent;
    }

    public function generateText(array $messages): string
    {
        $request = [
            'model' => $this->config->model,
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
                reason: $reason,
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
    private function withRetry(Closure $operation): mixed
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
                | UnserializableResponse $exception
            ) {
                if (!$this->isRetriable($exception) || $attempt >= self::MAX_RETRIES) {
                    $response = $this->responseOf($exception);
                    $this->fail(
                        reason: 'request failed: ' . $exception->getMessage(),
                        responseExcerpt: $response !== null ? (string)$response->getBody() : null,
                        httpCode: $response?->getStatusCode(),
                        previous: $exception,
                    );
                }

                $sleep($this->retryDelay($exception, $attempt));
            }
        }
    }

    private function client(): ClientContract
    {
        // Gemini's `baseUrl` is the root of its native API, which the Panel calls.
        $baseUrl = $this->config->name === ProviderName::Google
            ? rtrim($this->config->baseUrl, '/') . '/openai'
            : $this->config->baseUrl;

        return $this->client ?? OpenAI::factory()
            ->withApiKey($this->config->requireApiKey())
            ->withBaseUri($baseUrl)
            ->withHttpClient(new ResponseBodyNormalizer($this->config->httpClient()))
            ->make();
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

    private function isRetriable(Throwable $exception): bool
    {
        return $exception instanceof RateLimitException ||
            $exception instanceof ServerException ||
            $exception instanceof TransporterException;
    }

    private function responseOf(Throwable $exception): ResponseInterface|null
    {
        return match (true) {
            $exception instanceof ErrorException,
            $exception instanceof RateLimitException,
            $exception instanceof ServerException,
            $exception instanceof UnserializableResponse => $exception->response,
            default => null,
        };
    }

    private function retryDelay(Throwable $exception, int $attempt): int
    {
        $header = $this->responseOf($exception)?->getHeaderLine('Retry-After') ?? '';

        // None of the built-in providers sends the HTTP-date form.
        if (is_numeric($header)) {
            // Capped because `sleep()` does not count against
            // `max_execution_time`, floored because a `0` would otherwise
            // retry straight back into the limit.
            return max(1, min(self::MAX_RETRY_DELAY, (int)$header));
        }

        return 2 ** $attempt;
    }
}
