<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\Agents\Tools;

use JohannSchopplich\Copilot\Agents\ContentVersion;
use JohannSchopplich\Copilot\Agents\ToolError;
use JohannSchopplich\Copilot\FieldDigest;
use Kirby\Cms\Block;
use Kirby\Cms\File;
use Kirby\Cms\Layout;
use Kirby\Form\Field\BlocksField;
use Kirby\Form\Fields;

/**
 * An agent's edits inside fields, turned into whole field values so that a
 * change to one sentence or one block doesn't make the agent send the rest of
 * the field again. Blocks, layout rows, and layout columns are found by their
 * ids, wherever they sit in the field.
 */
final class FieldEdits
{
    public const OPERATIONS = ['replace', 'set', 'insert', 'move', 'remove'];

    private Fields|null $form = null;

    /** @var list<array{edit: int, id: string, columns?: list<array{id: string, blocks: list<string>}>}> */
    private array $insertedItems = [];

    /** @var array<string, string> The id of the item last placed after each id, keyed by that id */
    private array $lastPlacedIds = [];

    private function __construct(
        private readonly ContentDigest $digest
    ) {
    }

    /**
     * @param list<array<string, mixed>> $edits
     * @param array<string, mixed> $input The values sent in `fields`
     * @return array{values: array<string, mixed>, inserted: list<array{edit: int, id: string, columns?: list<array{id: string, blocks: list<string>}>}>} `$input` with the edited fields added, and what each edit inserted
     */
    public static function apply(ContentDigest $digest, array $edits, array $input): array
    {
        if ($edits === []) {
            return ['values' => $input, 'inserted' => []];
        }

        $fieldEdits = new self($digest);
        $values = [];

        foreach ($edits as $index => $edit) {
            try {
                $name = strtolower(self::string($edit, 'field'));

                if (array_key_exists($name, array_change_key_case($input))) {
                    throw new ToolError("{$name} is both in `fields` and in `edits`. Send it once.");
                }

                $value = array_key_exists($name, $values) ? $values[$name] : $fieldEdits->currentValue($name);
                $values[$name] = $fieldEdits->edit($edit, $index + 1, $name, $value);
            } catch (ToolError $error) {
                throw new ToolError('edit ' . ($index + 1) . ': ' . $error->getMessage());
            }
        }

        return ['values' => [...$input, ...$values], 'inserted' => $fieldEdits->insertedItems];
    }

    private function edit(array $edit, int $number, string $name, mixed $value): mixed
    {
        $operation = self::string($edit, 'operation');

        if (!in_array($operation, self::OPERATIONS, true)) {
            throw new ToolError('`operation` must be one of: ' . implode(', ', self::OPERATIONS) . '.');
        }

        if ($operation === 'replace') {
            return $this->replace($name, $value, self::string($edit, 'old'), self::string($edit, 'new', isEmptyAllowed: true), isset($edit['id']) ? self::string($edit, 'id') : null);
        }

        $field = $this->digest->fields[$name] ?? null;

        if (!is_array($value) || !in_array($field['type'] ?? null, ['blocks', 'layout'], true)) {
            throw new ToolError("{$name} holds no blocks or layout rows. Send it whole in `fields`.");
        }

        if (in_array($operation, ['move', 'remove'], true)) {
            // A moved or removed item no longer marks the place after its id.
            $this->lastPlacedIds = array_diff($this->lastPlacedIds, [self::string($edit, 'id')]);
        }

        return match ($operation) {
            'set' => $this->set($field, $value, self::string($edit, 'id'), self::string($edit, 'name'), $edit),
            'insert' => $this->insert($field, $value, $edit, $number),
            'move' => $this->move($field, $value, self::string($edit, 'id'), $edit),
            'remove' => self::removeAt($value, $this->locate($field, $value, self::string($edit, 'id'), ['block', 'layout'])['path'])
        };
    }

    /**
     * Reads the field's value as `get_content` returns it.
     */
    private function currentValue(string $name): mixed
    {
        $model = $this->digest->model;
        $language = $this->digest->language;

        if ($name === 'title' && !$model instanceof File) {
            return ContentVersion::source($model, $language)->content($language)->get('title')->value();
        }

        $field = $this->digest->fields[$name] ?? null;

        if ($field === null) {
            [, $ignoredFields] = FieldInput::split($this->digest, [$name => null]);

            throw new ToolError("{$name}: {$ignoredFields[0]['reason']}");
        }

        return $this->digest->values([$field])[$name];
    }

