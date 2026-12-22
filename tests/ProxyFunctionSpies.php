<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI;

/**
 * Stands in for PHP's `header()` in the proxy's namespace, since the CLI
 * keeps no list of the headers a script sets.
 */
function header(string $header): void
{
    $GLOBALS['proxyHeaders'][] = $header;
}

/**
 * Stands in for PHP's `connection_aborted()`, since the CLI has no client
 * that could go away.
 */
function connection_aborted(): int
{
    return $GLOBALS['proxyConnectionAborted'] ?? 0;
}
