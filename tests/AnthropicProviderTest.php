<?php

declare(strict_types = 1);

use Anthropic\Client as AnthropicClient;
use Anthropic\RequestOptions as AnthropicRequestOptions;
use GuzzleHttp\Client as GuzzleClient;
use GuzzleHttp\Exception\ConnectException;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\HandlerStack;
use GuzzleHttp\Middleware;
use GuzzleHttp\Psr7\Request;
use GuzzleHttp\Psr7\Response;
use JohannSchopplich\Copilot\AI\Exception\ProviderException;
use JohannSchopplich\Copilot\AI\ProviderConfig;
use JohannSchopplich\Copilot\AI\ProviderName;
use JohannSchopplich\Copilot\AI\Providers\AnthropicProvider;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

final class AnthropicProviderTest extends TestCase
{
    private const SCHEMA = ['type' => 'object', 'properties' => ['ok' => ['type' => 'boolean']]];

    /** @var list<array{request: \Psr\Http\Message\RequestInterface, response: mixed, error: mixed, options: array<string, mixed>}> */
    private array $sentRequests = [];

    /**
     * @param list<Response> $responses
     * @param array<string, mixed> $options
     * @return array{0: MockHandler, 1: AnthropicProvider}
     */
    private function fixture(
        array $responses,
        array $options = [],
        string|null $model = null,
        string|null $reasoningEffort = null,
    ): array {
        $mockHandler = new MockHandler($responses);
        $stack = HandlerStack::create($mockHandler);
        $stack->push(Middleware::history($this->sentRequests));

        $guzzle = new GuzzleClient(['handler' => $stack]);

        $client = new AnthropicClient(
            apiKey: 'sk-ant-test',
            requestOptions: AnthropicRequestOptions::with(transporter: $guzzle, maxRetries: 0),
        );

        $provider = new AnthropicProvider(
            config: new ProviderConfig(apiKey: 'sk-ant-test', model: $model, options: $options, reasoningEffort: $reasoningEffort),
            client: $client,
        );

        return [$mockHandler, $provider];
    }

    /** @return array<string, mixed> */
    private function lastRequestBody(): array
    {
        $request = $this->sentRequests[array_key_last($this->sentRequests)]['request'];

        return json_decode((string)$request->getBody(), associative: true);
    }

    private function toolUseResponse(array $input, string $name = 'structured_response'): Response
    {
        return new Response(
            status: 200,
            headers: ['Content-Type' => 'application/json'],
            body: json_encode([
                'id' => 'msg_test',
                'type' => 'message',
                'role' => 'assistant',
                'content' => [
                    [
                        'type' => 'tool_use',
                        'id' => 'tool_test',
                        'name' => $name,
                        'input' => $input,
                    ],
                ],
                'model' => ProviderName::Anthropic->defaultModel(),
                'stop_reason' => 'tool_use',
                'usage' => ['input_tokens' => 0, 'output_tokens' => 0],
            ]),
        );
    }

    private function textOnlyResponse(string $text): Response
    {
        return new Response(
            status: 200,
            headers: ['Content-Type' => 'application/json'],
            body: json_encode([
                'id' => 'msg_test',
                'type' => 'message',
                'role' => 'assistant',
                'content' => [['type' => 'text', 'text' => $text]],
                'model' => ProviderName::Anthropic->defaultModel(),
                'stop_reason' => 'end_turn',
                'usage' => ['input_tokens' => 0, 'output_tokens' => 0],
            ]),
        );
    }

    /**
     * @param list<string> $texts
     */
    private function textBlocksResponse(array $texts): Response
    {
        $blocks = [];

        foreach ($texts as $text) {
            $blocks[] = ['type' => 'text', 'text' => $text];
        }

        return new Response(
            status: 200,
            headers: ['Content-Type' => 'application/json'],
            body: json_encode([
                'id' => 'msg_test',
                'type' => 'message',
                'role' => 'assistant',
                'content' => $blocks,
                'model' => ProviderName::Anthropic->defaultModel(),
                'stop_reason' => 'end_turn',
                'usage' => ['input_tokens' => 0, 'output_tokens' => 0],
            ]),
        );
    }

