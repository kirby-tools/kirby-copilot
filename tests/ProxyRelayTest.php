<?php

declare(strict_types = 1);

use JohannSchopplich\Copilot\AI\ProxyRelay;
use PHPUnit\Framework\Attributes\DataProvider;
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
    public function keeps_a_silent_event_stream_alive(): void
    {
        $relay = new ProxyRelay();
        $GLOBALS['proxyClock'] = 1000.0;
        $relay->header("HTTP/1.1 200 OK\r\n");
        $relay->header("Content-Type: text/event-stream; charset=utf-8\r\n");

        ob_start();
        $GLOBALS['proxyClock'] = 1014.0;
        $relay->keepAlive();
        $outputBeforeTheInterval = ob_get_clean();

        ob_start();
        $GLOBALS['proxyClock'] = 1015.0;
        $hasReader = $relay->keepAlive();
        $GLOBALS['proxyClock'] = 1029.0;
        $relay->keepAlive();
        $output = ob_get_clean();

        $this->assertSame('', $outputBeforeTheInterval);
        $this->assertSame(": keepalive\n\n", $output);
        $this->assertTrue($hasReader);
        $this->assertTrue($relay->hasStarted());
    }

    #[Test]
    public function ends_a_silent_event_stream_once_the_client_is_gone(): void
    {
        $relay = new ProxyRelay();
        $GLOBALS['proxyClock'] = 1000.0;
        $relay->header("HTTP/1.1 200 OK\r\n");
        $relay->header("Content-Type: text/event-stream\r\n");
        $GLOBALS['proxyClock'] = 1015.0;
        $GLOBALS['proxyConnectionAborted'] = 1;

        ob_start();
        $hasReader = $relay->keepAlive();
        ob_end_clean();

        $this->assertFalse($hasReader);
    }

    /** @return array<string, array{0: string}> */
    public static function lineEnds(): array
    {
        return ['LF' => ["\n"], 'CRLF' => ["\r\n"]];
    }

    #[Test]
    #[DataProvider('lineEnds')]
    public function sends_no_heartbeat_inside_an_event(string $lineEnd): void
    {
        $relay = new ProxyRelay();
        $GLOBALS['proxyClock'] = 1000.0;
        $relay->header("HTTP/1.1 200 OK\r\n");
        $relay->header("Content-Type: text/event-stream\r\n");

        ob_start();
        $relay->write('data: {"delta":"Hel');
        $GLOBALS['proxyClock'] = 1020.0;
        $relay->keepAlive();
        $relay->write('lo"}' . $lineEnd);
        $relay->write($lineEnd);
        $GLOBALS['proxyClock'] = 1040.0;
        $relay->keepAlive();
        $output = ob_get_clean();

        $this->assertSame("data: {\"delta\":\"Hello\"}{$lineEnd}{$lineEnd}: keepalive\n\n", $output);
    }

    /** @return array<string, array{0: list<string>}> */
    public static function responsesWithoutHeartbeat(): array
    {
        return [
            'no status yet' => [[]],
            'error as event stream' => [["HTTP/1.1 500 Internal Server Error\r\n", "Content-Type: text/event-stream\r\n"]],
            'success as JSON' => [["HTTP/1.1 200 OK\r\n", "Content-Type: application/json\r\n"]],
        ];
    }

    /** @param list<string> $headerLines */
    #[Test]
    #[DataProvider('responsesWithoutHeartbeat')]
    public function sends_no_heartbeat_outside_a_200_event_stream(array $headerLines): void
    {
        $relay = new ProxyRelay();
        $GLOBALS['proxyClock'] = 1000.0;

        foreach ($headerLines as $headerLine) {
            $relay->header($headerLine);
        }

        ob_start();
        $GLOBALS['proxyClock'] = 1300.0;
        $hasReader = $relay->keepAlive();
        $output = ob_get_clean();

        $this->assertSame('', $output);
        $this->assertTrue($hasReader);
        $this->assertFalse($relay->hasStarted());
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
