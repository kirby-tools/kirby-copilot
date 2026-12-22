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
    failWhenDisabled('set_time_limit');

    return \set_time_limit($seconds);
}

function ignore_user_abort(bool $enable): int
{
    failWhenDisabled('ignore_user_abort');

    return \ignore_user_abort($enable);
}

function connection_aborted(): int
{
    failWhenDisabled('connection_aborted');

    return $GLOBALS['proxyConnectionAborted'] ?? 0;
}

function microtime(bool $asFloat = false): string|float
{
    return $GLOBALS['proxyClock'] ?? \microtime($asFloat);
}

function failWhenDisabled(string $function): void
{
    if (!function_exists($function)) {
        throw new \Error("Call to undefined function {$function}()");
    }
}
