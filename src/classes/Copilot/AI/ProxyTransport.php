<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI;

/**
 * @internal
 */
interface ProxyTransport
{
    public function stream(ProxyRequest $request, ProxyRelay $relay): ProxyTransportResult;
}
