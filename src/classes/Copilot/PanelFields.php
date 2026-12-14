<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot;

use Kirby\Cms\ModelWithContent;
use Kirby\Form\Fields;
use Kirby\Form\Form;
use Kirby\Toolkit\Str;

final class PanelFields
{
    public static function forModel(ModelWithContent $model): array
    {
        // TODO: Drop K4 compat in v4 – remove the `Form` path once Kirby 5 is the floor.
        // Kirby 5 disables a field that is not translatable in the content
        // language only in its props, Kirby 4 already in the form.
        if (method_exists(Fields::class, 'toProps')) {
            return Fields::for($model)->toProps();
        }

        $form = new Form([
            'fields' => $model->blueprint()->fields(),
            'values' => $model->content()->toArray(),
            'model' => $model,
            'strict' => true
        ]);

        return array_map(
            fn (array $props) => array_diff_key($props, ['value' => true]),
            $form->fields()->toArray()
        );
    }

    public static function normalize(array $fields): array
    {
        foreach ($fields as &$field) {
            if (isset($field['type'], $field['placeholder'])) {
                $field['placeholder'] = FieldDigest::placeholder($field);
            }

            if (isset($field['type'])) {
                $field['type'] = FieldDigest::coreType($field['type']);
            }

            if (isset($field['help'])) {
                $field['help'] = trim(Str::unhtml((string)$field['help']));
            }

            if (isset($field['fields']) && is_array($field['fields'])) {
                $field['fields'] = self::normalize($field['fields']);
            }

            foreach (is_array($field['fieldsets'] ?? null) ? $field['fieldsets'] : [] as $type => $fieldset) {
                foreach (is_array($fieldset['tabs'] ?? null) ? $fieldset['tabs'] : [] as $tab => $props) {
                    if (is_array($props['fields'] ?? null)) {
                        $field['fieldsets'][$type]['tabs'][$tab]['fields'] = self::normalize($props['fields']);
                    }
                }
            }
        }

        return $fields;
    }
}
