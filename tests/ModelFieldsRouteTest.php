<?php

declare(strict_types = 1);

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
    public function returns_the_copilot_options_of_a_field_from_its_blueprint(): void
    {
        $fields = $this->callModelFieldsRoute(['path' => 'site'], [
            'blueprints' => ['site' => ['fields' => [
                'metaDescription' => ['type' => 'textarea', 'copilot' => ['userPrompt' => 'Summarize the page']]
            ]]]
        ]);

        $this->assertSame(['userPrompt' => 'Summarize the page'], $fields['metadescription']['copilot']);
    }

    #[Test]
    public function returns_the_copilot_options_of_a_field_in_a_block_type_with_a_null_tab(): void
    {
        $fields = $this->callModelFieldsRoute(['path' => 'site'], [
            'blueprints' => ['site' => ['fields' => [
                'body' => ['type' => 'blocks', 'fieldsets' => [
                    'note' => ['name' => 'Note', 'tabs' => [
                        'content' => ['fields' => ['text' => ['type' => 'writer', 'copilot' => ['userPrompt' => 'Write a note']]]],
                        'settings' => null
                    ]]
                ]]
            ]]]
        ]);

        $this->assertSame(['userPrompt' => 'Write a note'], $fields['body']['fieldsets']['note']['tabs']['content']['fields']['text']['copilot']);
    }

    #[Test]
    public function returns_the_copilot_options_of_fields_nested_in_blocks_and_structures(): void
    {
        $fields = $this->callModelFieldsRoute(['path' => 'site'], [
            'blueprints' => ['site' => ['fields' => [
                'body' => ['type' => 'blocks', 'fieldsets' => [
                    'note' => ['name' => 'Note', 'tabs' => [], 'fields' => [
                        'text' => ['type' => 'writer', 'copilot' => ['userPrompt' => 'Write a note']]
                    ]]
                ]],
                'links' => ['type' => 'structure', 'fields' => [
                    'summary' => ['type' => 'textarea', 'copilot' => ['userPrompt' => 'Summarize the link']]
                ]]
            ]]]
        ]);

        $this->assertSame(['userPrompt' => 'Write a note'], $fields['body']['fieldsets']['note']['tabs']['content']['fields']['text']['copilot']);
        $this->assertSame(['userPrompt' => 'Summarize the link'], $fields['links']['fields']['summary']['copilot']);
    }

    #[Test]
    public function returns_the_description_of_a_block_type_in_a_fieldset_group_and_in_a_nested_blocks_field(): void
    {
        $fields = $this->callModelFieldsRoute(['path' => 'site'], [
            'blueprints' => [
                'blocks/faq' => ['name' => 'FAQ', 'description' => 'Questions with their answers', 'fields' => ['question' => ['type' => 'text']]],
                'site' => ['fields' => [
                    'body' => ['type' => 'blocks', 'fieldsets' => [
                        'sections' => ['type' => 'group', 'fieldsets' => [
                            'faq',
                            'section' => ['name' => 'Section', 'fields' => ['content' => ['type' => 'blocks', 'fieldsets' => ['faq']]]]
                        ]]
                    ]]
                ]]
            ]
        ]);

        $fieldsets = $fields['body']['fieldsets'];

        $this->assertSame('Questions with their answers', $fieldsets['faq']['description']);
        $this->assertSame(
            'Questions with their answers',
            $fieldsets['section']['tabs']['content']['fields']['content']['fieldsets']['faq']['description']
        );
    }

    #[Test]
    public function returns_the_description_of_a_block_type_in_a_blocks_field_without_fieldsets(): void
    {
        $fields = $this->callModelFieldsRoute(['path' => 'site'], [
            'blueprints' => [
                'blocks/text' => ['name' => 'Text', 'description' => 'A paragraph of running text', 'fields' => ['text' => ['type' => 'writer']]],
                'site' => ['fields' => ['body' => ['type' => 'blocks']]]
            ]
        ]);

        $this->assertSame('A paragraph of running text', $fields['body']['fieldsets']['text']['description']);
    }

    #[Test]
    public function returns_the_copilot_options_of_a_layout_settings_field(): void
    {
        $fields = $this->callModelFieldsRoute(['path' => 'site'], [
            'blueprints' => ['site' => ['fields' => [
                'layout' => ['type' => 'layout', 'settings' => ['tabs' => ['style' => ['fields' => [
                    'class' => ['type' => 'text', 'copilot' => ['userPrompt' => 'Name a class']]
                ]]]]]
            ]]]
        ]);

        $this->assertSame(['userPrompt' => 'Name a class'], $fields['layout']['settings']['tabs']['style']['fields']['class']['copilot']);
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
}
