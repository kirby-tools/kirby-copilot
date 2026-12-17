<?php

declare(strict_types = 1);

use GuzzleHttp\Client as GuzzleClient;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\HandlerStack;
use GuzzleHttp\Psr7\Response;
use JohannSchopplich\Copilot\AI\Exception\ProviderException;
use JohannSchopplich\Copilot\AI\ProviderConfig;
use JohannSchopplich\Copilot\AI\ProviderName;
use JohannSchopplich\Copilot\AI\Providers\GeminiProvider;
use JohannSchopplich\Copilot\AI\Providers\MistralProvider;
use JohannSchopplich\Copilot\AI\Providers\OpenAIProvider;
use JohannSchopplich\Copilot\AI\Providers\ResponseBodyNormalizer;
use Kirby\Exception\AuthException;
use OpenAI\Client as OpenAIClient;
use OpenAI\Exceptions\ErrorException;
use OpenAI\Exceptions\TransporterException;
use OpenAI\Exceptions\UnserializableResponse;
use OpenAI\Resources\Chat;
use OpenAI\Responses\Chat\CreateResponse;
use OpenAI\Testing\ClientFake;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;
use Psr\Http\Client\ClientExceptionInterface;
use Psr\Http\Message\ResponseInterface;

final class OpenAIProviderTest extends TestCase
{
    /**
     * @param class-string<OpenAIProvider> $providerClass
     * @param list<mixed>|null $responses
     * @param array<string, mixed> $options
     * @return array{0: ClientFake, 1: OpenAIProvider}
     */
    private function fixture(
        string $content = '{}',
        string|null $model = null,
        string $providerClass = OpenAIProvider::class,
        array|null $responses = null,
        Closure|null $sleep = null,
        array $options = [],
    ): array {
        $client = new ClientFake($responses ?? [$this->successResponse($content)]);

        $provider = new $providerClass(
            config: new ProviderConfig(apiKey: 'sk-test', model: $model, options: $options),
            client: $client,
            sleep: $sleep,
        );

        return [$client, $provider];
    }

    private function successResponse(string $content = '{}', string $finishReason = 'stop'): CreateResponse
    {
        return CreateResponse::fake([
            'id' => 'chatcmpl-test',
            'choices' => [
                [
                    'index' => 0,
                    'message' => ['role' => 'assistant', 'content' => $content],
                    'finish_reason' => $finishReason,
                ],
            ],
        ]);
    }

    /**
     * @param list<int> $sleeps
     */
    private function recordingSleep(array &$sleeps): Closure
    {
        return static function (int $seconds) use (&$sleeps): void {
            $sleeps[] = $seconds;
        };
    }

    private function clientAnswering(int $statusCode, string $body): OpenAIClient
    {
        $handler = new MockHandler([
            new Response($statusCode, ['Content-Type' => 'application/json'], $body),
        ]);

        return OpenAI::factory()
            ->withApiKey('sk-test')
            ->withHttpClient(new ResponseBodyNormalizer(
                new GuzzleClient(['handler' => HandlerStack::create($handler)]),
            ))
            ->make();
    }

    private function errorException(int $statusCode, string $retryAfter = ''): ErrorException
    {
        $response = $this->createStub(ResponseInterface::class);
        $response->method('getStatusCode')->willReturn($statusCode);
        $response->method('getHeaderLine')->willReturnMap([
            ['Retry-After', $retryAfter],
        ]);

        return new ErrorException(
            contents: ['message' => 'error', 'type' => 'error'],
            response: $response,
        );
    }

    #[Test]
    public function generate_object_decodes_the_message_content_as_a_json_object(): void
    {
        [, $provider] = $this->fixture(content: '{"greeting": "hello"}');

        $result = $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );

