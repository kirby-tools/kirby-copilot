<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot;

use Kirby\Blueprint\Normalizer;
use Kirby\Cms\App;
use Kirby\Cms\File;
use Kirby\Cms\Language;
use Kirby\Cms\ModelWithContent;
use Kirby\Cms\User;
use Kirby\Data\Json;
use Kirby\Exception\InvalidArgumentException;
use Kirby\Form\Field;
use Kirby\Form\Fields;
use Kirby\Panel\Collector\UsersCollector;
use Kirby\Toolkit\Str;
use Throwable;

/**
 * Digest of a model's fields for an AI that writes their values: the props
 * the Panel form gets in that language, cut down to what a value needs, plus
 * a format hint per field type.
 */
final class FieldDigest
{
    public const REFERENCE_TYPES = ['filepicker', 'pagepicker', 'userpicker'];

    /** Kirby saves the title and slug through their own actions, and a UUID never changes. */
    private const EXCLUDED_FIELD_NAMES = ['title', 'slug', 'uuid'];

    /** Types whose `options` are values to choose from, unlike the link types a `link` field offers. */
    public const CHOICE_TYPES = ['select', 'radio', 'toggles', 'checkboxes', 'multiselect', 'tags', 'color'];

    /** The link types the hint for `link` names. */
    private const DEFAULT_LINK_TYPES = ['url', 'page', 'file', 'email', 'tel', 'anchor'];

    private const CONSTRAINT_PROPS = ['min', 'max', 'minlength', 'maxlength'];

    private const USER_OPTION_LIMIT = 50;

    /** Plugin types with a format of their own, although their class extends a core field. */
    private const PLUGIN_CORE_TYPES = ['markdown'];

    private static array|null $hints = null;

    /** @var array<class-string, string>|null */
    private static array|null $coreTypesByClass = null;

    /** @var array<string, array> */
    private array $fieldsets = [];

    /** @var array<string, array> */
    private array $hiddenFieldsets = [];

    private bool $isInHiddenFieldset = false;

    /** @var list<string> */
    private readonly array $excludedBlocks;

    private function __construct(
        private readonly ModelWithContent $model
    ) {
        $excludedBlocks = App::instance()->option('johannschopplich.copilot.excludedBlocks');
        $this->excludedBlocks = is_array($excludedBlocks) ? $excludedBlocks : [];
    }

    /**
     * Each blocks and layout field names its fieldsets by key, and
     * `fieldsets` describes each once. A fieldset type that two fields
     * define differently gets a suffixed key, like `text-2`. The types in
     * the `excludedBlocks` option and those their blueprint keeps from agents
     * are hidden, as are the types nested in them: a field names them in
     * `hiddenFieldsets`, and `hiddenFieldsets` describes them, for the blocks
     * the content already holds.
     *
     * Nested fields follow Kirby's current language, as in `Fields::for()`,
     * so a caller digesting another language sets it as current first.
     *
     * `unhinted` names the fields that hold a value but whose type, such as
     * a plugin's, has no hint, so an AI can't write them. A field its
     * blueprint keeps from agents is in neither list.
     *
     * `info` holds the texts of the info fields of all tabs; nested info
     * stays with its fieldset or field.
     *
     * @return array{fields: list<array>, info: list<array{label?: string, text: string, when?: array}>, fieldsets: array<string, array>, hiddenFieldsets: array<string, array>, unhinted: list<array{name: string, type: string, label: string|null}>}
     */
    public static function for(ModelWithContent $model, Language|string|null $language = null): array
    {
        $props = array_diff_key(Fields::for($model, $language)->toProps(), array_flip(self::EXCLUDED_FIELD_NAMES));
        $props = CopilotOptions::merge($props, $model->blueprint()->fields());
        $digest = new self($model);
        $fields = $digest->digestFields($props);
        $digestedNames = array_column($fields, 'name');
        $unhintedFields = [];

        foreach ($props as $name => $fieldProps) {
            if (self::isReadableField($fieldProps) && !in_array($name, $digestedNames, true)) {
                $unhintedFields[] = ['name' => $name, 'type' => self::coreType($fieldProps['type']), 'label' => $fieldProps['label'] ?? null];
            }
        }

        return [
            'fields' => $fields,
            'info' => self::infoOf($props),
            'fieldsets' => $digest->fieldsets,
            'hiddenFieldsets' => $digest->hiddenFieldsets,
            'unhinted' => $unhintedFields
        ];
    }

