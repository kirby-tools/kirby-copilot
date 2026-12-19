<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\Agents\Tools;

use JohannSchopplich\Copilot\Agents\ToolError;
use JohannSchopplich\Copilot\CopilotOptions;
use Kirby\Cms\Blocks;
use Kirby\Cms\File;
use Kirby\Cms\Language;
use Kirby\Cms\Page;
use Kirby\Cms\Site;
use Kirby\Data\Data;
use Kirby\Data\Json;
use Kirby\Form\Field;
use Kirby\Form\Field\BlocksField;
use Kirby\Form\Field\EntriesField;
use Kirby\Form\Field\LayoutField;
use Kirby\Form\Field\ObjectField;
use Kirby\Form\Field\StructureField;
use Kirby\Form\Fields;
use Kirby\Form\Form;
use Throwable;

final class FieldInput
{
    private const SHARED_FIELD_REASON = 'The field has one value for all languages. Write it in the default language.';

    /** Validations of a value outside the field's options. */
    private const OPTION_VALIDATIONS = ['accepted', 'option', 'options'];

    private const DROP_REFUSAL = "Nothing was written, since Kirby would drop values its fields don't take: ";

    public const UPDATE_REFUSAL = "The account may not change this content – its role or the blueprint's options don't allow it.";

    /**
     * Keeps the values of fields an agent may write and names the others
     * with the reason. Kirby itself would store unknown keys, a disabled
     * field's value, and a title the role may not change. Refuses new
     * blocks of a type their field doesn't take.
     *
     * @return array{0: array<string, mixed>, 1: list<array{name: string, reason: string}>}
     */
    public static function split(ContentDigest $digest, array $input): array
    {
        $model = $digest->model;
        $language = $digest->language;
        $values = [];
        $ignoredFields = [];

        foreach ($input as $name => $value) {
            $name = strtolower((string)$name);
            $field = $digest->fields[$name] ?? null;
            $blueprintField = $model->blueprint()->field($name);

            $reason = match (true) {
                $name === 'title' => self::titleIgnoreReason($model, $value),
                $name === 'slug' => 'The slug isn\'t a field. change_slug changes it.',
                $field === null && CopilotOptions::isWithheldFromAgents($blueprintField['copilot'] ?? null) => 'The blueprint keeps the field from agents; tell the user to edit it in the Panel.',
                $field === null && $blueprintField !== null => "Agents can't write fields of the type {$blueprintField['type']}; tell the user to edit it in the Panel.",
                $field === null => 'There is no such field. get_content lists the fields.',
                !$field['translate'] && !$language->isDefault() => self::SHARED_FIELD_REASON,
                $field['disabled'] => 'The field is disabled.',
                default => null
            };

            if ($reason === null) {
                if (in_array($field['type'] ?? null, ['blocks', 'layout'], true)) {
                    self::refuseUnknownBlocks($digest, $field, $value);
                }

                $values[$name] = $value;
            } else {
                $ignoredFields[] = ['name' => $name, 'reason' => $reason];
            }
        }

        return [$values, $ignoredFields];
    }

    /**
     * Wraps plain text sent for a writer field that isn't `inline` in
     * paragraphs, one per blank-line-separated part, as the Panel's editor
     * does, since Kirby stores the text as sent and the site would print it
     * without them. A `ContentDigest` map.
     */
    public static function paragraph(array $field, mixed $value): mixed
    {
        $isPlain = is_string($value) && trim($value) !== '' && preg_match('/^\s*<(p|h[1-6]|ul|ol|blockquote|hr)[\s>\/]/i', $value) !== 1;

        return $field['type'] === 'writer' && !($field['inline'] ?? false) && $isPlain ? '<p>' . implode('</p><p>', preg_split('/\R\s*\R/', trim($value))) . '</p>' : $value;
    }

    public static function unknownBlockTypeReason(ContentDigest $digest, array $field, string $type): string
    {
        $types = array_map(fn (string $key) => $digest->fieldsets[$key]['type'], $field['fieldsets'] ?? []);

        return "{$field['name']} takes no block of the type {$type}." . ($types === [] ? '' : ' Its types: ' . implode(', ', $types) . '.');
    }

    /**
     * Refuses values Kirby would empty or cut short on saving, which the
     * field would lose without the agent noticing, and options the field
     * doesn't have, which Kirby keeps but reports as invalid.
     *
     * @param array<string, mixed> $sentValues
     * @param list<array> $digestFields The digest fields of the form
     */
    public static function refuseDropped(Fields|Form $form, array $sentValues, array $digestFields): void
    {
        $sentValues = array_change_key_case($sentValues);
        $reasons = [];

        foreach ($digestFields as $digestField) {
            $name = $digestField['name'];

            if (!array_key_exists($name, $sentValues)) {
                continue;
            }

            $field = $form->field($name);
            $keptValue = $field->toFormValue();
            $isDropped = ($field->isEmptyValue($keptValue) && !$field->isEmptyValue($sentValues[$name])) ||
                (is_array($sentValues[$name]) && is_array($keptValue) && count($keptValue) < count($sentValues[$name])) ||
                self::hasOptionError($field->errors()) ||
                ($field instanceof EntriesField && self::hasEntryOutsideOptions($field, $keptValue));

            if ($isDropped) {
                $reasons[] = self::dropReason($name, $sentValues[$name], $digestField);
            }
        }

        if ($reasons !== []) {
            throw new ToolError(self::DROP_REFUSAL . implode(' ', $reasons));
        }
    }