        $this->assertSame(['greeting' => 'hello'], $result);
    }

    public static function invalidJsonObjectPayloads(): array
    {
        return [
            'malformed' => ['not valid json {{{'],
            'list' => ['[1, 2, 3]'],
        ];
    }

    #[Test]
    #[DataProvider('invalidJsonObjectPayloads')]
    public function generate_object_throws_provider_exception_when_the_content_is_not_a_json_object(string $content): void
    {
        [, $provider] = $this->fixture(content: $content);

        $this->expectException(ProviderException::class);
        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );
    }

    #[Test]
    public function generate_object_throws_provider_exception_for_null_content(): void
    {
        $response = CreateResponse::fake([
            'choices' => [
                [
                    'index' => 0,
                    'message' => ['role' => 'assistant', 'content' => null],
                    'finish_reason' => 'stop',
                ],
            ],
        ]);

        [, $provider] = $this->fixture(responses: [$response]);

        $this->expectException(ProviderException::class);
        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );
    }

    public static function openAIFamilyProviders(): array
    {
        return [
            'OpenAI' => [
                OpenAIProvider::class,
                'openai',
                ProviderName::OpenAI->defaultModel(),
                OpenAIProvider::DEFAULT_BASE_URL,
                ProviderName::OpenAI,
            ],
            'Gemini' => [
                GeminiProvider::class,
                'google',
                ProviderName::Google->defaultModel(),
                GeminiProvider::DEFAULT_BASE_URL,
                ProviderName::Google,
            ],
            'Mistral' => [
                MistralProvider::class,
                'mistral',
                ProviderName::Mistral->defaultModel(),
                MistralProvider::DEFAULT_BASE_URL,
                ProviderName::Mistral,
            ],
        ];
    }

    #[Test]
    #[DataProvider('openAIFamilyProviders')]
    public function throws_auth_exception_naming_the_provider_config_path_without_an_api_key(
        string $providerClass,
        string $expectedConfigKey,
        string $expectedModel,
        string $expectedBaseUrl,
        ProviderName $expectedProviderName,
    ): void {
        $provider = new $providerClass(
            config: new ProviderConfig(apiKey: null),
        );

        $this->expectException(AuthException::class);
        $this->expectExceptionMessage('Missing API key in "johannschopplich.copilot.providers.' . $expectedConfigKey . '.apiKey"');

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );
    }

    #[Test]
    #[DataProvider('openAIFamilyProviders')]
    public function sends_the_default_model_when_config_model_is_null(
        string $providerClass,
        string $expectedConfigKey,
        string $expectedModel,
        string $expectedBaseUrl,
        ProviderName $expectedProviderName,
    ): void {
        [$client, $provider] = $this->fixture(providerClass: $providerClass);

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );

        $client->assertSent(Chat::class, function (string $method, array $parameters) use ($expectedModel): bool {
            return $method === 'create' && $parameters['model'] === $expectedModel;
        });
    }

    #[Test]
    #[DataProvider('openAIFamilyProviders')]
    public function exposes_the_provider_default_base_url(
        string $providerClass,
        string $expectedConfigKey,
        string $expectedModel,
        string $expectedBaseUrl,
        ProviderName $expectedProviderName,
    ): void {
        $this->assertSame($expectedBaseUrl, $providerClass::DEFAULT_BASE_URL);
    }

    #[Test]
    #[DataProvider('openAIFamilyProviders')]
    public function provider_exception_includes_diagnostic_details(
        string $providerClass,
        string $expectedConfigKey,
        string $expectedModel,
        string $expectedBaseUrl,
        ProviderName $expectedProviderName,
    ): void {
        [, $provider] = $this->fixture(providerClass: $providerClass, content: 'not valid json');

        try {
            $provider->generateObject(
                messages: [['role' => 'user', 'content' => 'hi']],
                schema: ['type' => 'object'],
            );
            $this->fail('Expected ProviderException');
        } catch (ProviderException $e) {
            $details = $e->getDetails();
            $this->assertSame($expectedProviderName, $details['providerName']);
            $this->assertSame($expectedModel, $details['model']);
            $this->assertSame('not valid json', $details['responseExcerpt']);
        }
    }

    #[Test]
    public function reads_a_google_base_url_as_the_native_api_root(): void
    {
        $provider = new GeminiProvider(
            // Refuses the connection, whose error names the URL.
            config: new ProviderConfig(apiKey: 'sk-test', baseUrl: 'http://127.0.0.1:1/v1beta'),
            sleep: static fn () => null,
        );

        $this->expectException(ProviderException::class);
        $this->expectExceptionMessage('for http://127.0.0.1:1/v1beta/openai/chat/completions');

        $provider->generateText(messages: [['role' => 'user', 'content' => 'hi']]);
    }

    #[Test]
    public function uses_provider_config_model_when_set(): void
    {
        [$client, $provider] = $this->fixture(model: 'gpt-5.4');

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );

        $client->assertSent(Chat::class, function (string $method, array $parameters): bool {
            return $method === 'create' && $parameters['model'] === 'gpt-5.4';
        });
    }

    /** @return array<string, array{0: int}> */
    public static function retriableStatusCodes(): array
    {
        return [
            'rate limit (429)' => [429],
            'server error (500)' => [500],
            'server error (503)' => [503],
            'bad gateway (502)' => [502],
        ];
    }

    #[Test]
    #[DataProvider('retriableStatusCodes')]
    public function retries_on_retriable_status_code_then_succeeds(int $statusCode): void
    {
        [$client, $provider] = $this->fixture(
            responses: [
                $this->errorException($statusCode),
                $this->successResponse('{"ok": true}'),
            ],
            sleep: static fn () => null,
        );

        $result = $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );

        $this->assertSame(['ok' => true], $result);
        $client->assertSent(Chat::class, 2);
    }

    #[Test]
    public function throws_without_retrying_a_non_429_4xx(): void
    {
        [$client, $provider] = $this->fixture(
            responses: [$this->errorException(401)],
            sleep: static fn () => null,
        );

        try {
            $provider->generateObject(
                messages: [['role' => 'user', 'content' => 'hi']],
                schema: ['type' => 'object'],
            );
            $this->fail('Expected ProviderException');
        } catch (ProviderException) {
            $client->assertSent(Chat::class, 1);
        }
    }

    #[Test]
    public function throws_provider_exception_after_max_retries_exhausted(): void
    {
        [$client, $provider] = $this->fixture(
            responses: [
                $this->errorException(429),
                $this->errorException(429),
                $this->errorException(429),
                $this->errorException(429),
            ],
            sleep: static fn () => null,
        );

        try {
            $provider->generateObject(
                messages: [['role' => 'user', 'content' => 'hi']],
                schema: ['type' => 'object'],
            );
            $this->fail('Expected ProviderException');
        } catch (ProviderException) {
            $client->assertSent(Chat::class, 4);
        }
    }

    #[Test]
    public function retries_with_exponential_delay(): void
    {
        $sleeps = [];

        [, $provider] = $this->fixture(
            responses: [
                $this->errorException(429),
                $this->errorException(429),
                $this->errorException(429),
                $this->successResponse('{"ok": true}'),
            ],
            sleep: $this->recordingSleep($sleeps),
        );

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );

        $this->assertSame([1, 2, 4], $sleeps);
    }

    #[Test]
    public function sleeps_for_the_retry_after_seconds(): void
    {
        $sleeps = [];

        [, $provider] = $this->fixture(
            responses: [
                $this->errorException(429, retryAfter: '7'),
                $this->successResponse('{"ok": true}'),
            ],
            sleep: $this->recordingSleep($sleeps),
        );

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );

        $this->assertSame([7], $sleeps);
    }

    #[Test]
    public function caps_the_retry_after_delay_at_60_seconds(): void
    {
        $sleeps = [];

        [, $provider] = $this->fixture(
            responses: [
                $this->errorException(429, retryAfter: '3600'),
                $this->successResponse('{"ok": true}'),
            ],
            sleep: $this->recordingSleep($sleeps),
        );

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );

        $this->assertSame([60], $sleeps);
    }

    #[Test]
    public function sleeps_until_the_retry_after_http_date(): void
    {
        $sleeps = [];

        [, $provider] = $this->fixture(
            responses: [
                $this->errorException(429, retryAfter: gmdate('D, d M Y H:i:s', time() + 30) . ' GMT'),
                $this->successResponse('{"ok": true}'),
            ],
            sleep: $this->recordingSleep($sleeps),
        );

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );

        // A wide window on purpose: any fall-through to the exponential branch
        // would be 1 second, so this still tells the two apart.
        $this->assertCount(1, $sleeps);
        $this->assertGreaterThanOrEqual(25, $sleeps[0]);
        $this->assertLessThanOrEqual(30, $sleeps[0]);
    }

    #[Test]
    public function waits_a_second_when_the_retry_after_date_has_passed(): void
    {
        $sleeps = [];

        [, $provider] = $this->fixture(
            responses: [
                $this->errorException(429),
                $this->errorException(429, retryAfter: gmdate('D, d M Y H:i:s', time() - 30) . ' GMT'),
                $this->successResponse('{"ok": true}'),
            ],
            sleep: $this->recordingSleep($sleeps),
        );

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );

        // The expired date lands on the second attempt, where the exponential
        // branch would say 2 – so the 1 can only come from the floor.
        $this->assertSame([1, 1], $sleeps);
    }

    #[Test]
    public function falls_back_to_exponential_delay_when_retry_after_is_unparsable(): void
    {
        $sleeps = [];

        [, $provider] = $this->fixture(
            responses: [
                $this->errorException(429, retryAfter: 'soon'),
                $this->errorException(429, retryAfter: 'soon'),
                $this->successResponse('{"ok": true}'),
            ],
            sleep: $this->recordingSleep($sleeps),
        );

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );

        $this->assertSame([1, 2], $sleeps);
    }

    #[Test]
    public function generate_object_sends_the_schema_as_response_format(): void
    {
        [$client, $provider] = $this->fixture();

        $schema = [
            'type' => 'object',
            'properties' => ['greeting' => ['type' => 'string']],
            'required' => ['greeting'],
            'additionalProperties' => false,
        ];

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: $schema,
        );

        $client->assertSent(Chat::class, function (string $method, array $parameters) use ($schema): bool {
            return $method === 'create' &&
                ($parameters['response_format']['type'] ?? null) === 'json_schema' &&
                ($parameters['response_format']['json_schema']['schema'] ?? null) === $schema;
        });
    }

    #[Test]
    public function retries_on_transporter_exception_then_succeeds(): void
    {
        [$client, $provider] = $this->fixture(
            responses: [
                new TransporterException($this->createStub(ClientExceptionInterface::class)),
                $this->successResponse('{"ok": true}'),
            ],
            sleep: static fn () => null,
        );

        $result = $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );

        $this->assertSame(['ok' => true], $result);
        $client->assertSent(Chat::class, 2);
    }

    #[Test]
    public function throws_without_retrying_an_unserializable_response(): void
    {
        $response = $this->createStub(ResponseInterface::class);
        $response->method('getStatusCode')->willReturn(500);

        [$client, $provider] = $this->fixture(
            responses: [new UnserializableResponse(new \JsonException('bad json'), $response)],
            sleep: static fn () => null,
        );

        try {
            $provider->generateObject(
                messages: [['role' => 'user', 'content' => 'hi']],
                schema: ['type' => 'object'],
            );
            $this->fail('Expected ProviderException');
        } catch (ProviderException) {
            $client->assertSent(Chat::class, 1);
        }
    }

    public static function cutOffResponses(): array
    {
        return [
            'with partial content' => [
                '{"title":"The Ultimate',
                'openai provider error: response was cut off at the output token limit (model: gpt-6.2-sol, request: chatcmpl-test, response: {"title":"The Ultimate)',
            ],
            'before the first token' => [
                '',
                'openai provider error: response was cut off at the output token limit (model: gpt-6.2-sol, request: chatcmpl-test)',
            ],
        ];
    }

    #[Test]
    #[DataProvider('cutOffResponses')]
    public function names_the_output_token_limit_when_the_response_is_cut_off(string $content, string $expectedMessage): void
    {
        [, $provider] = $this->fixture(responses: [$this->successResponse($content, 'length')]);

        $this->expectException(ProviderException::class);
        $this->expectExceptionMessage($expectedMessage);

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );
    }

    #[Test]
    public function generate_text_returns_the_message_content(): void
    {
        [, $provider] = $this->fixture(content: 'hello world');

        $result = $provider->generateText(
            messages: [['role' => 'user', 'content' => 'hi']],
        );

        $this->assertSame('hello world', $result);
    }

    #[Test]
    public function generate_text_omits_response_format(): void
    {
        [$client, $provider] = $this->fixture(content: 'hi');

        $provider->generateText(
            messages: [['role' => 'user', 'content' => 'hi']],
        );

        $client->assertSent(Chat::class, function (string $method, array $parameters): bool {
            return $method === 'create' && !array_key_exists('response_format', $parameters);
        });
    }

    #[Test]
    public function generate_text_throws_provider_exception_for_null_content(): void
    {
        $response = CreateResponse::fake([
            'choices' => [
                [
                    'index' => 0,
                    'message' => ['role' => 'assistant', 'content' => null],
                    'finish_reason' => 'stop',
                ],
            ],
        ]);

        [, $provider] = $this->fixture(responses: [$response]);

        $this->expectException(ProviderException::class);
        $provider->generateText(
            messages: [['role' => 'user', 'content' => 'hi']],
        );
    }

    #[Test]
    public function passes_config_options_through_to_request(): void
    {
        [$client, $provider] = $this->fixture(
            options: ['reasoning_effort' => 'low'],
        );

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );

        $client->assertSent(Chat::class, function (string $method, array $parameters): bool {
            return $method === 'create' &&
                ($parameters['reasoning_effort'] ?? null) === 'low';
        });
    }

    #[Test]
    public function joins_the_text_chunks_of_a_mistral_reasoning_response(): void
    {
        $provider = new MistralProvider(
            config: new ProviderConfig(apiKey: 'sk-test'),
            client: $this->clientAnswering(200, json_encode([
                'id' => 'chatcmpl-test',
                'object' => 'chat.completion',
                'created' => 0,
                'model' => 'mistral-large-4-0',
                'choices' => [[
                    'index' => 0,
                    'message' => [
                        'role' => 'assistant',
                        'content' => [
                            ['type' => 'thinking', 'thinking' => [['type' => 'text', 'text' => 'The user wants a greeting.']]],
                            ['type' => 'text', 'text' => '{"greeting":'],
                            ['type' => 'text', 'text' => '"hello"}'],
                        ],
                    ],
                    'finish_reason' => 'stop',
                ]],
                'usage' => ['prompt_tokens' => 1, 'completion_tokens' => 1, 'total_tokens' => 2],
            ])),
        );

        $result = $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: ['type' => 'object'],
        );

        $this->assertSame(['greeting' => 'hello'], $result);
    }

    #[Test]
    public function fails_a_mistral_reasoning_response_without_a_text_chunk(): void
    {
        $provider = new MistralProvider(
            config: new ProviderConfig(apiKey: 'sk-test'),
            client: $this->clientAnswering(200, json_encode([
                'id' => 'chatcmpl-test',
                'object' => 'chat.completion',
                'created' => 0,
                'model' => 'mistral-large-4-0',
                'choices' => [[
                    'index' => 0,
                    'message' => [
                        'role' => 'assistant',
                        'content' => [
                            ['type' => 'thinking', 'thinking' => [['type' => 'text', 'text' => 'The user wants a greeting.']]],
                        ],
                    ],
                    'finish_reason' => 'stop',
                ]],
                'usage' => ['prompt_tokens' => 1, 'completion_tokens' => 1, 'total_tokens' => 2],
            ])),
        );

        $this->expectException(ProviderException::class);
        $this->expectExceptionMessage('response did not contain text content');

        $provider->generateText(messages: [['role' => 'user', 'content' => 'hi']]);
    }

    /**
     * @return array<string, array{0: int, 1: string, 2: string}>
     */
    public static function mistralErrorBodies(): array
    {
        return [
            'an error object' => [
                400,
                '{"object":"error","message":"Invalid model: no-such-model","type":"invalid_model","param":null,"code":"1500","raw_status_code":400}',
                'request failed: Invalid model: no-such-model',
            ],
            'a detail string' => [
                401,
                '{"detail":"Invalid API Key"}',
                'request failed: Invalid API Key',
            ],
            'a detail list' => [
                422,
                '{"detail":[{"type":"list_type","msg":"Input should be a valid list"}]}',
                'request failed: [{"type":"list_type","msg":"Input should be a valid list"}]',
            ],
        ];
    }

    #[Test]
    #[DataProvider('mistralErrorBodies')]
    public function throws_provider_exception_for_a_failed_response_without_an_error_key(
        int $statusCode,
        string $body,
        string $expectedReason,
    ): void {
        $provider = new MistralProvider(
            config: new ProviderConfig(apiKey: 'sk-test'),
            client: $this->clientAnswering($statusCode, $body),
        );

        try {
            $provider->generateText(messages: [['role' => 'user', 'content' => 'hi']]);
            $this->fail('Expected ProviderException');
        } catch (ProviderException $e) {
            $this->assertStringStartsWith('mistral provider error: ' . $expectedReason, $e->getMessage());
            $this->assertSame($statusCode, $e->getHttpCode());
        }
    }

    /**
     * @return array<string, array{0: string}>
     */
    public static function errorBodiesTheSdkReads(): array
    {
        return [
            'an error object' => ['{"error":{"message":"Invalid model","type":"invalid_request_error","code":null}}'],
            'a list of error objects' => ['[{"error":{"code":400,"message":"Invalid model","status":"INVALID_ARGUMENT"}}]'],
        ];
    }

    #[Test]
    #[DataProvider('errorBodiesTheSdkReads')]
    public function keeps_the_message_of_a_failed_response_that_has_an_error_key(string $body): void
    {
        $provider = new OpenAIProvider(
            config: new ProviderConfig(apiKey: 'sk-test'),
            client: $this->clientAnswering(400, $body),
        );

        try {
            $provider->generateText(messages: [['role' => 'user', 'content' => 'hi']]);
            $this->fail('Expected ProviderException');
        } catch (ProviderException $e) {
            $this->assertStringStartsWith('openai provider error: request failed: Invalid model', $e->getMessage());
        }
    }
}