    private function replace(string $name, mixed $value, string $oldText, string $newText, string|null $id): mixed
    {
        $field = $this->digest->fields[$name] ?? ['name' => $name, 'type' => 'text'];
        $replacementCount = 0;
        $replaceText = function (string $text) use ($oldText, $newText, &$replacementCount) {
            $text = str_replace($oldText, $newText, $text, $replacements);
            $replacementCount += $replacements;

            return $text;
        };
        // Leaves out ids, references, and choices.
        $replaceInValue = fn (array $field, mixed $value) => match (true) {
            FieldDigest::isTextless($field) => $value,
            is_string($value) => $replaceText($value),
            $field['type'] === 'entries' && is_array($value) => array_map(fn (mixed $entry) => is_string($entry) ? $replaceText($entry) : $entry, $value),
            default => $value
        };

        if (FieldDigest::isTextless($field) || (!is_string($value) && !is_array($value))) {
            throw new ToolError("{$name} holds no text to edit. Send it whole in `fields`.");
        }

        if ($id === null) {
            $searchedPlace = $name;
            $value = $this->digest->map($field, $value, $replaceInValue);
        } elseif (!is_array($value)) {
            throw new ToolError("{$name} holds no blocks. Leave out `id`.");
        } else {
            $item = $this->locate($field, $value, $id, ['block']);
            $searchedPlace = "the block {$id} of {$name}";
            $value = self::replaceAt($value, $item['path'], $this->digest->mapBlock($item['parentField'], $item['value'], $replaceInValue));
        }

        if ($replacementCount !== 1) {
            throw new ToolError($replacementCount === 0
                ? "`old` doesn't occur in {$searchedPlace}. get_content returns its current value."
                : "`old` occurs {$replacementCount} times in {$searchedPlace}. Make it longer" . ($id === null && in_array($field['type'], ['blocks', 'layout'], true) ? ', or pass the `id` of its block,' : '') . ' so it occurs once.');
        }

        return $value;
    }

    private function set(array $field, array $value, string $id, string $name, array $edit): array
    {
        if (!array_key_exists('value', $edit)) {
            throw new ToolError('`set` needs a `value`.');
        }

        $item = $this->locate($field, $value, $id, ['block', 'layout']);
        $target = $item['value'];

        if ($item['kind'] === 'block' && $name === 'isHidden') {
            if (!is_bool($edit['value'])) {
                throw new ToolError('`isHidden` takes `true` or `false`.');
            }

            return self::replaceAt($value, $item['path'], [...$target, 'isHidden' => $edit['value']]);
        }

        $isBlock = $item['kind'] === 'block';
        $subFields = $isBlock ? $this->digest->fieldset($item['parentField'], $target['type'])['fields'] ?? [] : $item['parentField']['settings'] ?? [];
        $names = array_column($subFields, 'name');
        $name = strtolower($name);

        if (!in_array($name, $names, true)) {
            throw new ToolError($isBlock
                ? "The block {$id} has no field {$name}. Its fields: " . implode(', ', $names) . '.'
                : "The layout row {$id} has no setting {$name}." . ($names === [] ? '' : ' Its settings: ' . implode(', ', $names) . '.'));
        }

        $this->refuseSharedFields([$name => $edit['value']], $subFields);
        $sentValues = $this->digest->mapFields($subFields, [$name => $edit['value']], FieldInput::paragraph(...));
        $kirbyField = $this->kirbyField($field['name'], $item['steps']);
        $form = $isBlock ? $kirbyField->form($kirbyField->fields($target['type'])) : $kirbyField->attrsForm();
        $form->submit(input: $sentValues);
        FieldInput::refuseDropped($form, $sentValues, $subFields);

        $key = $isBlock ? 'content' : 'attrs';
        $target[$key] = [...($target[$key] ?? []), ...$sentValues];

        return self::replaceAt($value, $item['path'], $target);
    }

    private function insert(array $field, array $value, array $edit, int $number): array
    {
        $place = $this->place($field, $value, $edit);
        $kirbyField = $this->kirbyField($field['name'], $place['steps']);

        if ($place['kind'] === 'layout') {
            $item = $this->newLayoutRow($place['parentField'], $kirbyField, $edit);
            $this->insertedItems[] = ['edit' => $number, 'id' => $item['id'], 'columns' => array_map(fn (array $column) => ['id' => $column['id'], 'blocks' => array_column($column['blocks'], 'id')], $item['columns'])];
        } else {
            $item = $this->newBlock($place['parentField'], $kirbyField, self::string($edit, 'type'), self::content($edit));
            $this->insertedItems[] = ['edit' => $number, 'id' => $item['id']];
        }

        $this->notePlacedAfter($edit, $item['id']);

        return self::insertAt($value, $place['path'], $place['index'], $item);
    }

