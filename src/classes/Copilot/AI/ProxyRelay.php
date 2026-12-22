<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI;

/**
 * @internal
 */
final class ProxyRelay
{
    /**
     * Marker that opens the SSE comment line carrying an upstream failure to
     * the Panel once the response has started streaming.
     */
    public const ERROR_MARKER = '__KIRBY_COPILOT_PROXY_ERROR__';

    /**
     * Response header that tells the Panel a status is the provider's, not
     * that of the site or of a web server in front of it.
     */
    public const UPSTREAM_HEADER = 'X-Copilot-Upstream';

    /**
     * Seconds. Web servers in front of the site end a silent response:
     * mod_fcgid after 40 by default, nginx and Apache after 60.
     */
    private const HEARTBEAT_INTERVAL = 15;

    private int $status = 0;
    private bool $isContentTypeSet = false;
    private bool $isEventStream = false;
    private bool $hasStarted = false;
    private float $silentSince = 0;
    private string $bodyTail = '';

    public function header(string $line): void
    {
        // Past the first byte of the body, only a trailer arrives here.
        if (headers_sent()) {
            return;
        }

        if (preg_match('/^HTTP\/\S+\s+(\d+)/', $line, $matches)) {
            $status = (int)$matches[1];

            // 1xx responses (100 Continue, 103 Early Hints) precede the final
            // status line.
            if ($status >= 200) {
                $this->status = $status;
                $this->isContentTypeSet = false;
                $this->isEventStream = false;
                $this->silentSince = microtime(true);
                http_response_code($status);
                header(self::UPSTREAM_HEADER . ': 1');
            }

            return;
        }

        if (!$this->isContentTypeSet && preg_match('/^Content-Type:\s*(.+?)\s*$/i', $line, $matches)) {
            header('Content-Type: ' . $matches[1]);
            $this->isContentTypeSet = true;
            $this->isEventStream = $this->status === 200 && str_starts_with(strtolower($matches[1]), 'text/event-stream');
        }

        // The AI SDK's retry honors the provider's backoff.
        if ($this->status >= 400 && preg_match('/^(Retry-After(?:-Ms)?):\s*(.+?)\s*$/i', $line, $matches)) {
            header($matches[1] . ': ' . $matches[2]);
        }
    }

    public function write(string $chunk): bool
    {
        $this->hasStarted = true;
        $this->silentSince = microtime(true);
        $this->bodyTail = substr($this->bodyTail . $chunk, -4);

        echo $chunk;
        flush();

        return !$this->isClientGone();
    }

    /**
     * Keeps a silent event stream alive with a comment line that every SSE
     * parser drops. Before the status has arrived, a heartbeat would spend the
     * status line, and inside an event it would break the event apart.
     */
    public function keepAlive(): bool
    {
        if (
            !$this->isEventStream ||
            !$this->isBetweenEvents() ||
            microtime(true) - $this->silentSince < self::HEARTBEAT_INTERVAL
        ) {
            return true;
        }

        return $this->write(": keepalive\n\n");
    }

    /**
     * Keeps the truncated stream from reading as a finished generation.
     */
    public function fail(string $message): void
    {
        $this->write(': ' . self::ERROR_MARKER . ' ' . preg_replace('/\s+/', ' ', $message) . "\n\n");
    }

    /**
     * Keeps the Panel from reading the proxy's failure as the provider's.
     */
    public function discardHeaders(): void
    {
        header_remove(self::UPSTREAM_HEADER);
        header_remove('Retry-After');
        header_remove('Retry-After-Ms');
    }

    public function hasStarted(): bool
    {
        return $this->hasStarted;
    }

    public function isClientGone(): bool
    {
        return function_exists('connection_aborted') && connection_aborted() === 1;
    }

    private function isBetweenEvents(): bool
    {
        return $this->bodyTail === '' ||
            str_ends_with($this->bodyTail, "\n\n") ||
            str_ends_with($this->bodyTail, "\r\n\r\n");
    }
}
