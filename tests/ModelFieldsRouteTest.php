<?php

declare(strict_types = 1);

use Kirby\Cms\App;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class ModelFieldsRouteTest extends ApiRouteTestCase
{
    private function callModelFieldsRoute(array $query = [], array $props = []): mixed
    {
        return $this->callRoute(
            self::bootApp(['request' => ['query' => $query], ...$props]),
            '__copilot__/model-fields'
        );
    }

    #[Test]
    public function returns_the_help_of_a_nested_field_as_plain_text(): void
    {
        $fields = $this->callModelFieldsRoute(['path' => 'site'], [
            'blueprints' => ['site' => ['fields' => [
                'links' => ['type' => 'structure', 'fields' => ['url' => ['type' => 'url', 'help' => 'Starts with **https://**']]]
            ]]]
        ]);

        $this->assertSame('Starts with https://', $fields['links']['fields']['url']['help']);
    }

    #[Test]
    public function returns_a_plugin_field_with_the_core_type_its_plugin_maps_it_onto(): void
    {
        App::plugin('test/rating', extends: [
            'fields' => ['rating' => []],
            'johannschopplich.copilot' => ['fieldTypes' => ['rating' => 'number']]
        ]);

        $fields = $this->callModelFieldsRoute(['path' => 'site'], ['blueprints' => ['site' => ['fields' => ['stars' => ['type' => 'rating']]]]]);

        $this->assertSame('number', $fields['stars']['type']);
    }

    #[Test]
    public function returns_the_fields_of_the_blueprint_of_a_user(): void
    {
        $fields = $this->callModelFieldsRoute(['path' => 'users/editor'], [
            'blueprints' => ['users/editor' => ['fields' => ['biography' => ['type' => 'textarea']]]],
            'roles' => [['name' => 'editor']],
            'users' => [['id' => 'editor', 'email' => 'editor@example.com', 'role' => 'editor']]
        ]);

        $this->assertSame(['biography'], array_keys($fields));
    }

    #[Test]
    public function disables_a_field_that_is_not_translatable_in_a_secondary_language(): void
    {
        $kirby = self::bootApp([
            'request' => ['query' => ['path' => 'site']],
            'options' => ['languages' => true],
            'languages' => [
                ['code' => 'en', 'name' => 'English', 'default' => true],
                ['code' => 'de', 'name' => 'Deutsch']
            ],
            'blueprints' => ['site' => ['fields' => ['price' => ['type' => 'text', 'translate' => false]]]]
        ]);
        $kirby->setCurrentLanguage('de');

        $fields = $this->callRoute($kirby, '__copilot__/model-fields');

        $this->assertTrue($fields['price']['disabled']);
    }
}
