<?php

declare(strict_types = 1);

use JohannSchopplich\Copilot\Agents\Client;
use JohannSchopplich\Copilot\Agents\ConnectionPermission;
use JohannSchopplich\Copilot\Agents\ConnectionStore;
use Kirby\Cms\App;
use Kirby\Exception\PermissionException;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class AgentsAreaTest extends ApiRouteTestCase
{
    #[Test]
    public function shows_an_editor_only_their_own_connections_and_their_agents(): void
    {
        $kirby = $this->app();
        $id = $this->connect($kirby, 'editor', [ConnectionPermission::Read, ConnectionPermission::Prepare]);
        $this->connect($kirby, 'admin', [ConnectionPermission::Read]);
        $kirby->impersonate('editor');

        $props = $this->area($kirby)['views'][0]['action']()['props'];

        $this->assertFalse($props['isAdmin']);
        $this->assertCount(1, $props['connections']);
        $this->assertSame("copilot-agents/editor/{$id}", $props['connections'][0]['options']);
        $this->assertSame(['id' => 'https://claude.ai/oauth/claude-code-client-metadata', 'name' => 'Claude Code', 'host' => 'claude.ai', 'isVerified' => true, 'isLocal' => true], $props['connections'][0]['agent']);
        $this->assertSame(['Read content', 'Prepare changes'], $props['connections'][0]['permissions']);
        $this->assertArrayNotHasKey('account', $props['connections'][0]);
    }

    #[Test]
    public function shows_an_admin_the_connections_of_a_role_that_may_not_connect_with_has_role_access_false(): void
    {
        $kirby = $this->app(['permissions' => ['access' => ['copilot-agents' => false]]]);
        $this->connect($kirby, 'editor', [ConnectionPermission::Read]);
        $this->connect($kirby, 'admin', [ConnectionPermission::Read]);
        $kirby->impersonate('admin');

        $props = $this->area($kirby)['views'][0]['action']()['props'];

        $this->assertEquals(
            ['admin@example.com' => true, 'editor@example.com' => false],
            array_column($props['connections'], 'hasRoleAccess', 'account')
        );
    }

    #[Test]
    public function lets_an_admin_revoke_any_connection(): void
    {
        $kirby = $this->app();
        $id = $this->connect($kirby, 'editor', [ConnectionPermission::Read]);
        $kirby->impersonate('admin');

        $this->revokeDialog($kirby)['submit']('editor', $id);

        $this->assertSame([], ConnectionStore::for($kirby->user('editor'))->all());
    }

    #[Test]
    public function escapes_the_agent_name_in_the_revoke_dialog(): void
    {
        $kirby = $this->app();
        // Anyone can register a client, and its name ends up in the dialog's HTML.
        $id = $this->connect($kirby, 'editor', [ConnectionPermission::Read], new Client('dcr.agent', '<img src=x onerror=alert(1)>', null, false));
        $kirby->impersonate('admin');

        $text = $this->revokeDialog($kirby)['load']('editor', $id)['props']['text']->value();

        $this->assertStringContainsString('<strong>&lt;img src=x onerror=alert(1)&gt;</strong>', $text);
    }

    #[Test]
    public function keeps_editors_from_revoking_each_other(): void
    {
        $kirby = $this->app();
        $id = $this->connect($kirby, 'author', [ConnectionPermission::Read]);
        $kirby->impersonate('editor');

        try {
            $this->revokeDialog($kirby)['submit']('author', $id);
            $this->fail('An editor revoked another editor’s connection.');
        } catch (PermissionException) {
        }

        $this->assertCount(1, ConnectionStore::for($kirby->user('author'))->all());
    }

    #[Test]
    public function lets_the_owner_change_a_connection_within_what_the_role_allows(): void
    {
        $kirby = $this->app(['permissions' => ['pages' => ['delete' => false], 'files' => ['delete' => false]]]);
        $id = $this->connect($kirby, 'editor', [ConnectionPermission::Read, ConnectionPermission::Publish]);
        $kirby = $kirby->clone(['request' => ['method' => 'POST', 'body' => ['permissions' => ['content:prepare', 'content:delete']]]]);
        $kirby->impersonate('editor');

        $this->permissionsDialog($kirby)['submit']('editor', $id);

        $this->assertSame([ConnectionPermission::Read, ConnectionPermission::Prepare], ConnectionStore::for($kirby->user('editor'))->find($id)->permissions);
    }

    #[Test]
    public function keeps_a_permission_the_role_withholds_when_the_owner_changes_the_others(): void
    {
        $kirby = $this->app(['permissions' => ['johannschopplich.copilot' => ['agentsPublish' => false]]]);
        $id = $this->connect($kirby, 'editor', [ConnectionPermission::Read, ConnectionPermission::Publish]);
        $kirby = $kirby->clone(['request' => ['method' => 'POST', 'body' => ['permissions' => ['content:delete']]]]);
        $kirby->impersonate('editor');

        $this->permissionsDialog($kirby)['submit']('editor', $id);

        $this->assertSame(
            [ConnectionPermission::Read, ConnectionPermission::Publish, ConnectionPermission::Delete],
            ConnectionStore::for($this->app()->user('editor'))->find($id)->permissions
        );
    }

    #[Test]
    public function keeps_an_admin_from_changing_another_users_connection(): void
    {
        $kirby = $this->app();
        $id = $this->connect($kirby, 'editor', [ConnectionPermission::Read]);
        $kirby = $kirby->clone(['request' => ['method' => 'POST', 'body' => ['permissions' => ['content:delete']]]]);
        $kirby->impersonate('admin');

        $this->expectException(PermissionException::class);

        $this->permissionsDialog($kirby)['submit']('editor', $id);
    }

    private function app(array $editorBlueprint = []): App
    {
        return self::bootApp([
            'options' => ['johannschopplich.copilot' => ['agents' => true]],
            'blueprints' => ['users/editor' => ['name' => 'editor', ...$editorBlueprint]],
            'users' => [
                ['id' => 'admin', 'email' => 'admin@example.com', 'role' => 'admin'],
                ['id' => 'editor', 'email' => 'editor@example.com', 'role' => 'editor'],
                ['id' => 'author', 'email' => 'author@example.com', 'role' => 'editor']
            ]
        ]);
    }

    /**
     * @param list<ConnectionPermission> $permissions
     */
    private function connect(App $kirby, string $userId, array $permissions, Client|null $client = null): string
    {
        $store = ConnectionStore::for($kirby->user($userId));
        $code = $store->create(
            $client ?? new Client('https://claude.ai/oauth/claude-code-client-metadata', 'Claude Code', 'claude.ai', true),
            'http://localhost:4242/callback',
            'https://example.com/api/copilot/mcp',
            $permissions,
            'challenge'
        );

        return $store->redeemCode($code, fn () => true)['connection']->id;
    }

    private function area(App $kirby): array
    {
        return $kirby->extensions('areas')['copilot-agents'][0]($kirby);
    }

    private function revokeDialog(App $kirby): array
    {
        return $this->area($kirby)['dialogs']['copilot-agents/(:any)/(:any)/revoke'];
    }

    private function permissionsDialog(App $kirby): array
    {
        return $this->area($kirby)['dialogs']['copilot-agents/(:any)/(:any)/permissions'];
    }
}