    private function move(array $field, array $value, string $id, array $edit): array
    {
        $item = $this->locate($field, $value, $id, ['block', 'layout']);
        $movedItem = $item['value'];
        $value = self::removeAt($value, $item['path']);
        $place = $this->place($field, $value, $edit);

        if ($place['kind'] !== $item['kind']) {
            throw new ToolError($item['kind'] === 'layout'
                ? 'A layout row moves only next to another layout row.'
                : 'A block moves only next to another block or `into` a layout column.');
        }

        if ($item['kind'] === 'block' && $this->digest->fieldset($place['parentField'], $movedItem['type']) === null) {
            throw new ToolError("The block {$id} is of the type {$movedItem['type']}, which its new place doesn't take.");
        }

        $this->notePlacedAfter($edit, $id);

        return self::insertAt($value, $place['path'], $place['index'], $movedItem);
    }

    /**
     * Finds where an inserted or moved item goes: `after` or `before` a block
     * or layout row, `into` a layout column, or else at the end of the field.
     * Items inserted or moved `after` the same id keep the order they were
     * sent in.
     *
     * @return array{kind: string, path: list<int|string>, index: int|null, parentField: array, steps: list<array{0: string, 1: string}>}
     */
    private function place(array $field, array $value, array $edit): array
    {
        foreach (['after', 'before'] as $key) {
            if (isset($edit[$key])) {
                $id = self::string($edit, $key);
                $item = $this->locate($field, $value, $key === 'after' ? $this->lastPlacedIds[$id] ?? $id : $id, ['block', 'layout']);
                $index = array_pop($item['path']);

                return [...$item, 'index' => $key === 'after' ? $index + 1 : $index];
            }
        }

        if (isset($edit['into'])) {
            $item = $this->locate($field, $value, self::string($edit, 'into'), ['column']);

            return [...$item, 'kind' => 'block', 'path' => [...$item['path'], 'blocks'], 'index' => null];
        }

        return [
            'kind' => $field['type'] === 'layout' ? 'layout' : 'block',
            'path' => [],
            'index' => null,
            'parentField' => $field,
            'steps' => []
        ];
    }

    private function notePlacedAfter(array $edit, string $id): void
    {
        if (isset($edit['after'])) {
            $this->lastPlacedIds[self::string($edit, 'after')] = $id;
        }
    }

    /**
     * Builds a block as the Panel does for a new one: its fieldset's defaults,
     * then the content sent.
     */
    private function newBlock(array $field, BlocksField $kirbyField, string $type, array $content): array
    {
        $fieldset = $this->digest->listedFieldset($field, $type);

        if ($fieldset === null) {
            throw new ToolError(FieldInput::unknownBlockTypeReason($this->digest, $field, $type));
        }

        self::refuseUnknownNames($content, $fieldset['fields'], "The block type {$type}");
        $this->refuseSharedFields($content, $fieldset['fields']);
        $content = $this->digest->mapFields($fieldset['fields'], $content, FieldInput::paragraph(...));

        $form = $kirbyField->form($kirbyField->fields($type));
        $form->fill(input: $form->defaults());
        $form->submit(input: $content);
        FieldInput::refuseDropped($form, $content, $fieldset['fields']);
        $block = Block::factory(['content' => $form->toFormValues(), 'type' => $type])->toArray();
        $block['content'] = $this->digest->compactValues($fieldset['fields'], $block['content']);

        return $block;
    }

    /**
     * Builds a layout row as the Panel does for a new one.
     */
    private function newLayoutRow(array $field, BlocksField $kirbyField, array $edit): array
    {
        $columns = $edit['columns'] ?? null;
        $layouts = $field['layouts'];

        if (!is_array($columns) || $columns === [] || !array_is_list($columns)) {
            throw new ToolError('A layout row needs `columns`, each with a `width` and optional `blocks`.');
        }

        $widths = array_map(fn (mixed $column) => is_string($column['width'] ?? null) ? $column['width'] : throw new ToolError('Each column needs a `width`, like `1/2`.'), $columns);

        if (!in_array($widths, $layouts, true)) {
            throw new ToolError("{$field['name']} takes these column widths: " . implode(' · ', array_map(fn (array $layout) => implode(', ', $layout), $layouts)) . '.');
        }

        $settings = self::content($edit);
        self::refuseUnknownNames($settings, $field['settings'] ?? [], 'The layout rows');
        $this->refuseSharedFields($settings, $field['settings'] ?? []);
        $settings = $this->digest->mapFields($field['settings'] ?? [], $settings, FieldInput::paragraph(...));

        $form = $kirbyField->attrsForm();
        $form->fill(input: $form->defaults());
        $form->submit(input: $settings);
        FieldInput::refuseDropped($form, $settings, $field['settings'] ?? []);

        return Layout::factory([
            'attrs' => $this->digest->compactValues($field['settings'] ?? [], $form->toFormValues()),
            'columns' => array_map(fn (array $column) => [
                'blocks' => array_map(
                    fn (mixed $block) => is_array($block) ? $this->newBlock($field, $kirbyField, self::string($block, 'type'), self::content($block)) : throw new ToolError('Each block in `blocks` needs a `type` and its `content`.'),
                    is_array($column['blocks'] ?? null) ? $column['blocks'] : []
                ),
                'width' => $column['width']
            ], $columns)
        ])->toArray();
    }

