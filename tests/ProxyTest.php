<?php

declare(strict_types = 1);

use JohannSchopplich\Copilot\AI\Proxy;
use JohannSchopplich\Copilot\AI\ProxyRelay;
use JohannSchopplich\Copilot\AI\ProxyRequest;
use JohannSchopplich\Copilot\AI\ProxyTransport;
use JohannSchopplich\Copilot\AI\ProxyTransportResult;
use Kirby\Exception\Exception;
use Kirby\Exception\InvalidArgumentException;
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
    ): Proxy {
        $kirby = self::bootApp([
            'options' => [
                'johannschopplich.copilot' => [
                    'providers' => ['openai' => $providerConfig],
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

        $this->createProxy(
            $transport,
            ['HTTP_X_PROXY_TARGET' => 'https://gateway.example.com/v1/responses'],
            ['apiKey' => 'test-key', 'baseUrl' => 'https://gateway.example.com/v1'],
        )->handle();

        $this->assertSame('https://gateway.example.com/v1/responses', $transport->request?->url);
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

        $this->assertNull($transport->request);
    }

    #[Test]
    public function sends_the_api_key_in_the_auth_header_of_the_provider(): void
    {
        $transport = new FakeProxyTransport();
        $proxy = new Proxy(self::bootApp([
            'options' => ['johannschopplich.copilot' => ['providers' => ['anthropic' => ['apiKey' => 'test-key']]]],
            'request' => ['query' => ['provider' => 'anthropic']],
            'server' => ['HTTP_X_PROXY_TARGET' => 'https://api.anthropic.com/v1/messages']
        ]), $transport);

        $proxy->handle();

        $this->assertSame(['X-Api-Key: test-key'], $transport->request?->headers);
    }

    #[Test]
    public function forwards_no_auth_header_of_the_request(): void
    {
        $transport = new FakeProxyTransport();

        $this->createProxy($transport, [
            'HTTP_AUTHORIZATION' => 'Basic ' . base64_encode('site:secret'),
            'HTTP_X_API_KEY' => 'key-from-the-browser',
            'HTTP_X_GOOG_API_KEY' => 'key-from-the-browser',
            'HTTP_USER_AGENT' => 'ai-sdk/6.0',
            'HTTP_COOKIE' => 'kirby_session=secret',
            'CONTENT_TYPE' => 'application/json',
        ])->handle();

        $this->assertSame(
            ['Authorization: Bearer test-key', 'User-Agent: ai-sdk/6.0', 'Content-Type: application/json'],
            $transport->request?->headers,
        );
    }

    #[Test]
    public function streams_on_a_host_that_disables_set_time_limit_ignore_user_abort_and_connection_aborted(): void
    {
        $chunk = "data: {\"delta\":\"Hi\"}\n\n";
        $transport = new FakeProxyTransport(chunks: [$chunk]);
        $GLOBALS['proxyDisabledFunctions'] = ['set_time_limit', 'ignore_user_abort', 'connection_aborted'];

        ob_start();
        $this->createProxy($transport)->handle();
        $output = ob_get_clean();

        $this->assertSame($chunk, $output);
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
    public function appends_the_error_marker_when_the_transport_fails_mid_stream(): void
    {
        $this->expectErrorLog();

        $chunk = "data: {\"delta\":\"Hi\"}\n\n";
        $transport = new FakeProxyTransport(
            new ProxyTransportResult(28, 'Operation timed out'),
            chunks: [$chunk],
        );

        ob_start();
        $this->createProxy($transport)->handle();
        $output = ob_get_clean();

        $this->assertSame(
            $chunk . ': ' . ProxyRelay::ERROR_MARKER . ' Upstream request failed: Operation timed out' . "\n\n",
            $output,
        );
    }

    #[Test]
    public function reports_nothing_once_the_client_is_gone(): void
    {
        $chunk = "data: {\"delta\":\"Hi\"}\n\n";
        $transport = new FakeProxyTransport(
            new ProxyTransportResult(23, 'Failure writing output to destination'),
            chunks: [$chunk],
        );
        $GLOBALS['proxyConnectionAborted'] = 1;

        ob_start();
        $this->createProxy($transport)->handle();
        $output = ob_get_clean();

        $this->assertSame($chunk, $output);
    }
}

final class FakeProxyTransport implements ProxyTransport
{
    public ProxyRequest|null $request = null;

    /**
     * @param list<string> $headerLines
     * @param list<string> $chunks
     */
    public function __construct(
        private readonly ProxyTransportResult $result = new ProxyTransportResult(0, ''),
        private readonly array $headerLines = [],
        private readonly array $chunks = [],
    ) {
    }

    public function stream(ProxyRequest $request, ProxyRelay $relay): ProxyTransportResult
    {
        $this->request = $request;

        foreach ($this->headerLines as $headerLine) {
            $relay->header($headerLine);
        }

        foreach ($this->chunks as $chunk) {
            $relay->write($chunk);
        }

        return $this->result;
    }
}
