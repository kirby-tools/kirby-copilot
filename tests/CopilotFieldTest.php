<?php

declare(strict_types = 1);

use Kirby\Cms\App;
use Kirby\Form\Field;
use Kirby\Form\Form;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class CopilotFieldTest extends ApiRouteTestCase
{
    #[Test]
    public function toArray_exports_the_field_options_and_resolves_the_prompt_queries(): void
    {
        $props = $this->formField($this->appWithField([
            'userPrompt' => "  Write about {{ page.title }} for {audience}\n",
            'systemPrompt' => 'Answer as JSON: {"title": "…"}',
            'storage' => false,
            'editable' => false,
            'files' => 'auto',
            'icon' => 'ai',
            'theme' => 'positive',
            'logLevel' => 'debug'
        ]))->toArray();

        $expected = [
            'editable' => false,
            'files' => 'auto',
            'icon' => 'ai',
            'licenseDialog' => 'johannschopplich-kirby-copilot/activate',
            'licenseStatus' => 'inactive',
            'logLevel' => 'debug',
            'storage' => false,
            'systemPrompt' => 'Answer as JSON: {"title": "…"}',
            'theme' => 'positive',
            'userPrompt' => 'Write about Kirby Copilot for {audience}'
        ];

        $this->assertSame($expected, array_intersect_key($props, $expected));
    }

    #[Test]
    public function field_resolves_to_the_target_fields_props_without_its_value(): void
    {
        $field = $this->formField($this->appWithField(['field' => 'MetaTitle']))->field();

        $this->assertSame(['metatitle', 'textarea'], [$field['name'], $field['type']]);
        $this->assertArrayNotHasKey('value', $field);
    }

    #[Test]
    public function field_resolves_the_fieldsets_of_a_blocks_target_as_the_model_fields_route_does(): void
    {
        $app = self::bootApp([
            'blueprints' => [
                'blocks/faq' => ['name' => 'FAQ', 'description' => 'Questions with their answers', 'fields' => [
                    'question' => ['type' => 'text', 'help' => 'Ends with a **question mark**']
                ]],
                'pages/default' => ['fields' => [
                    'body' => ['type' => 'blocks', 'fieldsets' => ['faq']],
                    'copilot' => ['type' => 'copilot', 'field' => 'body']
                ]]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ]);

        $fieldset = $this->formField($app)->field()['fieldsets']['faq'];

        $this->assertSame('Questions with their answers', $fieldset['description']);
        $this->assertSame('Ends with a question mark', $fieldset['tabs']['content']['fields']['question']['help']);
    }

    #[Test]
    public function field_resolves_a_plugin_target_to_the_core_type_its_plugin_maps_it_onto(): void
    {
        App::plugin('test/rating', extends: [
            'fields' => ['rating' => PluginField::class],
            'johannschopplich.copilot' => ['fieldTypes' => ['rating' => 'number']]
        ]);
        $app = self::bootApp([
            'blueprints' => ['pages/default' => ['fields' => [
                'stars' => ['type' => 'rating'],
                'copilot' => ['type' => 'copilot', 'field' => 'stars']
            ]]],
            'site' => ['children' => [['slug' => 'test']]]
        ]);

        $this->assertSame('number', $this->formField($app)->field()['type']);
    }

    #[Test]
    public function field_keeps_the_name_of_a_target_the_model_lacks(): void
    {
        $this->assertSame('missing', $this->formField($this->appWithField(['field' => 'missing']))->field());
    }

    #[Test]
    public function toProps_exports_a_field_that_targets_itself(): void
    {
        $props = Form::for($this->appWithField(['field' => 'copilot'])->page('test'))->fields()->toProps();

        $this->assertSame('copilot', $props['copilot']['field']);
    }

    #[Test]
    public function a_target_that_is_not_translatable_disables_the_field_in_a_secondary_language(): void
    {
        $app = self::bootApp([
            'options' => ['languages' => true],
            'languages' => [
                ['code' => 'en', 'name' => 'English', 'default' => true],
                ['code' => 'de', 'name' => 'Deutsch']
            ],
            'blueprints' => ['pages/default' => ['fields' => [
                'price' => ['type' => 'text', 'translate' => false],
                'copilot' => ['type' => 'copilot', 'field' => 'price']
            ]]],
            'site' => ['children' => [['slug' => 'test']]]
        ]);
        $disabledIn = fn (string $language) => Form::for($app->page('test'), $language)->fields()->toProps()['copilot']['disabled'] ?? false;

        $this->assertSame([false, true], [$disabledIn('en'), $disabledIn('de')]);
    }

    #[Test]
    public function label_falls_back_to_the_plugin_translation_unless_the_blueprint_sets_one(): void
    {
        $this->assertSame('Copilot', $this->formField($this->appWithField(key: 'assistant'), 'assistant')->label());
        $this->assertSame('Teaser', $this->formField($this->appWithField(['label' => 'Teaser']))->label());
    }

    #[Test]
    public function an_unknown_logLevel_turns_the_field_into_an_error_field(): void
    {
        $props = $this->formField($this->appWithField(['logLevel' => 'nope']))->toArray();

        $this->assertSame(['info', 'negative'], [$props['type'], $props['theme']]);
    }

    #[Test]
    public function nesting_in_a_structure_turns_the_field_into_an_error_field(): void
    {
        $app = self::bootApp([
            'blueprints' => ['pages/default' => ['fields' => ['links' => ['type' => 'structure', 'fields' => [
                'url' => ['type' => 'url'],
                'copilot' => ['type' => 'copilot', 'field' => 'url']
            ]]]]],
            'site' => ['children' => [['slug' => 'test']]]
        ]);

        $props = Form::for($app->page('test'))->field('links')->toArray()['fields']['copilot'];

        $this->assertSame(['info', 'negative'], [$props['type'], $props['theme']]);
        $this->assertStringContainsString('only among the top-level fields', (string)$props['text']);
    }

    private function appWithField(array $field = [], string $key = 'copilot'): App
    {
        return self::bootApp([
            'blueprints' => [
                'pages/article' => [
                    'title' => 'Article',
                    'fields' => [
                        'metaTitle' => ['type' => 'textarea'],
                        $key => ['type' => 'copilot', ...$field]
                    ]
                ]
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'test',
                        'template' => 'article',
                        'content' => ['title' => 'Kirby Copilot', 'metaTitle' => 'Hello']
                    ]
                ]
            ]
        ]);
    }

    private function formField(App $app, string $key = 'copilot'): Field
    {
        return Form::for($app->page('test'))->field($key);
    }
}
