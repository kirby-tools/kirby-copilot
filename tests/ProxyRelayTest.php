<?php

declare(strict_types = 1);

use JohannSchopplich\Copilot\AI\ProxyRelay;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/ProxyFunctionSpies.php';

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class ProxyRelayTest extends TestCase
{
    #[Test]
    public function skips_1xx_and_forwards_the_final_status(): void
    {
        $relay = new ProxyRelay();
        $statusCodeBefore = http_response_code();

        $relay->header("HTTP/1.1 103 Early Hints\r\n");
        $this->assertSame($statusCodeBefore, http_response_code());

        $relay->header("HTTP/2 429 \r\n");
        $this->assertSame(429, http_response_code());
    }

    #[Test]
    public function forwards_the_Content_Type_and_Retry_After_of_an_error(): void
    {
        $relay = new ProxyRelay();

        $relay->header("HTTP/1.1 103 Early Hints\r\n");
        $relay->header("HTTP/1.1 429 Too Many Requests\r\n");
        $relay->header("content-type: application/json\r\n");
        $relay->header("Retry-After: 30\r\n");
        $relay->header("x-request-id: req_1\r\n");

        $this->assertSame(
            ['X-Copilot-Upstream: 1', 'Content-Type: application/json', 'Retry-After: 30'],
            $GLOBALS['proxyHeaders'],
        );
    }

    #[Test]
    public function forwards_no_Retry_After_of_a_success(): void
    {
        $relay = new ProxyRelay();

        $relay->header("HTTP/1.1 200 OK\r\n");
        $relay->header("Retry-After: 30\r\n");

        $this->assertSame(['X-Copilot-Upstream: 1'], $GLOBALS['proxyHeaders']);
    }

    #[Test]
    public function write_returns_false_once_the_client_is_gone(): void
    {
        $relay = new ProxyRelay();

        ob_start();
        $hasReader = $relay->write('data: 1');
        $GLOBALS['proxyConnectionAborted'] = 1;
        $hasReaderAfterAbort = $relay->write('data: 2');
        ob_end_clean();

        $this->assertTrue($hasReader);
        $this->assertFalse($hasReaderAfterAbort);
    }

    #[Test]
    public function appends_a_failure_as_one_comment_line(): void
    {
        $relay = new ProxyRelay();

        ob_start();
        $relay->fail("Upstream request failed:\n Operation timed out");
        $output = ob_get_clean();

        $this->assertSame(
            ': ' . ProxyRelay::ERROR_MARKER . " Upstream request failed: Operation timed out\n\n",
            $output,
        );
    }
}
