<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\Agents\Tools;

use JohannSchopplich\Copilot\Agents\ToolError;
use Kirby\Cms\Blocks;
use Kirby\Cms\File;
use Kirby\Cms\Language;
use Kirby\Cms\Page;
use Kirby\Cms\Site;
use Kirby\Data\Data;
use Kirby\Data\Json;
use Kirby\Form\Field\EntriesField;
use Kirby\Form\Fields;
use Kirby\Form\Form;

final class FieldInput
{
    private const SHARED_FIELD_REASON = 'The field has one value for all languages. Write it in the default language.';

    /** Validations of a value outside the field's options. */
    private const OPTION_VALIDATIONS = ['accepted', 'option', 'options'];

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
        $ignored = [];

        foreach ($input as $name => $value) {
            $name = strtolower((string)$name);
            $field = $digest->fields[$name] ?? null;
            $blueprintField = $model->blueprint()->field($name);

            $reason = match (true) {
                $name === 'title' => self::titleIgnoreReason($model, $value),
                $name === 'slug' => 'The slug isn\'t a field. change_slug changes it.',
                $field === null && ($blueprintField['copilot'] ?? null) === false => 'The blueprint keeps the field from agents; tell the user to edit it in the Panel.',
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
                $ignored[] = ['name' => $name, 'reason' => $reason];
            }
        }

        return [$values, $ignored];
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
     * @param array<string, mixed> $sent
     * @param list<array> $digestFields The digest fields of the form
     */
    public static function refuseDropped(Fields|Form $form, array $sent, array $digestFields): void
    {
        $sent = array_change_key_case($sent);
        $reasons = [];

        foreach ($digestFields as $digestField) {
            $name = $digestField['name'];

            if (!array_key_exists($name, $sent)) {
                continue;
            }

            $field = $form->field($name);
            $keptValue = $field->toFormValue();
            $isDropped = ($field->isEmptyValue($keptValue) && !$field->isEmptyValue($sent[$name])) ||
                (is_array($sent[$name]) && is_array($keptValue) && count($keptValue) < count($sent[$name])) ||
                self::hasOptionError($field->errors()) ||
                ($field instanceof EntriesField && self::hasEntryOutsideOptions($field, $keptValue));

            if ($isDropped) {
                $options = $digestField['options'] ?? $digestField['field']['options'] ?? null;
                $reasons[] = "{$name} doesn't take " . Json::encode($sent[$name]) . '.'
                    . ($options !== null ? ' Its options: ' . implode(', ', array_column($options, 'value')) . '.' : '');
            }
        }

        if ($reasons !== []) {
            throw new ToolError("Nothing was written, since Kirby would drop values its fields don't take: " . implode(' ', $reasons));
        }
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
