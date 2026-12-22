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

/**
 * Stands in for PHP's `function_exists()`, so a test can remove a function
 * the way `disable_functions` does.
 */
function function_exists(string $function): bool
{
    return !in_array($function, $GLOBALS['proxyDisabledFunctions'] ?? [], true) && \function_exists($function);
}

function set_time_limit(int $seconds): bool
{
    if (!function_exists('set_time_limit')) {
        throw new \Error('Call to undefined function set_time_limit()');
    }

    return \set_time_limit($seconds);
}
