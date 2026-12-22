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

    private int $status = 0;
    private bool $isContentTypeSet = false;
    private bool $hasStarted = false;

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
                http_response_code($status);
                header(self::UPSTREAM_HEADER . ': 1');
            }

            return;
        }

        if (!$this->isContentTypeSet && preg_match('/^Content-Type:\s*(.+?)\s*$/i', $line, $matches)) {
            header('Content-Type: ' . $matches[1]);
            $this->isContentTypeSet = true;
        }

        // The AI SDK's retry honors the provider's backoff.
        if ($this->status >= 400 && preg_match('/^(Retry-After(?:-Ms)?):\s*(.+?)\s*$/i', $line, $matches)) {
            header($matches[1] . ': ' . $matches[2]);
        }
    }

    public function write(string $chunk): bool
    {
        $this->hasStarted = true;

        echo $chunk;
        flush();

        return !$this->isClientGone();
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
}
