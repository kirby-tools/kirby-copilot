<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\Agents\Tools;

use Closure;
use JohannSchopplich\Copilot\Agents\ContentVersion;
use JohannSchopplich\Copilot\FieldDigest;
use Kirby\Cms\File;
use Kirby\Cms\Language;
use Kirby\Cms\Page;
use Kirby\Cms\Site;
use Kirby\Content\Version;
use Kirby\Data\Json;
use Kirby\Form\Fields;
use Kirby\Toolkit\Str;

/**
 * The field digest of a model in one language, the walk through field
 * values along it – into structure rows, objects, blocks, and layout rows
 * and columns, at any depth – and the values in the shape agents read and
 * send: form values with references cut to ids.
 */
final class ContentDigest
{
    public const SHORT_VALUE_LENGTH = 300;

    /** @var array<string, array> Keyed by field name */
    public readonly array $fields;

    /** @var list<array{label?: string, text: string, when?: array}> */
    public readonly array $info;

    /** @var array<string, array> */
    public readonly array $fieldsets;

    /** @var array<string, array> */
    private readonly array $hiddenFieldsets;

    /** @var list<array{name: string, type: string, label: string|null}> */
    public readonly array $unhinted;

    public function __construct(
        public readonly Site|Page|File $model,
        public readonly Language $language
    ) {
        $digest = FieldDigest::for($model, $language);
        $this->fields = array_column($digest['fields'], null, 'name');
        $this->info = $digest['info'];
        $this->fieldsets = $digest['fieldsets'];
        $this->hiddenFieldsets = $digest['hiddenFieldsets'];
        $this->unhinted = $digest['unhinted'];
    }

    public static function shortValue(mixed $value): mixed
    {
        $text = is_string($value) ? $value : Json::encode($value);

        return Str::length($text) > self::SHORT_VALUE_LENGTH ? Str::short($text, self::SHORT_VALUE_LENGTH) : $value;
    }

    /**
     * @param list<array> $fields Fields of the digest
     * @param Version|null $version By default, the version agents write onto
     * @return array<string, mixed>
     */
    public function values(array $fields, Version|null $version = null): array
    {
        $version ??= ContentVersion::source($this->model, $this->language);
        $content = $version->content($this->language)->toArray();
        $formValues = Fields::for($this->model, $this->language)->fill($content)->toFormValues();
        $values = [];

        foreach ($fields as $field) {
            $values[$field['name']] = $this->map($field, $formValues[$field['name']] ?? null, self::compactReferences(...));
        }

        return $values;
    }

    /**
     * @param list<array>|array<string, array> $fields Fields of the digest
     */
    public function compactValues(array $fields, array $values): array
    {
        return $this->mapFields($fields, $values, self::compactReferences(...));
    }

    public function fieldsetKey(array $field, mixed $type): string|null
    {
        if (!is_string($type)) {
            return null;
        }

        foreach ($field['fieldsets'] ?? [] as $key) {
            if ($this->fieldsets[$key]['type'] === $type) {
                return $key;
            }
        }

        return null;
    }

    /**
     * Finds the fieldset a new block of the type follows, none for a hidden
     * type.
     */
    public function listedFieldset(array $field, mixed $type): array|null
    {
        $key = $this->fieldsetKey($field, $type);

        return $key === null ? null : $this->fieldsets[$key];
    }

    /**
     * Finds the fieldset a block of the type follows, so stored blocks of a
     * hidden type stay editable.
     */
    public function fieldset(array $field, mixed $type): array|null
    {
        foreach ($field['hiddenFieldsets'] ?? [] as $key) {
            if ($this->hiddenFieldsets[$key]['type'] === $type) {
                return $this->hiddenFieldsets[$key];
            }
        }

        return $this->listedFieldset($field, $type);
    }

    /**
     * Keeps the fieldsets the fields name, and the ones those fieldsets name
     * in turn.
     *
     * @return array<string, array>
     */
    public function fieldsetsOf(array $fields): array
    {
        $usedKeys = [];
        $pendingFieldLists = [$fields];

        while ($pendingFieldLists !== []) {
            foreach (array_pop($pendingFieldLists) as $field) {
                foreach ($field['fieldsets'] ?? [] as $key) {
                    if (!isset($usedKeys[$key])) {
                        $usedKeys[$key] = true;
                        $pendingFieldLists[] = $this->fieldsets[$key]['fields'];
                    }
                }

                $pendingFieldLists[] = $field['fields'] ?? [];
                $pendingFieldLists[] = $field['settings'] ?? [];
            }
        }

        return array_intersect_key($this->fieldsets, $usedKeys);
    }

