<?php

return [
    'johannschopplich.copilot' => [
        'providers' => [
            'openai'    => ['apiKey' => 'openai-key', 'baseUrl' => 'http://provider:9000/v1'],
            'anthropic' => ['apiKey' => 'anthropic-key', 'baseUrl' => 'http://provider:9000/v1']
        ]
    ]
];