    /**
     * @param list<string> $kinds The kinds of items the edit takes
     * @return array{kind: string, label: string, path: list<int|string>, parentField: array, steps: list<array{0: string, 1: string}>}
     */
    private function locate(array $field, array $value, string $id, array $kinds): array
    {
        foreach ($this->digest->items($field, $value) as $item) {
            if ($item['id'] === $id) {
                if (!in_array($item['kind'], $kinds, true)) {
                    throw new ToolError("{$id} is a {$item['label']}, which this edit doesn't take.");
                }

                return $item;
            }
        }

        throw new ToolError("{$field['name']} has no block, layout row, or layout column with the id {$id}. get_content returns the ids.");
    }

    /**
     * Returns the Kirby field behind a blocks or layout field, or behind one
     * nested in the blocks that `$steps` names.
     *
     * @param list<array{0: string, 1: string}> $steps
     */
    private function kirbyField(string $name, array $steps): BlocksField
    {
        $this->form ??= Fields::for($this->digest->model, $this->digest->language);
        $field = $this->form->field($name);

        foreach ($steps as [$type, $subName]) {
            $field = $field->form($field->fields($type))->field($subName);
        }

        return $field;
    }

    /**
     * Kirby's forms skip a field with `translate: false` outside the default
     * language, so its value would be lost without a word.
     */
    private function refuseSharedFields(array $content, array $fields): void
    {
        if ($this->digest->language->isDefault()) {
            return;
        }

        $content = array_change_key_case($content);

        foreach ($fields as $field) {
            if (!$field['translate'] && array_key_exists($field['name'], $content)) {
                throw new ToolError("{$field['name']} can be changed only in the default language, as in the Panel.");
            }
        }
    }

    private static function refuseUnknownNames(array $content, array $fields, string $subject): void
    {
        $names = array_column($fields, 'name');
        $unknownNames = array_diff(array_map('strtolower', array_keys($content)), $names);

        if ($unknownNames !== []) {
            throw new ToolError("{$subject} has no field " . implode(', ', $unknownNames) . '. Its fields: ' . ($names === [] ? 'none' : implode(', ', $names)) . '.');
        }
    }

    private static function valueAt(array $value, array $path): mixed
    {
        foreach ($path as $key) {
            $value = $value[$key];
        }

        return $value;
    }

    private static function replaceAt(array $value, array $path, mixed $item): array
    {
        $target = &$value;

        foreach ($path as $key) {
            $target = &$target[$key];
        }

        $target = $item;

        return $value;
    }

    private static function insertAt(array $value, array $path, int|null $index, mixed $item): array
    {
        $list = $path === [] ? $value : self::valueAt($value, $path) ?? [];
        array_splice($list, $index ?? count($list), 0, [$item]);

        return $path === [] ? $list : self::replaceAt($value, $path, $list);
    }

    private static function removeAt(array $value, array $path): array
    {
        $index = array_pop($path);
        $list = $path === [] ? $value : self::valueAt($value, $path);
        array_splice($list, $index, 1);

        return $path === [] ? $list : self::replaceAt($value, $path, $list);
    }

    private static function content(array $edit): array
    {
        $content = $edit['content'] ?? [];

        if (!is_array($content) || ($content !== [] && array_is_list($content))) {
            throw new ToolError('`content` must be an object of field values.');
        }

        return $content;
    }

    private static function string(array $edit, string $key, bool $isEmptyAllowed = false): string
    {
        $value = $edit[$key] ?? null;

        if (!is_string($value) || (!$isEmptyAllowed && $value === '')) {
            throw new ToolError("`{$key}` must be " . ($isEmptyAllowed ? 'a string' : 'a non-empty string') . '.');
        }

        return $value;
    }
}
