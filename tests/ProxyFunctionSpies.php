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
