<?php

use Kirby\Cms\App;
use Kirby\Cms\Response;

App::plugin('copilot/proxy-matrix', [
    'routes' => [
        [
            'pattern' => 'matrix/login',
            'action' => function () {
                $kirby = App::instance();
                $user = $kirby->user('matrix@example.com') ?? $kirby->impersonate(
                    'kirby',
                    fn () => $kirby->users()->create([
                        'email' => 'matrix@example.com',
                        'role' => 'admin',
                        'password' => 'proxy-matrix'
                    ])
                );
                $user->loginPasswordless();

                return Response::json([
                    'csrf' => csrf(),
                    'sapi' => PHP_SAPI
                ]);
            }
        ]
    ]
]);