    /**
     * Refuses an option that a field inside a block, a layout row, a
     * structure row, or an object doesn't have. Kirby keeps such a value and
     * reports it only as an error of the whole field. A value the content
     * already holds in such a field stays, so content written for an earlier
     * blueprint can still be edited.
     *
     * @param array<string, mixed> $sentValues
     * @param array<string, mixed> $storedValues The form values before the write
     */
    public static function refuseUnknownOptions(ContentDigest $digest, Fields $fields, array $sentValues, array $storedValues = []): void
    {
        $reasons = [];

        foreach (array_keys($sentValues) as $name) {
            $field = $digest->fields[$name] ?? null;

            if ($field !== null) {
                $kirbyField = $fields->field($name);
                $storedReasons = self::optionReasons($digest, $field, $kirbyField, $storedValues[$name] ?? null, $name);
                $sentReasons = self::optionReasons($digest, $field, $kirbyField, $kirbyField->toFormValue(), $name);
                $reasons = [...$reasons, ...array_values(array_diff_key($sentReasons, $storedReasons))];
            }
        }

        if ($reasons !== []) {
            throw new ToolError(self::DROP_REFUSAL . implode(' ', $reasons));
        }
    }

    /**
     * @return array<string, string> The reasons, by the field and the value each is about
     */
    private static function optionReasons(ContentDigest $digest, array $field, Field $kirbyField, mixed $value, string $place): array
    {
        if (!is_array($value)) {
            return [];
        }

        return match (true) {
            $kirbyField instanceof LayoutField => self::layoutOptionReasons($digest, $field, $kirbyField, $value, $place),
            $kirbyField instanceof BlocksField => self::blockOptionReasons($digest, $field, $kirbyField, $value, $place),
            $kirbyField instanceof StructureField => self::rowOptionReasons($digest, $field, $kirbyField, $value, $place),
            $kirbyField instanceof ObjectField => self::formOptionReasons($digest, $field['fields'] ?? [], $kirbyField->form(), $value, $place, $field['name']),
            default => []
        };
    }

    private static function layoutOptionReasons(ContentDigest $digest, array $field, LayoutField $kirbyField, array $rows, string $place): array
    {
        $reasons = [];
        $attrsForm = $kirbyField->attrsForm();

        foreach (array_values($rows) as $index => $row) {
            $rowPlace = 'layout row ' . ($index + 1) . " of {$place}";
            $reasons += self::formOptionReasons($digest, $field['settings'] ?? [], $attrsForm, $row['attrs'] ?? null, $rowPlace, "{$field['name']}.attrs");

            foreach (array_values(is_array($row['columns'] ?? null) ? $row['columns'] : []) as $columnIndex => $column) {
                $reasons += self::blockOptionReasons($digest, $field, $kirbyField, is_array($column['blocks'] ?? null) ? $column['blocks'] : [], 'column ' . ($columnIndex + 1) . " in {$rowPlace}");
            }
        }

        return $reasons;
    }

    private static function rowOptionReasons(ContentDigest $digest, array $field, StructureField $kirbyField, array $rows, string $place): array
    {
        $reasons = [];

        foreach (array_values($rows) as $index => $row) {
            $reasons += self::formOptionReasons($digest, $field['fields'] ?? [], $kirbyField->form(), $row, 'row ' . ($index + 1) . " of {$place}", $field['name']);
        }

        return $reasons;
    }

    private static function blockOptionReasons(ContentDigest $digest, array $field, BlocksField $kirbyField, array $blocks, string $place): array
    {
        $reasons = [];
        $forms = [];

        foreach (array_values($blocks) as $index => $block) {
            $type = is_array($block) ? $block['type'] ?? null : null;
            $fieldset = $digest->fieldset($field, $type);

            if ($fieldset === null) {
                continue;
            }

            try {
                $forms[$type] ??= $kirbyField->form($kirbyField->fields($type));
            } catch (Throwable) {
                continue;
            }

            $reasons += self::formOptionReasons($digest, $fieldset['fields'], $forms[$type], $block['content'] ?? null, 'block ' . ($index + 1) . " of {$place}", "{$field['name']}.{$type}");
        }

        return $reasons;
    }

