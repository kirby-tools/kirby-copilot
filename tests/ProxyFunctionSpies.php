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

function header_remove(string $name): void
{
    $GLOBALS['proxyHeaders'] = array_values(array_filter(
        $GLOBALS['proxyHeaders'] ?? [],
        fn (string $header) => stripos($header, $name . ':') !== 0,
    ));
}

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

function connection_aborted(): int
{
    return $GLOBALS['proxyConnectionAborted'] ?? 0;
}

function microtime(bool $asFloat = false): string|float
{
    return $GLOBALS['proxyClock'] ?? \microtime($asFloat);
}
