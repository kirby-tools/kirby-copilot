<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot;

use Kirby\Cms\Fieldset;

/**
 * @internal
 */
final class BlockType extends Fieldset
{
    /**
     * @return array<string, mixed>
     */
    public function params(): array
    {
        return $this->params;
    }
}
