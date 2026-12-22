<?php

require '/var/www/plugin/vendor/autoload.php';

// Whatever Kirby writes stays in the container.
$storage = '/tmp/proxy-matrix';

echo (new Kirby\Cms\App([
    'roots' => [
        'index'    => __DIR__,
        'content'  => $storage . '/content',
        'accounts' => $storage . '/accounts',
        'cache'    => $storage . '/cache',
        'media'    => $storage . '/media',
        'sessions' => $storage . '/sessions'
    ]
]))->render();