    private function stoppedResponse(string $stopReason, string|null $text = null, array|null $stopDetails = null): Response
    {
        return new Response(
            status: 200,
            headers: ['Content-Type' => 'application/json'],
            body: json_encode([
                'id' => 'msg_test',
                'type' => 'message',
                'role' => 'assistant',
                'content' => $text !== null ? [['type' => 'text', 'text' => $text]] : [],
                'model' => ProviderName::Anthropic->defaultModel(),
                'stop_reason' => $stopReason,
                'stop_details' => $stopDetails,
                'usage' => ['input_tokens' => 0, 'output_tokens' => 0],
            ]),
        );
    }

    #[Test]
    public function generateObject_returns_the_decoded_json_text(): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->textOnlyResponse('{"ok":true}')],
        );

        $result = $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: self::SCHEMA,
        );

        $this->assertSame(['ok' => true], $result);
    }

    #[Test]
    public function extracts_system_message_to_top_level_system_field(): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->textOnlyResponse('{"ok":true}')],
        );

        $provider->generateObject(
            messages: [
                ['role' => 'system', 'content' => 'You are a helpful assistant.'],
                ['role' => 'user', 'content' => 'hi'],
            ],
            schema: self::SCHEMA,
        );

        $body = $this->lastRequestBody();
        $this->assertSame('You are a helpful assistant.', $body['system'] ?? null);
        $this->assertCount(1, $body['messages']);
        $this->assertSame('user', $body['messages'][0]['role'] ?? null);
    }

    #[Test]
    public function generateObject_moves_constraints_anthropic_rejects_into_the_description(): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->textOnlyResponse('{"translations":["a","b"]}')],
        );

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: [
                'type' => 'object',
                'properties' => [
                    'translations' => ['type' => 'array', 'minItems' => 2, 'maxItems' => 2, 'items' => ['type' => 'string']],
                    'date' => ['type' => 'string', 'format' => 'date'],
                    'pattern' => ['type' => 'string', 'format' => 'regex'],
                    'value' => ['oneOf' => [['type' => 'string'], ['type' => 'number']]],
                ],
                'required' => ['translations'],
            ],
        );

        $this->assertSame([
            'type' => 'object',
            'properties' => [
                'translations' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'min items: 2; max items: 2.'],
                'date' => ['type' => 'string', 'format' => 'date'],
                'pattern' => ['type' => 'string', 'description' => 'format: regex.'],
                'value' => ['anyOf' => [['type' => 'string'], ['type' => 'number']]],
            ],
            'required' => ['translations'],
            'additionalProperties' => false,
        ], $this->lastRequestBody()['output_config']['format']['schema'] ?? null);
    }

    #[Test]
    public function generateObject_rejects_an_additionalProperties_schema_without_sending_a_request(): void
    {
        [$mockHandler, $provider] = $this->fixture(
            responses: [$this->textOnlyResponse('{"labels":{}}')],
        );

        try {
            $provider->generateObject(
                messages: [['role' => 'user', 'content' => 'hi']],
                schema: [
                    'type' => 'object',
                    'properties' => [
                        'labels' => ['type' => 'object', 'additionalProperties' => ['type' => 'string']],
                    ],
                ],
            );
            $this->fail('Expected ProviderException');
        } catch (ProviderException $e) {
            $this->assertStringStartsWith('anthropic provider error: schema not supported: "#/properties/labels" is a map', $e->getMessage());
            $this->assertCount(1, $mockHandler);
        }
    }

    public static function objectsWithoutProperties(): array
    {
        return [
            'additionalProperties true' => [['additionalProperties' => true]],
            'no additionalProperties'   => [['type' => 'object']],
        ];
    }

    #[Test]
    #[DataProvider('objectsWithoutProperties')]
    public function generateObject_rejects_an_object_without_properties(array $schema): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->textOnlyResponse('{}')],
        );

        $this->expectException(ProviderException::class);
        $this->expectExceptionMessage('schema not supported: "#" is a map');

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: $schema,
        );
    }

    public static function openAdditionalProperties(): array
    {
        return [
            'true'            => [true],
            'an empty schema' => [[]],
        ];
    }

    #[Test]
    #[DataProvider('openAdditionalProperties')]
    public function generateObject_closes_open_additionalProperties_next_to_properties(bool|array $additionalProperties): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->textOnlyResponse('{"title":"Hello"}')],
        );

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: [
                'type' => 'object',
                'properties' => ['title' => ['type' => 'string']],
                'additionalProperties' => $additionalProperties,
            ],
        );

        $this->assertFalse($this->lastRequestBody()['output_config']['format']['schema']['additionalProperties'] ?? null);
    }

    #[Test]
    public function generateObject_sends_the_reasoning_effort(): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->textOnlyResponse('{"ok":true}')],
            reasoningEffort: 'medium',
        );

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: self::SCHEMA,
        );

        $this->assertSame('medium', $this->lastRequestBody()['output_config']['effort'] ?? null);
    }

    #[Test]
    public function generateText_sends_no_output_config_without_a_reasoning_effort(): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->textOnlyResponse('hello')],
        );

        $provider->generateText(messages: [['role' => 'user', 'content' => 'hi']]);

        $this->assertArrayNotHasKey('output_config', $this->lastRequestBody());
    }

    #[Test]
    public function generateText_sends_the_reasoning_effort(): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->textOnlyResponse('hello')],
            reasoningEffort: 'high',
        );

        $provider->generateText(messages: [['role' => 'user', 'content' => 'hi']]);

        $this->assertSame(['effort' => 'high'], $this->lastRequestBody()['output_config'] ?? null);
    }

    #[Test]
    public function generateObject_lets_an_outputConfig_effort_override_the_reasoning_effort_and_keeps_the_output_format(): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->textOnlyResponse('{"ok":true}')],
            options: ['outputConfig' => ['effort' => 'low']],
            reasoningEffort: 'high',
        );

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: self::SCHEMA,
        );

        $body = $this->lastRequestBody();
        $this->assertSame('low', $body['output_config']['effort'] ?? null);
        $this->assertSame('json_schema', $body['output_config']['format']['type'] ?? null);
    }

    #[Test]
    public function names_the_cause_of_a_connection_failure(): void
    {
        [, $provider] = $this->fixture(
            responses: [new ConnectException(
                'cURL error 28: Operation timed out after 120000 milliseconds',
                new Request('POST', 'https://api.anthropic.com/v1/messages'),
            )],
        );

        try {
            $provider->generateObject(
                messages: [['role' => 'user', 'content' => 'hi']],
                schema: self::SCHEMA,
            );
            $this->fail('Expected ProviderException');
        } catch (ProviderException $e) {
            $this->assertStringContainsString('cURL error 28: Operation timed out', $e->getMessage());
            $this->assertStringNotContainsString("\n", $e->getMessage());
        }
    }

    #[Test]
    public function sends_the_configured_model(): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->textOnlyResponse('{"ok":true}')],
            model: 'claude-opus-5',
        );

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: self::SCHEMA,
        );

        $this->assertSame('claude-opus-5', $this->lastRequestBody()['model'] ?? null);
    }

    #[Test]
    public function passes_config_options_through_to_request(): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->textOnlyResponse('{"ok":true}')],
            options: ['maxTokens' => 8000],
        );

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: self::SCHEMA,
        );

        $body = $this->lastRequestBody();
        $this->assertSame(8000, $body['max_tokens'] ?? null);
    }

    #[Test]
    public function generateText_concatenates_the_text_blocks(): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->textBlocksResponse(['hello', ' ', 'world'])],
        );

        $result = $provider->generateText(
            messages: [['role' => 'user', 'content' => 'hi']],
        );

        $this->assertSame('hello world', $result);
    }

    #[Test]
    public function generateObject_names_the_output_token_limit_when_the_response_is_cut_off(): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->stoppedResponse('max_tokens', '{"title":"The Ultimate Guide to')],
        );

        $this->expectException(ProviderException::class);
        $this->expectExceptionMessage('anthropic provider error: response was cut off at the output token limit: stop reason max_tokens (model: claude-sonnet-5-5, request: msg_test, response: {"title":"The Ultimate Guide to)');

        $provider->generateObject(
            messages: [['role' => 'user', 'content' => 'hi']],
            schema: self::SCHEMA,
        );
    }

    #[Test]
    public function generateText_names_the_refusal_and_its_category(): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->stoppedResponse('refusal', stopDetails: ['type' => 'refusal', 'category' => 'cyber', 'explanation' => null])],
        );

        $this->expectException(ProviderException::class);
        $this->expectExceptionMessage('anthropic provider error: model refused the request: stop reason refusal, category cyber (model: claude-sonnet-5-5, request: msg_test)');

        $provider->generateText(messages: [['role' => 'user', 'content' => 'hi']]);
    }

    #[Test]
    public function generateText_throws_ProviderException_without_a_text_block(): void
    {
        [, $provider] = $this->fixture(
            responses: [$this->toolUseResponse(input: ['ok' => true])],
        );

        $this->expectException(ProviderException::class);
        $provider->generateText(
            messages: [['role' => 'user', 'content' => 'hi']],
        );
    }
}