    /**
     * @return array<string, string>
     */
    public static function hints(): array
    {
        return self::$hints ??= Json::read(dirname(__DIR__, 2) . '/field-hints.json');
    }

    /**
     * Resolves a field type to the core type Copilot writes its value as.
     */
    public static function coreType(string $type): string
    {
        foreach (App::instance()->plugins() as $plugin) {
            $mappedType = $plugin->extends()['johannschopplich.copilot']['fieldTypes'][$type] ?? null;

            if (is_string($mappedType)) {
                return Normalizer::$fieldAliases[$mappedType] ?? $mappedType;
            }
        }

        $type = Normalizer::$fieldAliases[$type] ?? $type;
        self::$coreTypesByClass ??= array_flip(App::instance()->core()->fields());

        if (in_array($type, self::PLUGIN_CORE_TYPES, true) || in_array($type, self::$coreTypesByClass, true)) {
            return $type;
        }

        try {
            $fieldClass = Field::resolve($type);
        } catch (InvalidArgumentException) {
            return $type;
        }

        for ($ancestor = $fieldClass; $ancestor !== false; $ancestor = get_parent_class($ancestor)) {
            if (isset(self::$coreTypesByClass[$ancestor])) {
                return self::$coreTypesByClass[$ancestor];
            }
        }

        return $type;
    }

    /**
     * Returns the field's placeholder unless it is the one Kirby fills in
     * for the field type, like a select's `—`, which says nothing about the
     * site.
     */
    public static function placeholder(array $props): string|null
    {
        $placeholder = $props['placeholder'] ?? null;

        if ($placeholder === null || !isset(Field::$types[$props['type']])) {
            return $placeholder;
        }

        try {
            $field = new (Field::resolve($props['type']))(name: $props['name'] ?? $props['type']);
            $isDefault = method_exists($field, 'placeholder') && $field->placeholder() === $placeholder;
        } catch (Throwable) {
            // A plugin's field may need more than a name to be built.
            return $placeholder;
        }

        return $isDefault ? null : $placeholder;
    }

    public static function isTextless(array $field): bool
    {
        $types = [...self::REFERENCE_TYPES, ...self::CHOICE_TYPES];

        return in_array($field['type'], $types, true) ||
            ($field['type'] === 'entries' && in_array($field['field']['type'] ?? null, $types, true));
    }

    private function digestFields(array $fields): array
    {
        $digest = [];

        foreach ($fields as $name => $props) {
            $field = $this->digestField($name, $props);

            if ($field !== null) {
                $digest[] = $field;
            }
        }

        return $digest;
    }

