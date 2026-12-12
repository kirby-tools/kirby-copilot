<?php

use JohannSchopplich\Copilot\Agents\Agents;
use JohannSchopplich\Copilot\Agents\AgentWrites;
use JohannSchopplich\Copilot\Agents\Consent;
use JohannSchopplich\Copilot\Agents\McpGuard;
use JohannSchopplich\Copilot\AI\CurlProxyTransport;
use JohannSchopplich\Copilot\AI\Proxy;
use JohannSchopplich\Copilot\CopilotOptions;
use JohannSchopplich\Copilot\Licensing;
use JohannSchopplich\Copilot\PanelContext;
use JohannSchopplich\Copilot\PanelFields;
use JohannSchopplich\Copilot\ViewButtonOptions;
use Kirby\Cms\App;
use Kirby\Cms\Find;
use Kirby\Cms\Language;
use Kirby\Exception\InvalidArgumentException;
use Kirby\Form\Fields;

return [
    'routes' => fn (App $kirby) => [
        [
            'pattern' => '__copilot__/context',
            'method' => 'GET',
            'action' => function () use ($kirby) {
                $assets = $kirby
                    ->plugin('johannschopplich/copilot')
                    ->assets()
                    ->clone()
                    ->map(fn ($asset) => [
                        'filename' => $asset->filename(),
                        'url' => $asset->url()
                    ])
                    ->values();

                return [
                    'config' => PanelContext::config(),
                    'assets' => $assets,
                    'licenseStatus' => Licensing::status(),
                    'licenseDialog' => Licensing::dialog()
                ];
            }
        ],
        [
            'pattern' => '__copilot__/button-options',
            'method' => 'GET',
            'action' => function () use ($kirby) {
                $path = $kirby->request()->query()->get('path');

                if (!is_string($path) || $path === '') {
                    throw new InvalidArgumentException('Missing "path" query parameter');
                }

                // `Find::parent` enforces the model's own access permissions.
                return ViewButtonOptions::resolve(Find::parent($path));
            }
        ],
        [
            'pattern' => '__copilot__/proxy',
            'method' => 'POST',
            'action' => function () use ($kirby) {
                $response = (new Proxy($kirby, new CurlProxyTransport()))->handle();

                if ($response !== null) {
                    return $response;
                }

                // Bypass Kirby's response pipeline.
                exit;
            }
        ],
        [
            'pattern' => '__copilot__/model-fields',
            'method' => 'GET',
            'action' => function () use ($kirby) {
                $model = Find::parent((string)$kirby->request()->query()->get('path'));

                $fieldProps = Fields::for($model)->toProps();
                // Kirby saves the title and slug through their own actions.
                unset($fieldProps['title'], $fieldProps['slug']);

                $fields = CopilotOptions::merge($fieldProps, $model->blueprint()->fields());

                return PanelFields::normalize($fields);
            }
        ],
        ...(Agents::isEnabled() ? [
            [
                'pattern' => 'copilot/mcp',
                'method' => 'GET|POST|DELETE',
                'auth' => false,
                'action' => fn () => (new McpGuard($kirby))->handle($kirby->request())
            ],
            [
                'pattern' => 'copilot/oauth/authorize',
                'method' => 'GET',
                'auth' => false,
                'action' => fn () => Agents::authorizationServer()->authorize($kirby->request())
            ],
            [
                'pattern' => 'copilot/oauth/token',
                'method' => 'POST',
                'auth' => false,
                'action' => fn () => Agents::authorizationServer()->token($kirby->request())
            ],
            [
                'pattern' => 'copilot/oauth/register',
                'method' => 'POST',
                'auth' => false,
                'action' => fn () => Agents::authorizationServer()->register($kirby->request())
            ],
            [
                'pattern' => '__copilot__/agents/consent/(:any)',
                'method' => 'POST',
                'action' => function (string $id) use ($kirby) {
                    $body = $kirby->request()->body();
                    $permissions = $body->get('permissions');

                    return [
                        'redirect' => Consent::decide(
                            $kirby,
                            $id,
                            $body->get('isApproved') === true,
                            is_array($permissions) ? array_values(array_filter($permissions, 'is_string')) : []
                        )
                    ];
                }
            ],
            [
                'pattern' => '__copilot__/agents/last-write',
                'method' => 'GET',
                'action' => function () use ($kirby) {
                    $query = $kirby->request()->query();
                    $model = Find::parent((string)$query->get('model'));
                    $code = $query->get('language');

                    return [
                        'writtenAt' => AgentWrites::lastWrittenAt($model, ($code !== null ? $kirby->language($code) : null) ?? Language::ensure('default'))
                    ];
                }
            ]
        ] : [])
    ]
];
