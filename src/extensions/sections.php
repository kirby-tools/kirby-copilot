<?php

use JohannSchopplich\Copilot\PanelFields;
use JohannSchopplich\KirbyTools\QueryResolver;
use Kirby\Toolkit\I18n;

return [
    'copilot' => [
        'props' => [
            'label' => fn ($label = null) => I18n::translate($label, $label),
            'field' => fn ($field = null) => $field,
            'userPrompt' => fn ($userPrompt = null) => is_string($userPrompt) ? trim($userPrompt) : $userPrompt,
            'systemPrompt' => fn ($systemPrompt = null) => is_string($systemPrompt) ? trim($systemPrompt) : $systemPrompt,
            'storage' => fn ($storage = true) => $storage !== false,
            'editable' => fn ($editable = true) => $editable,
            'files' => fn ($files = null) => $files ?? true,
            'icon' => fn ($icon = null) => is_string($icon) ? $icon : 'sparkling',
            'theme' => fn ($theme = null) => is_string($theme) ? $theme : null,
            'size' => fn ($size = null) => is_string($size) ? $size : null,
            'logLevel' => fn ($logLevel = null) => in_array($logLevel, ['error', 'warn', 'info', 'debug'], true) ? $logLevel : null,
            'open' => fn ($open = false) => $open !== false,
            'help' => fn ($help = null) => I18n::translate($help, $help)
        ],
        'computed' => [
            'userPrompt' => function () {
                return $this->tryResolveQuery($this->userPrompt);
            },
            'systemPrompt' => function () {
                return $this->tryResolveQuery($this->systemPrompt);
            },
            'field' => function () {
                if (!$this->field) {
                    return null;
                }

                $name = strtolower($this->field);
                $props = PanelFields::forModel($this->model())[$name] ?? null;

                return $props === null ? $this->field : PanelFields::normalize([$name => $props])[$name];
            },
            'isFieldTranslatable' => function () {
                // TODO: Drop K4 compat in v4 – use `Blueprint::field()` once Kirby 5 is the floor; Kirby 4 matches the case.
                $fields = array_change_key_case($this->model()->blueprint()->fields());
                $props = $fields[strtolower($this->props['field'] ?? '')] ?? null;

                return ($props['translate'] ?? true) !== false || $this->kirby()->language()?->isDefault() !== false;
            },
            'modelFile' => function () {
                /** @var \Kirby\Cms\File */
                $model = $this->model();

                if ($model::CLASS_ALIAS !== 'file') {
                    return null;
                }

                if ($this->files !== 'auto') {
                    return null;
                }

                $mime = $model->mime();
                $url = $model->url();

                // Ensure the image context is supported by creating a thumbnail.
                if (str_starts_with($mime, 'image/')) {
                    $targetSize = 2048;
                    /** @var \Kirby\Cms\FileVersion|\Kirby\Cms\File|\Kirby\Filesystem\Asset */
                    $thumb = null;
                    $width = $model->width();
                    $height = $model->height();
                    $defaultOptions = [
                        'format' => 'jpg',
                        'quality' => 60
                    ];

                    if ($width > $targetSize || $height > $targetSize) {
                        if ($width > $height) {
                            $thumb = $model->thumb(array_merge($defaultOptions, ['width' => $targetSize]));
                        } else {
                            $thumb = $model->thumb(array_merge($defaultOptions, ['height' => $targetSize]));
                        }
                    } else {
                        $thumb = $model->thumb($defaultOptions);
                    }

                    $mime = $thumb->mime();
                    $url = $thumb->url();
                }

                return [
                    'mime' => $mime,
                    'url' => $url
                ];
            },
            'help' => function () {
                return $this->help ? $this->kirby()->kirbytext($this->model()->toSafeString($this->help)) : null;
            }
        ],
        'methods' => [
            'tryResolveQuery' => function ($value) {
                return QueryResolver::resolve($this->model(), $value);
            }
        ]
    ]
];