    private function digestField(string $name, array $props): array|null
    {
        if (!self::isReadableField($props)) {
            return null;
        }

        $type = self::coreType($props['type']);
        $hint = self::hint($type, $props);

        if ($hint === null) {
            return null;
        }

        $field = [
            'name' => $name,
            'type' => $type,
            'label' => $props['label'] ?? null,
            'help' => isset($props['help']) ? trim(Str::unhtml((string)$props['help'])) : null,
            'instructions' => CopilotOptions::instructions($props['copilot'] ?? null, $this->model),
            'required' => $props['required'] ?? false,
            'translate' => $props['translate'] ?? true,
            'disabled' => $props['disabled'] ?? false,
            'when' => self::when($props),
            'hint' => $hint,
            'placeholder' => self::placeholder($props),
            'before' => $props['before'] ?? null,
            'after' => $props['after'] ?? null,
            'pattern' => $type === 'text' ? $props['pattern'] ?? null : null
        ];

        if (in_array($type, self::CHOICE_TYPES, true) && ($props['options'] ?? []) !== []) {
            $field['options'] = array_map(
                fn (array $option) => ['value' => $option['value'], 'text' => html_entity_decode((string)($option['text'] ?? $option['value']), ENT_QUOTES | ENT_HTML5, 'UTF-8')],
                $props['options']
            );
        }

        if ($type === 'link' && array_diff(self::DEFAULT_LINK_TYPES, $props['options'] ?? self::DEFAULT_LINK_TYPES) !== []) {
            $field['linkTypes'] = $props['options'];
        }

        foreach (self::CONSTRAINT_PROPS as $constraint) {
            $field[$constraint] = $props[$constraint] ?? null;
        }

        // Kirby stores what the Panel's editor would refuse, so the field
        // names the marks and nodes its blueprint narrows to.
        if (in_array($type, ['writer', 'list'], true)) {
            foreach (['marks', 'nodes', 'headings'] as $prop) {
                $value = $props[$prop] ?? null;

                if ($value === false || (is_array($value) && $value !== range(1, 6))) {
                    $field[$prop] = $value;
                }
            }
        }

        if ($type === 'writer' && ($props['inline'] ?? false) === true) {
            $field['inline'] = true;
        }

        if (in_array($type, ['pagepicker', 'filepicker'], true)) {
            $field['query'] = $props['query'] ?? null;
        }

        if ($type === 'userpicker') {
            $field['options'] = $this->userOptions($props['query'] ?? null);
        }

        if (in_array($type, self::REFERENCE_TYPES, true) && ($props['multiple'] ?? true) === false) {
            $field['max'] = 1;
        }

        // Kirby names and labels the entry field `0`.
        if ($type === 'entries') {
            $entryField = $this->digestField('entry', $props['field']);
            unset($entryField['name'], $entryField['label']);
            $field['field'] = $entryField;
        }

        if (in_array($type, ['structure', 'object'], true)) {
            $field['fields'] = $this->digestFields($props['fields'] ?? []);
            $field['info'] = self::infoOf($props['fields'] ?? []) ?: null;
        }

        if (in_array($type, ['blocks', 'layout'], true)) {
            [$field['fieldsets'], $hiddenFieldsets] = $this->digestFieldsets($props['fieldsets'] ?? []);
            $field['hiddenFieldsets'] = $hiddenFieldsets ?: null;
        }

        if ($type === 'layout') {
            $field['layouts'] = $props['layouts'];

            if (isset($props['settings'])) {
                $settings = self::mergeTabFields($props['settings']['tabs'] ?? []);
                $field['settings'] = $this->digestFields($settings);
                $field['info'] = self::infoOf($settings) ?: null;
            }
        }

        return array_filter($field, fn ($value) => $value !== null);
    }

    /**
     * Lists the users the Panel's user picker offers, which no other tool
     * names, collected as its dialog collects them.
     */
    private function userOptions(string|null $query): array
    {
        $users = (new UsersCollector(
            limit: self::USER_OPTION_LIMIT,
            // The collector queries a site, page or user, so a file hands over its parent.
            parent: $this->model instanceof File ? $this->model->parent() : $this->model,
            query: $query ?? ($this->model instanceof User ? 'user.siblings' : 'kirby.users'),
            sortBy: 'username asc'
        ))->models(paginated: true);

        return $users->values(fn (User $user) => ['value' => $user->uuid()?->toString() ?? $user->id(), 'text' => $user->username()]);
    }

