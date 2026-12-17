<?php

/**
 * Serves the MCP URL to the eval runner. Each trial has its own copy of the
 * eval site, named by the `X-Eval-Site` header, and a connection with the
 * permissions in `X-Eval-Permissions`. `EVAL_PLUGIN` names the plugin folder
 * to load, so a run can compare two versions.
 */

use JohannSchopplich\Copilot\Agents\Client;
use JohannSchopplich\Copilot\Agents\ConnectionPermission;
use JohannSchopplich\Copilot\Agents\ConnectionStore;
use JohannSchopplich\Copilot\Agents\McpGuard;
use Kirby\Cms\App;
use Kirby\Form\Field\StringField;

$plugin = getenv('EVAL_PLUGIN') ?: dirname(__DIR__, 2);

require $plugin . '/vendor/autoload.php';
require $plugin . '/index.php';

// A plugin's field type that extends no core field, so agents can't write it.
final class RatingField extends StringField
{
}

App::plugin('eval/rating', ['fields' => ['rating' => RatingField::class]]);

$root = $_SERVER['HTTP_X_EVAL_SITE'];
$tokenFile = $root . '/token';
$props = [
    ...require __DIR__ . '/site.php',
    'roots' => ['index' => $root],
    'urls' => ['index' => 'https://nordlicht.example']
];

if (!is_file($tokenFile)) {
    $kirby = new App($props);
    $store = ConnectionStore::for($kirby->user('ada'));
    $code = $store->create(
        new Client('https://claude.ai/oauth/claude-code-client-metadata', 'Claude', 'claude.ai', true),
        'http://localhost/callback',
        'https://nordlicht.example/api/copilot/mcp',
        ConnectionPermission::parse($_SERVER['HTTP_X_EVAL_PERMISSIONS']),
        'challenge'
    );
    file_put_contents($tokenFile, $store->redeemCode($code, fn () => true)['accessToken']->value);
}

$kirby = new App([...$props, 'server' => [...$_SERVER, 'HTTP_AUTHORIZATION' => 'Bearer ' . file_get_contents($tokenFile)]]);

echo (new McpGuard($kirby))->handle($kirby->request())->send();