    private static function formOptionReasons(ContentDigest $digest, array $digestFields, Form $form, mixed $content, string $place, string $scope): array
    {
        if (!is_array($content)) {
            return [];
        }

        $content = array_change_key_case($content);
        $form->reset()->fill($content);
        $reasons = [];

        foreach ($digestFields as $digestField) {
            $name = $digestField['name'];

            if (!array_key_exists($name, $content)) {
                continue;
            }

            $kirbyField = $form->field($name);
            $value = $kirbyField->toFormValue();

            if (self::hasOptionError($kirbyField->errors()) || ($kirbyField instanceof EntriesField && self::hasEntryOutsideOptions($kirbyField, $value))) {
                foreach (self::valuesOutsideOptions($content[$name], $digestField) as $outsideValue) {
                    $reasons["{$scope}.{$name}=" . Json::encode($outsideValue)] ??= self::dropReason("{$name} in {$place}", $outsideValue, $digestField);
                }
            }

            $reasons += self::optionReasons($digest, $digestField, $kirbyField, $value, "{$name} in {$place}");
        }

        return $reasons;
    }

    /**
     * @return list<mixed> Each entry of a list that the field's options don't hold, else the value whole
     */
    private static function valuesOutsideOptions(mixed $sentValue, array $digestField): array
    {
        $options = self::optionValues($digestField);

        if ($options === null || !is_array($sentValue) || !array_is_list($sentValue)) {
            return [$sentValue];
        }

        return array_values(array_filter($sentValue, fn (mixed $entry) => !is_scalar($entry) || !in_array((string)$entry, $options, true))) ?: [$sentValue];
    }

    private static function dropReason(string $subject, mixed $sentValue, array $digestField): string
    {
        $options = self::optionValues($digestField);

        return "{$subject} doesn't take " . Json::encode($sentValue) . '.'
            . ($options !== null ? ' Its options: ' . implode(', ', $options) . '.' : '');
    }

    /**
     * @return list<string>|null
     */
    private static function optionValues(array $digestField): array|null
    {
        $options = $digestField['options'] ?? $digestField['field']['options'] ?? null;

        return $options === null ? null : array_map(strval(...), array_column($options, 'value'));
    }

    /**
     * Kirby reports an entry outside the entry field's options only as an
     * error in its row.
     */
    private static function hasEntryOutsideOptions(EntriesField $field, array $entries): bool
    {
        $form = $field->form();

        foreach ($entries as $entry) {
            if (self::hasOptionError($form->reset()->submit(input: [$entry])->fields()->first()->errors())) {
                return true;
            }
        }

        return false;
    }

    private static function hasOptionError(array $errors): bool
    {
        return array_intersect_key($errors, array_flip(self::OPTION_VALIDATIONS)) !== [];
    }

    /**
     * Lists the validation errors of the filled fields, which saving ignores
     * and making content public doesn't. A field with one value for all
     * languages is left out in another language, whose publishing checks
     * the default language's value.
     *
     * @return list<array{field: string, message: string}>
     */
    public static function warnings(Fields $fields, Language $language): array
    {
        $warnings = [];

        foreach ($fields->errors() as $name => $error) {
            if (!$fields->field($name)->isTranslatable($language)) {
                continue;
            }

            foreach ($error['message'] as $message) {
                $warnings[] = ['field' => $name, 'message' => $message];
            }
        }

        return $warnings;
    }

    public static function describeErrors(array $errors): string
    {
        $messages = [];

        foreach ($errors as $name => $error) {
            $messages[] = $name . ': ' . implode(' ', $error['message']);
        }

        return implode('; ', $messages);
    }

    /**
     * Kirby stores a block of a type its field doesn't take, and the site
     * renders it as nothing. A stored block of a type the blueprint has since
     * dropped stays, as in the Panel.
     */
    private static function refuseUnknownBlocks(ContentDigest $digest, array $field, mixed $value): void
    {
        $items = match (true) {
            !is_string($value) => $value,
            $field['type'] === 'blocks' => Blocks::parse($value),
            default => Data::decode($value, type: 'json', fail: false)
        };
        $storedValue = $digest->values([$field])[$field['name']];
        $storedTypes = [];

        foreach (is_array($storedValue) ? $digest->items($field, $storedValue) : [] as $item) {
            if ($item['kind'] === 'block' && is_string($item['id'])) {
                $storedTypes[$item['id']] = $item['value']['type'] ?? null;
            }
        }

        foreach (is_array($items) ? $digest->items($field, $items) : [] as $item) {
            if ($item['kind'] !== 'block') {
                continue;
            }

            $type = $item['value']['type'] ?? null;
            $parentField = $item['parentField'];

            if (!is_string($type)) {
                throw new ToolError("Each block in {$parentField['name']} needs a `type` and its `content`, as get_content returns them.");
            }

            if ($digest->listedFieldset($parentField, $type) === null && (!is_string($item['id']) || ($storedTypes[$item['id']] ?? null) !== $type)) {
                throw new ToolError(self::unknownBlockTypeReason($digest, $parentField, $type));
            }
        }
    }

    /**
     * Only a role that may change the title writes it, since publishing the
     * changes publishes it too.
     */
    private static function titleIgnoreReason(Site|Page|File $model, mixed $title): string|null
    {
        return match (true) {
            $model instanceof File => 'Files have no title.',
            !is_string($title) || trim($title) === '' => 'The title can\'t be empty.',
            $model->guards()->isAvailable('changeTitle') !== true => 'The account may not change the title.',
            default => null
        };
    }
}
