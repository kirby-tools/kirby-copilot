<?php

declare(strict_types = 1);

use Kirby\Data\Data;
use Kirby\Form\Field\InputField;
use Kirby\Form\Field\StringField;
use Kirby\Form\Field\StructureField;
use Kirby\Form\Field\TextareaField;
use Kirby\Form\Field\TextField;

/**
 * A plugin's field type that extends no core field, so it has no format hint.
 */
final class PluginField extends StringField
{
}

final class PluginRowsField extends InputField
{
    protected array $value = [];

    public function fill(mixed $value): static
    {
        return parent::fill(value: Data::decode($value, 'yaml'));
    }
}

final class CustomTextField extends TextField
{
}

final class SourcedTextField extends TextField
{
    public function __construct(public string $source, mixed ...$args)
    {
        parent::__construct(...$args);
    }
}

final class CustomStructureField extends StructureField
{
}

final class MarkdownField extends TextareaField
{
}