    /**
     * @return array{0: list<string>, 1: list<string>} The keys of the fieldsets in `$this->fieldsets`, then of those in `$this->hiddenFieldsets`
     */
    private function digestFieldsets(array $fieldsets): array
    {
        $keys = [];
        $hiddenKeys = [];
        $isParentHidden = $this->isInHiddenFieldset;

        foreach ($fieldsets as $type => $fieldset) {
            $isHidden = $isParentHidden || in_array($type, $this->excludedBlocks, true) || CopilotOptions::isWithheldFromAgents($fieldset['copilot'] ?? null);
            $this->isInHiddenFieldset = $isHidden;
            $fields = self::mergeTabFields($fieldset['tabs'] ?? []);
            $digest = array_filter([
                'type' => $type,
                'name' => $fieldset['name'],
                'description' => $fieldset['description'] ?? null,
                'instructions' => CopilotOptions::instructions($fieldset['copilot'] ?? null, $this->model),
                'fields' => $this->digestFields($fields),
                'info' => self::infoOf($fields) ?: null
            ], fn (mixed $value) => $value !== null);

            if ($isHidden) {
                $hiddenKeys[] = self::addFieldset($this->hiddenFieldsets, $digest);
            } else {
                $keys[] = self::addFieldset($this->fieldsets, $digest);
            }
        }

        $this->isInHiddenFieldset = $isParentHidden;

        return [$keys, $hiddenKeys];
    }

    /**
     * @param array<string, array> $fieldsets
     */
    private static function addFieldset(array &$fieldsets, array $fieldset): string
    {
        $key = $fieldset['type'];
        $suffix = 1;

        while (isset($fieldsets[$key]) && $fieldsets[$key] !== $fieldset) {
            $key = $fieldset['type'] . '-' . ++$suffix;
        }

        $fieldsets[$key] = $fieldset;

        return $key;
    }

    private static function mergeTabFields(array $tabs): array
    {
        return array_merge(...array_values(array_map(
            fn (array $tab) => $tab['fields'] ?? [],
            $tabs
        )));
    }

    /**
     * @param array<string, array> $fields Props of fields, as the Panel form gets them
     */
    private static function infoOf(array $fields): array
    {
        $info = [];

        foreach ($fields as $props) {
            // Kirby replaces a field it can't build with the info field `Blueprint::fieldError()` returns.
            $isError = ($props['theme'] ?? null) === 'negative' && ($props['label'] ?? null) === 'Error';

            if ($props['type'] === 'info' && !$isError && !CopilotOptions::isWithheldFromAgents($props['copilot'] ?? null)) {
                $info[] = self::infoEntry($props);
            }
        }

        return array_values(array_filter($info));
    }

    private static function infoEntry(array $props): array|null
    {
        $text = trim(Str::unhtml((string)($props['text'] ?? '')));

        return $text === '' ? null : array_filter([
            'label' => $props['label'] ?? null,
            'text' => $text,
            'when' => self::when($props)
        ], fn (mixed $value) => $value !== null);
    }

    /**
     * Kirby matches `when` against field names case-insensitively, and digest
     * names are lowercase.
     */
    private static function when(array $props): array|null
    {
        return isset($props['when']) ? array_change_key_case($props['when']) : null;
    }

    private static function isReadableField(array $props): bool
    {
        return ($props['saveable'] ?? false) === true && ($props['hidden'] ?? false) !== true && !CopilotOptions::isWithheldFromAgents($props['copilot'] ?? null);
    }

    private static function hint(string $type, array $props): string|null
    {
        $key = match ($type) {
            'writer' => ($props['inline'] ?? false) === true ? 'inlineWriter' : 'writer',
            'range' => 'number',
            'select', 'radio', 'toggles' => self::hasPredefinedOptions($props) ? 'predefinedSingleSelection' : 'singleSelection',
            'checkboxes', 'multiselect', 'tags' => match (true) {
                !self::hasPredefinedOptions($props) => 'multipleSelection',
                ($props['accept'] ?? 'options') === 'all' => 'openMultipleSelection',
                default => 'predefinedMultipleSelection'
            },
            'date' => ($props['time'] ?? false) === false ? 'date' : 'dateWithTime',
            'color' => ($props['format'] ?? 'hex') . 'Color',
            default => $type
        };

        return self::hints()[$key] ?? null;
    }

    private static function hasPredefinedOptions(array $props): bool
    {
        foreach ($props['options'] ?? [] as $option) {
            $value = $option['value'] ?? null;

            // An unquoted number in the blueprint stays a number.
            if ($value !== null && (string)$value !== '') {
                return true;
            }
        }

        return false;
    }
}
