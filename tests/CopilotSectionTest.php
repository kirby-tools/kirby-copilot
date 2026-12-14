<?php

declare(strict_types = 1);

use Kirby\Cms\App;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\Attributes\TestWith;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class CopilotSectionTest extends ApiRouteTestCase
{
    #[Test]
    #[TestWith(['de', false])]
    #[TestWith(['en', true])]
    public function isFieldTranslatable_follows_translate_false_only_in_a_secondary_language(string $languageCode, bool $expected): void
    {
        $kirby = self::bootApp([
            'options' => ['languages' => true],
            'languages' => [
                ['code' => 'en', 'name' => 'English', 'default' => true],
                ['code' => 'de', 'name' => 'Deutsch']
            ],
            'blueprints' => ['pages/default' => ['sections' => [
                'copilot' => ['type' => 'copilot', 'field' => 'metaTitle'],
                'content' => ['type' => 'fields', 'fields' => ['metaTitle' => ['type' => 'text', 'translate' => false]]]
            ]]],
            'site' => ['children' => [['slug' => 'test']]]
        ]);
        $kirby->setCurrentLanguage($languageCode);

        $this->assertSame($expected, $kirby->page('test')->blueprint()->section('copilot')->isFieldTranslatable());
    }

    #[Test]
    public function isFieldTranslatable_returns_true_for_a_field_the_blueprint_disables(): void
    {
        $kirby = self::bootApp([
            'blueprints' => ['pages/default' => ['sections' => [
                'copilot' => ['type' => 'copilot', 'field' => 'price'],
                'content' => ['type' => 'fields', 'fields' => ['price' => ['type' => 'text', 'disabled' => true]]]
            ]]],
            'site' => ['children' => [['slug' => 'test']]]
        ]);

        $this->assertTrue($kirby->page('test')->blueprint()->section('copilot')->isFieldTranslatable());
    }

    #[Test]
    public function resolves_a_plugin_field_to_the_core_type_its_plugin_maps_it_onto(): void
    {
        App::plugin('test/rating', extends: [
            'fields' => ['rating' => []],
            'johannschopplich.copilot' => ['fieldTypes' => ['rating' => 'number']]
        ]);
        $kirby = self::bootApp([
            'blueprints' => ['pages/default' => ['sections' => [
                'copilot' => ['type' => 'copilot', 'field' => 'stars'],
                'content' => ['type' => 'fields', 'fields' => ['stars' => ['type' => 'rating']]]
            ]]],
            'site' => ['children' => [['slug' => 'test']]]
        ]);

        $field = $kirby->page('test')->blueprint()->section('copilot')->field();

        $this->assertSame('number', $field['type']);
    }
}