    /**
     * Passes each value of a field without sub-fields to `$map`, along with
     * its digest field, and puts back what `$map` returns.
     *
     * @param Closure(array, mixed): mixed $map
     */
    public function map(array $field, mixed $value, Closure $map): mixed
    {
        if (!in_array($field['type'], ['structure', 'object', 'blocks', 'layout'], true)) {
            return $map($field, $value);
        }

        if (!is_array($value)) {
            return $value;
        }

        return match ($field['type']) {
            'structure' => array_map(fn (mixed $row) => is_array($row) ? $this->mapFields($field['fields'] ?? [], $row, $map) : $row, $value),
            'object' => $this->mapFields($field['fields'] ?? [], $value, $map),
            'blocks' => array_map(fn (mixed $block) => is_array($block) ? $this->mapBlock($field, $block, $map) : $block, $value),
            'layout' => array_map(fn (mixed $row) => is_array($row) ? $this->mapRow($field, $row, $map) : $row, $value)
        };
    }

    /**
     * @param list<array>|array<string, array> $fields
     * @param Closure(array, mixed): mixed $map
     */
    public function mapFields(array $fields, array $values, Closure $map): array
    {
        foreach ($fields as $field) {
            if (array_key_exists($field['name'], $values)) {
                $values[$field['name']] = $this->map($field, $values[$field['name']], $map);
            }
        }

        return $values;
    }

    /**
     * @param array $field The blocks or layout field the block sits in
     * @param Closure(array, mixed): mixed $map
     */
    public function mapBlock(array $field, array $block, Closure $map): array
    {
        $fieldset = $this->fieldset($field, $block['type'] ?? null);

        if ($fieldset !== null && is_array($block['content'] ?? null)) {
            $block['content'] = $this->mapFields($fieldset['fields'], $block['content'], $map);
        }

        return $block;
    }

    /**
     * @param Closure(array, mixed): mixed $map
     */
    public function mapRow(array $field, array $row, Closure $map): array
    {
        $row['attrs'] = $this->mapFields($field['settings'] ?? [], $row['attrs'] ?? [], $map);

        foreach ($row['columns'] ?? [] as $index => $column) {
            $row['columns'][$index]['blocks'] = array_map(
                fn (mixed $block) => is_array($block) ? $this->mapBlock($field, $block, $map) : $block,
                $column['blocks'] ?? []
            );
        }

        return $row;
    }

    /**
     * Lists the blocks, layout rows, and layout columns of a blocks or
     * layout value, at any depth, with their paths. `parentField` is the
     * blocks or layout field an item sits in, and `steps` names the blocks
     * a nested blocks or layout field sits in.
     *
     * @param list<int|string> $path
     * @param list<array{0: string, 1: string}> $steps
     * @return iterable<array{id: string|null, kind: string, label: string, value: mixed, path: list<int|string>, parentField: array, steps: list<array{0: string, 1: string}>}>
     */
    public function items(array $field, array $value, array $path = [], array $steps = []): iterable
    {
        if ($field['type'] === 'blocks') {
            yield from $this->blockItems($field, $value, $path, $steps);

            return;
        }

        foreach ($value as $index => $row) {
            if (!is_array($row)) {
                continue;
            }

            yield ['id' => $row['id'] ?? null, 'kind' => 'layout', 'label' => 'layout row', 'value' => $row, 'path' => [...$path, $index], 'parentField' => $field, 'steps' => $steps];

            foreach (is_array($row['columns'] ?? null) ? $row['columns'] : [] as $columnIndex => $column) {
                if (!is_array($column)) {
                    continue;
                }

                $columnPath = [...$path, $index, 'columns', $columnIndex];

                yield ['id' => $column['id'] ?? null, 'kind' => 'column', 'label' => 'layout column', 'value' => $column, 'path' => $columnPath, 'parentField' => $field, 'steps' => $steps];
                yield from $this->blockItems($field, is_array($column['blocks'] ?? null) ? $column['blocks'] : [], [...$columnPath, 'blocks'], $steps);
            }
        }
    }

    private static function compactReferences(array $field, mixed $value): mixed
    {
        return in_array($field['type'], FieldDigest::REFERENCE_TYPES, true) && is_array($value)
            ? array_map(fn (mixed $item) => is_array($item) ? ($item['uuid'] ?? $item['id']) : $item, $value)
            : $value;
    }

    private function blockItems(array $field, array $blocks, array $path, array $steps): iterable
    {
        foreach ($blocks as $index => $block) {
            yield ['id' => $block['id'] ?? null, 'kind' => 'block', 'label' => 'block', 'value' => $block, 'path' => [...$path, $index], 'parentField' => $field, 'steps' => $steps];

            if (!is_array($block)) {
                continue;
            }

            foreach ($this->fieldset($field, $block['type'] ?? null)['fields'] ?? [] as $subField) {
                $subValue = $block['content'][$subField['name']] ?? null;

                if (in_array($subField['type'], ['blocks', 'layout'], true) && is_array($subValue)) {
                    yield from $this->items($subField, $subValue, [...$path, $index, 'content', $subField['name']], [...$steps, [$block['type'], $subField['name']]]);
                }
            }
        }
    }
}
