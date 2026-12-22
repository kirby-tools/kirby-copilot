<?php

declare(strict_types = 1);

use JohannSchopplich\Copilot\AI\Proxy;
use JohannSchopplich\Copilot\AI\ProxyTransport;
use JohannSchopplich\Copilot\AI\ProxyTransportResult;
use Kirby\Cms\Response;
use Kirby\Exception\InvalidArgumentException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

require_once __DIR__ . '/ProxyFunctionSpies.php';

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class ProxyTest extends ApiRouteTestCase
{
    private function createProxy(
        FakeProxyTransport $transport,
        array $server = [],
        array $providerConfig = ['apiKey' => 'test-key'],
        string $providerConfigKey = 'openai',
    ): Proxy {
        $kirby = self::bootApp([
            'options' => [
                'johannschopplich.copilot' => [
                    'providers' => [$providerConfigKey => $providerConfig],
                ],
            ],
            'request' => ['query' => ['provider' => 'openai']],
            'server' => [
                'HTTP_X_PROXY_TARGET' => 'https://api.openai.com/v1/responses',
                ...$server,
            ],
        ]);

        return new Proxy($kirby, $transport);
    }

    #[Test]
    public function allows_the_host_of_a_configured_baseUrl(): void
    {
        $transport = new FakeProxyTransport();

        $response = $this->createProxy(
            $transport,
            ['HTTP_X_PROXY_TARGET' => 'https://gateway.example.com/v1/responses'],
            ['apiKey' => 'test-key', 'baseUrl' => 'https://gateway.example.com/v1'],
        )->handle();

        $this->assertNull($response);
        $this->assertSame('https://gateway.example.com/v1/responses', $transport->targetUrl);
    }

    #[Test]
    public function refuses_the_baseUrl_host_of_another_provider(): void
    {
        $transport = new FakeProxyTransport();
        $proxy = new Proxy(self::bootApp([
            'options' => ['johannschopplich.copilot' => ['providers' => [
                'openai' => ['apiKey' => 'openai-key', 'baseUrl' => 'https://gateway.example.com/v1'],
                'anthropic' => ['apiKey' => 'anthropic-key']
            ]]],
            'request' => ['query' => ['provider' => 'anthropic']],
            'server' => ['HTTP_X_PROXY_TARGET' => 'https://gateway.example.com/v1/messages']
        ]), $transport);

        try {
            $proxy->handle();
            $this->fail('The Anthropic key went to the OpenAI gateway.');
        } catch (InvalidArgumentException $exception) {
            $this->assertSame('Proxy target host not allowed: gateway.example.com', $exception->getMessage());
        }

        $this->assertNull($transport->targetUrl);
    }

    /** @return array<string, array{0: string, 1: string, 2: string}> */
    public static function authHeaders(): array
    {
        return [
            'openai'    => ['openai', 'https://api.openai.com/v1/responses', 'Authorization: Bearer test-key'],
            'mistral'   => ['mistral', 'https://api.mistral.ai/v1/chat/completions', 'Authorization: Bearer test-key'],
            'anthropic' => ['anthropic', 'https://api.anthropic.com/v1/messages', 'X-Api-Key: test-key'],
            'google'    => ['google', 'https://generativelanguage.googleapis.com/v1beta/models/m:streamGenerateContent', 'X-Goog-Api-Key: test-key'],
        ];
    }

    #[Test]
    #[DataProvider('authHeaders')]
    public function sends_the_api_key_in_the_auth_header_of_the_provider(string $provider, string $targetUrl, string $authHeader): void
    {
        $transport = new FakeProxyTransport();
        $proxy = new Proxy(self::bootApp([
            'options' => ['johannschopplich.copilot' => ['providers' => [$provider => ['apiKey' => 'test-key']]]],
            'request' => ['query' => ['provider' => $provider]],
            'server' => ['HTTP_X_PROXY_TARGET' => $targetUrl]
        ]), $transport);

        $proxy->handle();

        $this->assertContains($authHeader, $transport->curlOptions[CURLOPT_HTTPHEADER]);
    }

    #[Test]
    public function forwards_no_auth_header_of_the_request(): void
    {
        $transport = new FakeProxyTransport();

        // With HTTP auth in front of the site, the browser attaches its own
        // credentials to the same-origin proxy request.
        $this->createProxy($transport, [
            'HTTP_AUTHORIZATION' => 'Basic ' . base64_encode('site:secret'),
            'HTTP_X_API_KEY' => 'key-from-the-browser',
            'HTTP_X_GOOG_API_KEY' => 'key-from-the-browser',
            'HTTP_USER_AGENT' => 'ai-sdk/6.0',
            'HTTP_COOKIE' => 'kirby_session=secret',
        ])->handle();

        $this->assertSame(
            ['Authorization: Bearer test-key', 'User-Agent: ai-sdk/6.0'],
            $transport->curlOptions[CURLOPT_HTTPHEADER],
        );
    }

    #[Test]
    public function builds_the_streaming_curl_options(): void
    {
        $transport = new FakeProxyTransport();
        $this->createProxy($transport)->handle();

        $curlOptions = $transport->curlOptions;

        $this->assertTrue($curlOptions[CURLOPT_POST]);
        $this->assertIsCallable($curlOptions[CURLOPT_HEADERFUNCTION]);
        $this->assertIsCallable($curlOptions[CURLOPT_WRITEFUNCTION]);
        $this->assertSame(10, $curlOptions[CURLOPT_CONNECTTIMEOUT]);
        $this->assertSame(0, $curlOptions[CURLOPT_TIMEOUT]);
        $this->assertSame(1, $curlOptions[CURLOPT_LOW_SPEED_LIMIT]);
        $this->assertSame(240, $curlOptions[CURLOPT_LOW_SPEED_TIME]);
        $this->assertTrue($curlOptions[CURLOPT_SSL_VERIFYPEER]);
        $this->assertSame('', $curlOptions[CURLOPT_ENCODING]);

        // Mirrors the fallback condition in `Proxy::handle()`: the bundled CA
        // certificate kicks in when the system has no usable `curl.cainfo`.
        $systemCaInfo = ini_get('curl.cainfo');
        if ($systemCaInfo === false || $systemCaInfo === '' || !@is_file($systemCaInfo)) {
            $this->assertStringEndsWith('/cacert.pem', $curlOptions[CURLOPT_CAINFO]);
        }
    }

    #[Test]
    public function returns_502_json_when_the_transport_fails_before_output(): void
    {
        $this->expectErrorLog();

        $transport = new FakeProxyTransport(
            new ProxyTransportResult(7, 'Failed to connect'),
        );

        $response = $this->createProxy($transport)->handle();

        $this->assertInstanceOf(Response::class, $response);
        $this->assertSame(502, $response->code());

        $body = json_decode($response->body(), true);
        $this->assertSame(7, $body['error']['code']);
        $this->assertStringContainsString('Failed to connect', $body['error']['message']);
    }

    #[Test]
    public function appends_the_error_marker_when_the_transport_fails_mid_stream(): void
    {
        $this->expectErrorLog();

        $chunk = "data: {\"delta\":\"Hi\"}\n\n";
        $transport = new FakeProxyTransport(
            new ProxyTransportResult(28, 'Operation timed out'),
            streamedChunk: $chunk,
        );

        ob_start();
        $response = $this->createProxy($transport)->handle();
        $output = ob_get_clean();

        $this->assertNull($response);
        $this->assertStringStartsWith($chunk, $output);
        $this->assertStringContainsString(
            ': ' . Proxy::ERROR_MARKER . ' Upstream request failed: Operation timed out' . "\n\n",
            $output,
        );
    }

    #[Test]
    public function streams_on_a_host_that_disables_set_time_limit(): void
    {
        $transport = new FakeProxyTransport();
        $GLOBALS['proxyDisabledFunctions'] = ['set_time_limit'];

        $this->createProxy($transport)->handle();

        $this->assertSame('https://api.openai.com/v1/responses', $transport->targetUrl);
    }

    #[Test]
    public function ends_the_upstream_request_without_a_report_once_the_client_is_gone(): void
    {
        $chunk = "data: {\"delta\":\"Hi\"}\n\n";
        $transport = new FakeProxyTransport(
            new ProxyTransportResult(23, 'Failure writing output to destination'),
            streamedChunk: $chunk,
        );
        $GLOBALS['proxyConnectionAborted'] = 1;

        ob_start();
        $response = $this->createProxy($transport)->handle();
        $writtenLength = $transport->curlOptions[CURLOPT_WRITEFUNCTION](null, $chunk);
        $output = ob_get_clean();

        $this->assertNull($response);
        $this->assertSame(0, $writtenLength);
        $this->assertSame($chunk . $chunk, $output);
    }

    #[Test]
    public function header_callback_skips_1xx_and_forwards_the_final_status(): void
    {
        $transport = new FakeProxyTransport();
        $this->createProxy($transport)->handle();

        $headerCallback = $transport->curlOptions[CURLOPT_HEADERFUNCTION];
        $statusCodeBefore = http_response_code();

        $earlyHints = "HTTP/1.1 103 Early Hints\r\n";
        $this->assertSame(strlen($earlyHints), $headerCallback(null, $earlyHints));
        $this->assertSame($statusCodeBefore, http_response_code());

        $rateLimitedStatusLine = "HTTP/1.1 429 Too Many Requests\r\n";
        $this->assertSame(strlen($rateLimitedStatusLine), $headerCallback(null, $rateLimitedStatusLine));
        $this->assertSame(429, http_response_code());

        // Every branch must report the consumed length or cURL aborts the stream.
        $retryAfter = "Retry-After: 30\r\n";
        $this->assertSame(strlen($retryAfter), $headerCallback(null, $retryAfter));

        $contentType = "Content-Type: application/json\r\n";
        $this->assertSame(strlen($contentType), $headerCallback(null, $contentType));
    }

    #[Test]
    public function marks_the_status_of_the_upstream_with_a_header_of_its_own(): void
    {
        $transport = new FakeProxyTransport();
        $this->createProxy($transport)->handle();

        $headerCallback = $transport->curlOptions[CURLOPT_HEADERFUNCTION];

        $headerCallback(null, "HTTP/1.1 103 Early Hints\r\n");
        $this->assertNotContains('X-Copilot-Upstream: 1', $GLOBALS['proxyHeaders'] ?? []);

        $headerCallback(null, "HTTP/1.1 502 Bad Gateway\r\n");
        $this->assertContains('X-Copilot-Upstream: 1', $GLOBALS['proxyHeaders'] ?? []);
    }
}

final class FakeProxyTransport implements ProxyTransport
{
    public string|null $targetUrl = null;
    /** @var array<int, mixed> */
    public array $curlOptions = [];

    public function __construct(
        private readonly ProxyTransportResult $result = new ProxyTransportResult(0, ''),
        private readonly string $streamedChunk = '',
    ) {
    }

    public function stream(string $targetUrl, array $curlOptions): ProxyTransportResult
    {
        $this->targetUrl = $targetUrl;
        $this->curlOptions = $curlOptions;

        if ($this->streamedChunk !== '') {
            $curlOptions[CURLOPT_WRITEFUNCTION](null, $this->streamedChunk);
        }

        return $this->result;
    }
}
