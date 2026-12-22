<?php

declare(strict_types = 1);

use JohannSchopplich\Copilot\AI\Proxy;
use JohannSchopplich\Copilot\AI\ProxyTransport;
use JohannSchopplich\Copilot\AI\ProxyTransportResult;
use Kirby\Exception\Exception;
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
    public function streams_to_the_validated_target(): void
    {
        $transport = new FakeProxyTransport();

        $this->createProxy($transport)->handle();

        $this->assertSame('https://api.openai.com/v1/responses', $transport->targetUrl);
    }

    #[Test]
    public function allows_the_host_of_a_configured_base_url(): void
    {
        $transport = new FakeProxyTransport();

        $this->createProxy(
            $transport,
            ['HTTP_X_PROXY_TARGET' => 'https://gateway.example.com/v1/responses'],
            ['apiKey' => 'test-key', 'baseUrl' => 'https://gateway.example.com/v1'],
        )->handle();

        $this->assertSame('https://gateway.example.com/v1/responses', $transport->targetUrl);
    }

    #[Test]
    public function substitutes_the_api_key_marker_only_in_auth_headers(): void
    {
        $transport = new FakeProxyTransport();

        $this->createProxy($transport, [
            'HTTP_AUTHORIZATION' => 'Bearer __KIRBY_COPILOT_PROXY__',
            // Marker in an allow-listed non-auth header must drop the whole
            // header, never forward it unsubstituted.
            'HTTP_ANTHROPIC_BETA' => '__KIRBY_COPILOT_PROXY__',
            'HTTP_USER_AGENT' => 'ai-sdk/6.0',
            'HTTP_COOKIE' => 'kirby_session=secret',
        ])->handle();

        $forwardedHeaders = $transport->curlOptions[CURLOPT_HTTPHEADER];

        $this->assertContains('Authorization: Bearer test-key', $forwardedHeaders);
        $this->assertContains('User-Agent: ai-sdk/6.0', $forwardedHeaders);

        $forwardedNames = array_map(
            fn (string $header) => strtolower(explode(':', $header, 2)[0]),
            $forwardedHeaders,
        );
        $this->assertNotContains('anthropic-beta', $forwardedNames);
        $this->assertNotContains('cookie', $forwardedNames);
    }

    #[Test]
    public function drops_auth_headers_without_the_api_key_marker(): void
    {
        $transport = new FakeProxyTransport();

        // Site-level HTTP auth makes the browser attach its own credentials
        // to the same-origin proxy request; Anthropic and Google leave
        // `Authorization` untouched, so forwarding would leak them upstream.
        $this->createProxy($transport, [
            'HTTP_AUTHORIZATION' => 'Basic ' . base64_encode('site:secret'),
            'HTTP_X_API_KEY' => '__KIRBY_COPILOT_PROXY__',
        ])->handle();

        $forwardedHeaders = $transport->curlOptions[CURLOPT_HTTPHEADER];

        $this->assertContains('X-Api-Key: test-key', $forwardedHeaders);

        $forwardedNames = array_map(
            fn (string $header) => strtolower(explode(':', $header, 2)[0]),
            $forwardedHeaders,
        );
        $this->assertNotContains('authorization', $forwardedNames);
    }

    #[Test]
    public function resolves_a_closure_api_key_before_substituting_the_marker(): void
    {
        $transport = new FakeProxyTransport();

        $this->createProxy(
            $transport,
            ['HTTP_AUTHORIZATION' => 'Bearer __KIRBY_COPILOT_PROXY__'],
            ['apiKey' => fn () => 'closure-key'],
        )->handle();

        $this->assertContains(
            'Authorization: Bearer closure-key',
            $transport->curlOptions[CURLOPT_HTTPHEADER],
        );
    }

    #[Test]
    public function resolves_provider_config_keys_case_insensitively(): void
    {
        $transport = new FakeProxyTransport();

        $this->createProxy(
            $transport,
            ['HTTP_AUTHORIZATION' => 'Bearer __KIRBY_COPILOT_PROXY__'],
            providerConfigKey: 'OpenAI',
        )->handle();

        $this->assertContains(
            'Authorization: Bearer test-key',
            $transport->curlOptions[CURLOPT_HTTPHEADER],
        );
    }

    #[Test]
    public function forwards_the_request_content_type(): void
    {
        $transport = new FakeProxyTransport();

        // The proxy reads the raw superglobal (Kirby's `headers()` drops
        // Content-Type); safe to mutate under process isolation.
        $_SERVER['CONTENT_TYPE'] = 'application/json';

        $this->createProxy($transport)->handle();

        $this->assertContains(
            'Content-Type: application/json',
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
    public function throws_a_502_when_the_transport_fails_before_output(): void
    {
        $this->expectErrorLog();

        $transport = new FakeProxyTransport(
            new ProxyTransportResult(7, 'Failed to connect'),
        );

        try {
            $this->createProxy($transport)->handle();
            $this->fail('The failure of the transport went unreported.');
        } catch (Exception $exception) {
            $this->assertSame(502, $exception->getHttpCode());
            $this->assertSame('Upstream request failed: Failed to connect', $exception->getMessage());
        }
    }

    #[Test]
    public function drops_X_Copilot_Upstream_and_Retry_After_when_the_transport_fails_before_output(): void
    {
        $this->expectErrorLog();

        $transport = new FakeProxyTransport(
            new ProxyTransportResult(18, 'Transfer closed'),
            headerLines: ["HTTP/1.1 429 Too Many Requests\r\n", "Retry-After: 7\r\n"],
        );

        try {
            $this->createProxy($transport)->handle();
        } catch (Exception) {
        }

        $this->assertSame([], $GLOBALS['proxyHeaders']);
    }

    #[Test]
    public function marks_the_status_of_the_upstream_with_X_Copilot_Upstream(): void
    {
        $transport = new FakeProxyTransport();
        $this->createProxy($transport)->handle();

        $headerCallback = $transport->curlOptions[CURLOPT_HEADERFUNCTION];

        $headerCallback(null, "HTTP/1.1 103 Early Hints\r\n");
        $this->assertNotContains('X-Copilot-Upstream: 1', $GLOBALS['proxyHeaders'] ?? []);

        $headerCallback(null, "HTTP/1.1 502 Bad Gateway\r\n");
        $this->assertContains('X-Copilot-Upstream: 1', $GLOBALS['proxyHeaders'] ?? []);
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
        $this->createProxy($transport)->handle();
        $output = ob_get_clean();

        $this->assertStringStartsWith($chunk, $output);
        $this->assertStringContainsString(
            ': ' . Proxy::ERROR_MARKER . ' Upstream request failed: Operation timed out' . "\n\n",
            $output,
        );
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

        $rateLimited = "HTTP/1.1 429 Too Many Requests\r\n";
        $this->assertSame(strlen($rateLimited), $headerCallback(null, $rateLimited));
        $this->assertSame(429, http_response_code());

        // Every branch must report the consumed length or cURL aborts the stream.
        $retryAfter = "Retry-After: 30\r\n";
        $this->assertSame(strlen($retryAfter), $headerCallback(null, $retryAfter));

        $contentType = "Content-Type: application/json\r\n";
        $this->assertSame(strlen($contentType), $headerCallback(null, $contentType));
    }

    #[Test]
    public function write_callback_echoes_the_chunk_and_returns_its_length(): void
    {
        $transport = new FakeProxyTransport();
        $this->createProxy($transport)->handle();

        $writeCallback = $transport->curlOptions[CURLOPT_WRITEFUNCTION];

        $this->expectOutputString('data: {"delta":"Hi"}');
        $this->assertSame(20, $writeCallback(null, 'data: {"delta":"Hi"}'));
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
        $this->createProxy($transport)->handle();
        $writtenLength = $transport->curlOptions[CURLOPT_WRITEFUNCTION](null, $chunk);
        $output = ob_get_clean();

        $this->assertSame(0, $writtenLength);
        $this->assertSame($chunk . $chunk, $output);
    }

    #[Test]
    public function streams_on_a_host_that_disables_set_time_limit_ignore_user_abort_and_connection_aborted(): void
    {
        $chunk = "data: {\"delta\":\"Hi\"}\n\n";
        $transport = new FakeProxyTransport(streamedChunk: $chunk);
        $GLOBALS['proxyDisabledFunctions'] = ['set_time_limit', 'ignore_user_abort', 'connection_aborted'];

        ob_start();
        $this->createProxy($transport)->handle();
        $output = ob_get_clean();

        $this->assertSame($chunk, $output);
    }
}

final class FakeProxyTransport implements ProxyTransport
{
    public string|null $targetUrl = null;
    /** @var array<int, mixed> */
    public array $curlOptions = [];

    /**
     * @param list<string> $headerLines
     */
    public function __construct(
        private readonly ProxyTransportResult $result = new ProxyTransportResult(0, ''),
        private readonly string $streamedChunk = '',
        private readonly array $headerLines = [],
    ) {
    }

    public function stream(string $targetUrl, array $curlOptions): ProxyTransportResult
    {
        $this->targetUrl = $targetUrl;
        $this->curlOptions = $curlOptions;

        foreach ($this->headerLines as $headerLine) {
            $curlOptions[CURLOPT_HEADERFUNCTION](null, $headerLine);
        }

        if ($this->streamedChunk !== '') {
            $curlOptions[CURLOPT_WRITEFUNCTION](null, $this->streamedChunk);
        }

        return $this->result;
    }
}
