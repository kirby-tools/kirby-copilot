<?php

declare(strict_types = 1);

use Kirby\Cms\App;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\Attributes\TestWith;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class GetContentToolTest extends McpToolTestCase
{
    #[Test]
    public function returns_the_published_content_of_a_page(): void
    {
        $content = $this->getContent(['model' => 'notes/first']);

        $this->assertSame(
            [
                'type' => 'page',
                'id' => 'notes/first',
                'uuid' => 'page://first-uuid',
                'title' => 'First note',
                'template' => 'note',
                'status' => 'listed',
                'url' => 'https://example.com/notes/first'
            ],
            $content['model']
        );
        $this->assertFalse($content['hasChanges']);
        $this->assertNull($content['changesBy']);
        $this->assertSame('https://example.com/panel/pages/notes+first', $content['panelUrl']);
        $this->assertSame(['intro', 'cover', 'related', 'body', 'author', 'sections'], array_column($content['fields'], 'name'));
        $this->assertSame('Hello', $content['fields'][0]['value']);
    }

    #[Test]
    public function reads_unsaved_changes_and_links_the_compare_preview(): void
    {
        $content = $this->getContent(['model' => 'page://first-uuid'], function (App $kirby) {
            $page = $kirby->page('notes/first');
            $page->version('changes')->save([...$page->content()->toArray(), 'title' => 'Renamed', 'intro' => 'Hello, agent', 'legacy' => 'Not in the blueprint']);
        });

        $this->assertTrue($content['hasChanges']);
        $this->assertSame('Renamed', $content['model']['title']);
        $this->assertSame(['intro', 'title'], $content['changedFields']);
        $this->assertSame('Hello, agent', $content['fields'][0]['value']);
        $this->assertSame('https://example.com/panel/pages/notes+first/preview/compare', $content['panelUrl']);
    }

    #[Test]
    public function reads_the_published_values_beside_unsaved_changes(): void
    {
        $content = $this->getContent(['model' => 'notes/first', 'published' => true, 'fields' => ['intro']], function (App $kirby) {
            $kirby->page('notes/first')->version('changes')->save([...$kirby->page('notes/first')->content()->toArray(), 'title' => 'Renamed', 'intro' => 'Hello, agent']);
        });

        $this->assertTrue($content['hasChanges']);
        $this->assertSame('First note', $content['model']['title']);
        $this->assertSame('Hello', $content['fields'][0]['value']);
    }

    #[Test]
    public function changes_the_etag_with_the_content(): void
    {
        $etag = $this->getContent(['model' => 'notes/first'])['etag'];

        $this->assertSame($etag, $this->getContent(['model' => 'notes/first'])['etag']);
        $this->assertNotSame($etag, $this->getContent(['model' => 'notes/first'], function (App $kirby) {
            $kirby->page('notes/first')->version('changes')->save(['title' => 'First note', 'intro' => 'Hello, agent']);
        })['etag']);
    }

    #[Test]
    #[TestWith([true, 'Grace'], 'a user the account may list')]
    #[TestWith([false, null], 'a user the account may not list')]
    public function names_who_made_the_unsaved_changes_after_their_lock_ends(bool $mayList, string|null $name): void
    {
        self::writeContent('memo/default.txt', ['Title' => 'Memo']);
        // Kirby's lock ends ten minutes after the last edit.
        self::writeContent('memo/_changes/default.txt', ['Title' => 'Memo, edited', 'Lock' => 'grace'], time() - 601);

        $content = $this->getContent(['model' => 'memo'], null, [
            'blueprints' => ['users/editor' => ['permissions' => ['users' => ['list' => $mayList]]]],
            'users' => $this->props()['users']
        ]);

        $this->assertSame($name, $content['changesBy']);
    }

    #[Test]
    public function reads_files_pages_and_users_fields_as_uuid_lists(): void
    {
        $fields = $this->getContent(['model' => 'notes/first'])['fields'];

        $this->assertSame(['file://photo-uuid'], $fields[1]['value']);
        $this->assertSame(['page://home-uuid'], $fields[2]['value']);
        $this->assertSame(['user://grace'], $fields[4]['value']);
    }

    #[Test]
    public function describes_the_fieldsets_of_blocks_once_and_compacts_their_values(): void
    {
        $content = $this->getContent(['model' => 'notes/first']);
        $body = $content['fields'][3];

        $this->assertSame(['heading', 'image'], $body['fieldsets']);
        $this->assertSame(['heading', 'image'], array_keys($content['fieldsets']));
        $this->assertSame(['file://photo-uuid'], $body['value'][1]['content']['image']);
    }

    #[Test]
    public function leaves_the_block_types_in_excludedBlocks_out_of_a_field(): void
    {
        $props = array_replace_recursive($this->props(), ['options' => ['johannschopplich.copilot' => ['excludedBlocks' => ['image']]]]);
        $body = $this->getContent(['model' => 'notes/first'], props: $props)['fields'][3];

        $this->assertSame(['heading'], $body['fieldsets']);
        $this->assertArrayNotHasKey('hiddenFieldsets', $body);
    }

    #[Test]
    public function compacts_the_blocks_in_the_columns_of_a_layout(): void
    {
        $sections = $this->getContent(['model' => 'notes/first'])['fields'][5];

        $this->assertSame(['file://photo-uuid'], $sections['value'][0]['columns'][0]['blocks'][0]['content']['image']);
    }

    #[Test]
    public function lists_the_listable_files_of_a_page(): void
    {
        $content = $this->getContent(['model' => 'notes/first']);

        $this->assertSame(
            [[
                'id' => 'notes/first/photo.jpg',
                'uuid' => 'file://photo-uuid',
                'filename' => 'photo.jpg',
                'template' => 'image',
                'alt' => 'A lake at dawn',
                'url' => App::instance()->file('notes/first/photo.jpg')->url(),
                'panelUrl' => 'https://example.com/panel/pages/notes+first/files/photo.jpg'
            ]],
            $content['files']
        );
    }

    #[Test]
    public function lists_the_alt_text_of_a_file_with_unsaved_changes(): void
    {
        $content = $this->getContent(['model' => 'notes/first'], function (App $kirby) {
            $kirby->file('notes/first/photo.jpg')->version('changes')->save(['alt' => 'A lake at dusk']);
        });

        $this->assertSame('A lake at dusk', $content['files'][0]['alt']);
    }

    #[Test]
    public function returns_only_the_requested_fields(): void
    {
        $content = $this->getContent(['model' => 'notes/first', 'fields' => ['title', 'related']]);

        $this->assertSame(['related'], array_column($content['fields'], 'name'));
        $this->assertArrayNotHasKey('fieldsets', $content);
        $this->assertArrayNotHasKey('files', $content);
    }

    #[Test]
    public function leaves_out_the_default_flags_and_names_the_hint_by_its_key(): void
    {
        $content = $this->getContent(['model' => 'notes/first', 'fields' => ['intro']]);

        $this->assertSame([['name' => 'intro', 'type' => 'text', 'label' => 'Intro', 'hint' => 'text', 'value' => 'Hello']], $content['fields']);
        $this->assertSame(['text' => 'single-line plain text without line breaks or formatting'], $content['hints']);
    }

    #[Test]
    public function describes_the_entry_field_of_an_entries_field_and_names_its_hint_by_its_key(): void
    {
        $props = array_replace_recursive($this->props(), ['blueprints' => ['pages/note' => ['fields' => ['sizes' => ['type' => 'entries', 'field' => ['type' => 'select', 'options' => ['s' => 'Small']]]]]]]);

        $content = $this->getContent(['model' => 'notes/first', 'fields' => ['sizes']], props: $props);

        $this->assertSame(['type' => 'select', 'hint' => 'predefinedSingleSelection', 'options' => [['value' => 's', 'text' => 'Small']]], $content['fields'][0]['field']);
        $this->assertSame(['entries', 'predefinedSingleSelection'], array_keys($content['hints']));
    }

    #[Test]
    public function describes_the_entry_field_of_an_entries_field_with_copilot_false(): void
    {
        $props = array_replace_recursive($this->props(), ['blueprints' => ['pages/note' => ['fields' => ['sizes' => ['type' => 'entries', 'field' => ['type' => 'select', 'options' => ['s' => 'Small'], 'copilot' => false]]]]]]);

        $content = $this->getContent(['model' => 'notes/first', 'fields' => ['sizes']], props: $props);

        $this->assertSame('select', $content['fields'][0]['field']['type']);
    }

    #[Test]
    public function lists_a_user_without_a_name_or_an_email_among_the_options(): void
    {
        $props = $this->props();
        $props['users'][] = ['id' => 'nameless', 'role' => 'editor'];

        $author = $this->getContent(['model' => 'notes/first', 'fields' => ['author']], props: $props)['fields'][0];

        $this->assertContains(null, array_column($author['options'], 'text'));
    }

    #[Test]
    public function lists_options_by_value_alone_unless_a_label_says_more_than_its_value(): void
    {
        $props = array_replace_recursive($this->props(), ['blueprints' => ['pages/note' => ['fields' => [
            'tone' => ['type' => 'select', 'options' => ['light' => 'Light', 'full-bleed' => 'Full bleed', 'zoom_in' => 'Zoom In']],
            'size' => ['type' => 'select', 'options' => ['s' => 'Small', 'm' => 'm']]
        ]]]]);

        $content = $this->getContent(['model' => 'notes/first', 'fields' => ['tone', 'size']], props: $props);

        $this->assertSame(['light', 'full-bleed', 'zoom_in'], $content['fields'][0]['options']);
        $this->assertSame([['value' => 's', 'text' => 'Small'], ['value' => 'm', 'text' => 'm']], $content['fields'][1]['options']);
    }

    #[Test]
    public function names_the_hints_of_a_fieldset_by_key_for_a_block_read_by_id(): void
    {
        $block = $this->getContent(['model' => 'notes/first', 'id' => 'b1']);
        $hintKeys = ['predefinedSingleSelection', 'inlineWriter'];

        $this->assertSame($hintKeys, array_column($block['fieldsets']['heading']['fields'], 'hint'));
        $this->assertSame($hintKeys, array_keys($block['hints']));
    }

    #[Test]
    public function names_blueprint_instructions_by_key_and_spells_each_text_out_once(): void
    {
        $props = array_replace_recursive($this->props(), ['blueprints' => ['pages/note' => ['fields' => [
            'intro' => ['copilot' => ['instructions' => 'Open with a question.']],
            'faq' => ['type' => 'structure', 'fields' => ['question' => ['type' => 'text', 'copilot' => ['instructions' => 'End on a question mark.']]]],
            'links' => ['type' => 'entries', 'field' => ['type' => 'url', 'copilot' => ['instructions' => 'HTTPS only.']]],
            'body' => ['copilot' => ['instructions' => ' Open with a question. '], 'fieldsets' => [
                'callout' => ['name' => 'Callout', 'copilot' => ['instructions' => 'One sentence.'], 'fields' => ['text' => ['type' => 'text', 'copilot' => ['instructions' => 'No period at the end.']]]],
                'aside' => ['name' => 'Aside', 'fields' => ['text' => ['type' => 'text', 'copilot' => ['instructions' => 'Lowercase.']]]]
            ]]
        ]]]]);

        $content = $this->getContent(['model' => 'notes/first'], props: $props);
        $fields = array_column($content['fields'], null, 'name');

        $this->assertSame(['intro', 'intro'], [$fields['intro']['instructions'], $fields['body']['instructions']]);
        $this->assertSame('question', $fields['faq']['fields'][0]['instructions']);
        $this->assertSame('entry', $fields['links']['field']['instructions']);
        $this->assertSame('callout', $content['fieldsets']['callout']['instructions']);
        $this->assertSame(['text', 'text-2'], [$content['fieldsets']['callout']['fields'][0]['instructions'], $content['fieldsets']['aside']['fields'][0]['instructions']]);
        $this->assertArrayNotHasKey('instructions', $content['fieldsets']['heading']);
        $this->assertSame(
            ['intro' => 'Open with a question.', 'question' => 'End on a question mark.', 'entry' => 'HTTPS only.', 'callout' => 'One sentence.', 'text' => 'No period at the end.', 'text-2' => 'Lowercase.'],
            $content['instructions']
        );
    }

    #[Test]
    public function resolves_the_queries_of_blueprint_instructions_against_the_model(): void
    {
        $props = array_replace_recursive($this->props(), ['blueprints' => ['pages/note' => ['fields' => ['intro' => ['copilot' => ['instructions' => 'Match the tone of “{{ page.title }}” on {{ site.title }}.']]]]]]);

        $content = $this->getContent(['model' => 'notes/first', 'fields' => ['intro']], props: $props);

        $this->assertSame(['intro' => 'Match the tone of “First note” on Kirby Playground.'], $content['instructions']);
    }

    #[Test]
    public function returns_the_blueprint_instructions_of_a_block_type_with_its_fields_alone(): void
    {
        $props = array_replace_recursive(self::iconProps($this->props()), ['blueprints' => ['pages/note' => ['fields' => ['body' => ['fieldsets' => ['icon' => ['copilot' => ['instructions' => 'One icon per row.']]]]]]]]);

        $content = $this->getContent(['model' => 'notes/first'], props: $props);

        $this->assertSame(['type' => 'icon', 'name' => 'Icon'], $content['fieldsets']['icon']);
        $this->assertArrayNotHasKey('instructions', $content);

        $blockTypes = $this->getContent(['model' => 'notes/first', 'fieldsets' => ['icon']], props: $props);

        $this->assertSame('icon', $blockTypes['fieldsets']['icon']['instructions']);
        $this->assertSame(['icon' => 'One icon per row.'], $blockTypes['instructions']);
    }

    #[Test]
    public function returns_metaDescription_requested_by_its_camelcase_blueprint_key(): void
    {
        $props = array_replace_recursive($this->props(), ['blueprints' => ['pages/note' => ['fields' => ['metaDescription' => ['type' => 'text']]]]]);

        $content = $this->getContent(['model' => 'notes/first', 'fields' => ['metaDescription']], props: $props);

        $this->assertSame(['metadescription'], array_column($content['fields'], 'name'));
    }

    #[Test]
    public function returns_a_field_of_a_type_without_a_hint_as_not_writable(): void
    {
        $props = array_replace_recursive($this->props(), [
            'fields' => ['map' => PluginField::class],
            'blueprints' => ['pages/note' => ['fields' => ['location' => ['type' => 'map', 'label' => 'Location']]]],
            'site' => ['children' => [1 => ['children' => [['content' => ['location' => 'Berlin']]]]]]
        ]);

        $content = $this->getContent(['model' => 'notes/first', 'fields' => ['location']], props: $props);

        $this->assertSame([['name' => 'location', 'type' => 'map', 'label' => 'Location', 'writable' => false, 'value' => 'Berlin']], $content['fields']);
    }

    #[Test]
    public function rejects_an_unknown_field(): void
    {
        $result = $this->callTool('get_content', ['model' => 'notes/first', 'fields' => ['summary']], $this->props());

        $this->assertTrue($result['isError']);
        $this->assertSame('Unknown fields: summary. The fields are: intro, cover, related, body, author, sections.', $result['content'][0]['text']);
    }

    #[Test]
    public function leaves_out_the_fields_of_block_types_past_their_budget_and_returns_them_with_fieldsets(): void
    {
        $props = array_replace_recursive(self::iconProps($this->props()), ['blueprints' => ['pages/note' => ['fields' => ['body' => ['fieldsets' => ['icon' => ['description' => 'A pictogram.']]]]]]]);

        $content = $this->getContent(['model' => 'notes/first'], props: $props);

        $this->assertSame(['type' => 'icon', 'name' => 'Icon', 'description' => 'A pictogram.'], $content['fieldsets']['icon']);
        $this->assertSame(['type' => 'heading', 'name' => 'Heading'], $content['fieldsets']['heading']);
        $this->assertSame(
            ['Left out the fields of the block types to keep the result small. get_content with `fieldsets` returns the fields of the types you name; read them before you write a block of a type.'],
            $content['notices']
        );

        $blockTypes = $this->getContent(['model' => 'notes/first', 'fieldsets' => ['icon']], props: $props);

        $this->assertSame(['icon'], array_keys($blockTypes['fieldsets']));
        $this->assertCount(6_000, $blockTypes['fieldsets']['icon']['fields'][0]['options']);
        $this->assertArrayNotHasKey('fields', $blockTypes);
        $this->assertArrayNotHasKey('notices', $blockTypes);
    }

    #[Test]
    public function returns_the_requested_block_types_that_fit_and_names_the_ones_left_out(): void
    {
        $props = self::iconProps($this->props());

        $blockTypes = $this->getContent(['model' => 'notes/first', 'fieldsets' => ['image', 'icon', 'heading']], props: $props);

        $this->assertSame(['image', 'heading'], array_keys($blockTypes['fieldsets']));
        $this->assertSame(['Left out the block types icon to keep the result small. Call get_content with `fieldsets` again for them.'], $blockTypes['notices']);
    }

    #[Test]
    public function keeps_a_result_that_names_many_block_types_left_out_within_its_size(): void
    {
        $types = array_map(fn (int $index) => "section{$index}", range(1, 300));
        $fieldsets = array_map(fn (string $type) => ['name' => $type, 'fields' => ['text' => ['type' => 'text', 'help' => str_repeat('a', 300)]]], array_combine($types, $types));
        $props = array_replace_recursive($this->props(), ['blueprints' => ['pages/note' => ['fields' => ['body' => ['fieldsets' => $fieldsets]]]]]);

        $result = $this->callTool('get_content', ['model' => 'notes/first', 'fieldsets' => $types], $props);

        $this->assertLessThanOrEqual(80_000, strlen($result['content'][0]['text']));
        $this->assertStringStartsWith('Left out the block types section', $result['structuredContent']['notices'][0]);
    }

    #[Test]
    public function outlines_the_largest_values_of_a_large_result_and_reads_one_block_by_id(): void
    {
        $prepare = function (App $kirby) {
            $kirby->page('notes/first')->version('changes')->save([
                'title' => 'First note',
                'intro' => str_repeat('a', 1_000),
                'body' => json_encode([['id' => 'b1', 'type' => 'heading', 'isHidden' => false, 'content' => ['level' => 'h2', 'text' => str_repeat('a', 90_000)]]])
            ]);
        };
        $content = $this->getContent(['model' => 'notes/first'], $prepare);

        $this->assertSame(str_repeat('a', 1_000), $content['fields'][0]['value']);
        $this->assertArrayNotHasKey('value', $content['fields'][3]);
        $this->assertSame([['id' => 'b1', 'type' => 'heading', 'level' => 'h2', 'text' => str_repeat('a', 80) . '…']], $content['fields'][3]['outline']);
        $this->assertSame(
            ['Left out the values of body to keep the result small. Blocks and layout fields come as an outline instead: get_content with `id` returns one block, layout row, or layout column whole, with `fields` the whole value of one field at a time.'],
            $content['notices']
        );

        $body = $this->getContent(['model' => 'notes/first', 'fields' => ['body']], $prepare);
        $this->assertArrayHasKey('value', $body['fields'][0]);

        $block = $this->getContent(['model' => 'notes/first', 'id' => 'b1'], $prepare);
        $this->assertSame(['body', str_repeat('a', 90_000), ['heading']], [$block['field'], $block['item']['content']['text'], array_keys($block['fieldsets'])]);
    }

    #[Test]
    public function outlines_a_large_layout_value_by_its_rows_columns_and_blocks(): void
    {
        $content = $this->getContent(['model' => 'notes/first'], function (App $kirby) {
            $kirby->page('notes/first')->version('changes')->save([
                'title' => 'First note',
                'sections' => json_encode([['id' => 'l1', 'attrs' => [], 'columns' => [[
                    'id' => 'c1',
                    'width' => '1/2',
                    'blocks' => [['id' => 'b3', 'type' => 'image', 'isHidden' => false, 'content' => ['caption' => str_repeat('a', 90_000)]]]
                ]]]])
            ]);
        });

        $this->assertSame(
            [['id' => 'l1', 'columns' => [['id' => 'c1', 'width' => '1/2', 'blocks' => [['id' => 'b3', 'type' => 'image', 'text' => str_repeat('a', 80) . '…']]]]]],
            $content['fields'][5]['outline']
        );
    }

    #[Test]
    public function outlines_a_stored_block_of_a_type_in_excludedBlocks_with_its_text(): void
    {
        $props = array_replace_recursive($this->props(), ['options' => ['johannschopplich.copilot' => ['excludedBlocks' => ['heading']]]]);
        $content = $this->getContent(['model' => 'notes/first'], function (App $kirby) {
            $kirby->page('notes/first')->version('changes')->save([
                'title' => 'First note',
                'body' => json_encode([
                    ['id' => 'b1', 'type' => 'text', 'isHidden' => false, 'content' => ['text' => '<p>' . str_repeat('a', 90_000) . '</p>']],
                    ['id' => 'b2', 'type' => 'heading', 'isHidden' => false, 'content' => ['level' => 'h2', 'text' => 'Kept heading']]
                ])
            ]);
        }, $props);

        $this->assertSame(['id' => 'b2', 'type' => 'heading', 'level' => 'h2', 'text' => 'Kept heading'], $content['fields'][3]['outline'][1]);
    }

    #[Test]
    public function leaves_out_the_fields_of_block_types_past_their_budget_for_a_block_read_by_id(): void
    {
        $block = $this->getContent(['model' => 'notes/first', 'id' => 'b9'], function (App $kirby) {
            $kirby->page('notes/first')->version('changes')->save([
                'title' => 'First note',
                'body' => json_encode([['id' => 'b9', 'type' => 'icon', 'isHidden' => false, 'content' => ['icon' => 'pictogram-1']]])
            ]);
        }, self::iconProps($this->props()));

        $this->assertSame('pictogram-1', $block['item']['content']['icon']);
        $this->assertSame(['type' => 'icon', 'name' => 'Icon'], $block['fieldsets']['icon']);
        $this->assertSame(
            ['Left out the fields of the block types to keep the result small. get_content with `fieldsets` returns the fields of the types you name; read them before you write a block of a type.'],
            $block['notices']
        );
    }

    #[Test]
    public function outlines_a_layout_row_or_column_read_by_id_that_outgrows_the_result(): void
    {
        $prepare = function (App $kirby) {
            $kirby->page('notes/first')->version('changes')->save([
                'title' => 'First note',
                'sections' => json_encode([['id' => 'l1', 'attrs' => [], 'columns' => [
                    ['id' => 'c1', 'width' => '1/2', 'blocks' => [
                        ['id' => 'b3', 'type' => 'image', 'isHidden' => false, 'content' => ['caption' => str_repeat('a', 50_000)]],
                        ['id' => 'b5', 'type' => 'image', 'isHidden' => false, 'content' => ['caption' => str_repeat('c', 50_000)]]
                    ]],
                    ['id' => 'c2', 'width' => '1/2', 'blocks' => [['id' => 'b4', 'type' => 'image', 'isHidden' => false, 'content' => ['caption' => str_repeat('b', 50_000)]]]]
                ]]])
            ]);
        };

        $row = $this->getContent(['model' => 'notes/first', 'id' => 'l1'], $prepare);

        $this->assertArrayNotHasKey('item', $row);
        $this->assertSame(
            ['attrs' => [], 'columns' => [
                ['blocks' => [['id' => 'b3', 'type' => 'image', 'text' => str_repeat('a', 80) . '…'], ['id' => 'b5', 'type' => 'image', 'text' => str_repeat('c', 80) . '…']], 'id' => 'c1', 'width' => '1/2'],
                ['blocks' => [['id' => 'b4', 'type' => 'image', 'text' => str_repeat('b', 80) . '…']], 'id' => 'c2', 'width' => '1/2']
            ], 'id' => 'l1'],
            $row['outline']
        );
        $this->assertSame(
            ['Left out the blocks of the layout row to keep the result small. They come as an outline instead: get_content with the `id` of a block returns it whole.'],
            $row['notices']
        );

        $column = $this->getContent(['model' => 'notes/first', 'id' => 'c1'], $prepare);

        $this->assertSame($row['outline']['columns'][0], $column['outline']);
        $this->assertSame(
            ['Left out the blocks of the layout column to keep the result small. They come as an outline instead: get_content with the `id` of a block returns it whole.'],
            $column['notices']
        );

        $fittingResult = $this->getContent(['model' => 'notes/first', 'id' => 'c2'], $prepare);

        $this->assertSame(str_repeat('b', 50_000), $fittingResult['item']['blocks'][0]['content']['caption']);
    }

    #[Test]
    public function reads_the_content_of_a_file(): void
    {
        $content = $this->getContent(['model' => 'notes/first/photo.jpg']);
        $model = $content['model'];

        $this->assertStringStartsWith('https://example.com/media/pages/notes/first/', $model['url']);
        unset($model['url']);
        $this->assertSame(
            ['type' => 'file', 'id' => 'notes/first/photo.jpg', 'uuid' => 'file://photo-uuid', 'filename' => 'photo.jpg', 'template' => 'image'],
            $model
        );
        $this->assertSame([['name' => 'alt', 'value' => 'A lake at dawn']], array_map(
            fn (array $field) => ['name' => $field['name'], 'value' => $field['value']],
            $content['fields']
        ));
        $this->assertArrayNotHasKey('files', $content);
    }

    #[Test]
    public function reads_the_site(): void
    {
        $content = $this->getContent(['model' => 'site']);

        $this->assertSame(
            ['type' => 'site', 'id' => 'site', 'uuid' => 'site://', 'title' => 'Kirby Playground', 'url' => 'https://example.com'],
            $content['model']
        );
        $this->assertSame('https://example.com/panel/site', $content['panelUrl']);
        $this->assertSame([], $content['files']);
    }

    #[Test]
    public function caps_the_files_and_names_their_total(): void
    {
        $props = array_replace_recursive($this->props(), ['site' => ['files' => array_map(fn (int $i) => ['filename' => "photo-{$i}.jpg"], range(1, 101))]]);

        $content = $this->getContent(['model' => 'site'], props: $props);

        $this->assertCount(100, $content['files']);
        $this->assertSame(['Lists the first 100 of 101 files. find_files with `parent` lists the rest.'], $content['notices']);
    }

    #[Test]
    public function returns_the_info_fields_and_info_sections_of_all_tabs(): void
    {
        $props = array_replace_recursive($this->props(), [
            'blueprints' => [
                'site' => [
                    'tabs' => [
                        'content' => [
                            'fields' => [
                                'announcement' => ['type' => 'toggle'],
                                'announcementGuide' => ['type' => 'info', 'label' => 'Announcements', 'text' => 'Keep it to **one sentence**.', 'when' => ['announcement' => true]]
                            ]
                        ],
                        'seo' => [
                            'sections' => [
                                'seoGuide' => ['type' => 'info', 'label' => 'Search', 'text' => 'Write titles for people.']
                            ]
                        ]
                    ]
                ]
            ]
        ]);

        $content = $this->getContent(['model' => 'site'], props: $props);

        $this->assertSame([
            ['label' => 'Announcements', 'text' => 'Keep it to one sentence.', 'when' => ['announcement' => true]],
            ['label' => 'Search', 'text' => 'Write titles for people.']
        ], $content['info']);
    }

    #[Test]
    public function reads_a_language_and_links_the_panel_in_it(): void
    {
        // The German content goes in through `prepare`, since a secondary translation in the props makes the page fall back to the default blueprint.
        $content = $this->getContent(['model' => 'about', 'language' => 'de'], function (App $kirby) {
            $kirby->page('about')->version('latest')->save(['title' => 'Über uns', 'tagline' => 'Hallo'], 'de');
        }, self::languageProps());

        $this->assertSame('de', $content['language']);
        $this->assertSame('Über uns', $content['model']['title']);
        $this->assertSame(['Hallo', '10'], array_column($content['fields'], 'value'));
        $this->assertSame(['price' => true], array_column($content['fields'], 'disabled', 'name'));
        $this->assertSame('https://example.com/panel/pages/about?language=de', $content['panelUrl']);
        $this->assertArrayNotHasKey('notices', $content);
    }

    #[Test]
    public function names_no_changed_field_for_a_default_language_value_a_translation_copies(): void
    {
        $content = $this->getContent(['model' => 'about', 'language' => 'de'], function (App $kirby) {
            $page = $kirby->page('about');
            $page->version('latest')->save(['title' => 'Über uns'], 'de');
            // The Panel saves a translation with the default-language values it falls back on too.
            $page->version('changes')->save(['title' => 'Über uns, neu', 'tagline' => 'Hello'], 'de');
        }, self::languageProps());

        $this->assertSame(['title'], $content['changedFields']);
    }

    #[Test]
    public function notes_that_a_language_without_its_own_content_shows_the_default_language(): void
    {
        $content = $this->getContent(['model' => 'about', 'language' => 'de'], null, self::languageProps());

        $this->assertSame('Hello', $content['fields'][0]['value']);
        $this->assertSame(["The content isn't translated into Deutsch yet: the values are the default language's."], $content['notices']);
    }

    #[Test]
    public function notes_that_a_translation_with_only_unsaved_changes_isnt_published(): void
    {
        $content = $this->getContent(['model' => 'about', 'language' => 'de', 'published' => true], function (App $kirby) {
            $kirby->page('about')->version('changes')->save(['title' => 'Über uns'], 'de');
        }, self::languageProps());

        $this->assertSame(["The content isn't translated into Deutsch yet: the values are the default language's."], $content['notices']);
    }

    #[Test]
    #[DataProvider('unreachableModels')]
    public function reports_a_missing_or_inaccessible_model_as_no_page_or_file(string $model): void
    {
        $result = $this->callTool('get_content', ['model' => $model], $this->props());

        $this->assertTrue($result['isError']);
        $this->assertSame("Found no page or file \"{$model}\" the account may access. find_pages finds a page's ID, find_files a file's.", $result['content'][0]['text']);
    }

    public static function unreachableModels(): iterable
    {
        yield 'inaccessible page' => ['secret'];
        yield 'unknown address' => ['abot'];
        yield 'file UUID on an inaccessible page' => ['file://plan-uuid'];
        yield 'encoded slash to a file of an inaccessible page' => ['home/secret%2Fplan.jpg'];
    }

    #[Test]
    public function refuses_the_site_to_a_role_without_site_access(): void
    {
        $props = array_replace_recursive($this->props(), ['blueprints' => ['users/editor' => ['permissions' => ['site' => ['access' => false]]]]]);

        $result = $this->callTool('get_content', ['model' => 'site'], $props);

        $this->assertTrue($result['isError']);
        $this->assertSame('The site is not accessible', $result['content'][0]['text']);
    }

    #[Test]
    public function reads_a_file_by_a_path_with_capitalized_page_segments(): void
    {
        $this->assertSame('notes/first/photo.jpg', $this->getContent(['model' => 'Notes/First/photo.jpg'])['model']['id']);
    }

    #[Test]
    public function reads_a_file_with_a_plus_in_its_name_by_its_uuid(): void
    {
        $this->assertSame('home/lake+dawn.jpg', $this->getContent(['model' => 'file://lake-uuid'])['model']['id']);
    }

    private function getContent(array $arguments, Closure|null $prepare = null, array|null $props = null): array
    {
        $result = $this->callTool('get_content', $arguments, $props ?? $this->props(), $prepare);
        $this->assertFalse($result['isError'], $result['content'][0]['text']);

        return $result['structuredContent'];
    }

    /**
     * Adds a block type to `body` whose fields alone outgrow a result.
     */
    private static function iconProps(array $props): array
    {
        return array_replace_recursive($props, ['blueprints' => ['pages/note' => ['fields' => ['body' => ['fieldsets' => [
            'heading',
            'image',
            'icon' => ['name' => 'Icon', 'fields' => [
                'icon' => ['type' => 'select', 'options' => array_map(fn (int $index) => "pictogram-{$index}", range(1, 6_000))]
            ]]
        ]]]]]]);
    }

    private function props(): array
    {
        return [
            'site' => [
                'content' => ['title' => 'Kirby Playground'],
                'children' => [
                    [
                        'slug' => 'home',
                        'num' => 1,
                        'template' => 'home',
                        'content' => ['title' => 'Home', 'uuid' => 'home-uuid'],
                        'files' => [['filename' => 'lake+dawn.jpg', 'content' => ['uuid' => 'lake-uuid']]]
                    ],
                    [
                        'slug' => 'notes',
                        'content' => ['title' => 'Notes', 'uuid' => 'notes-uuid'],
                        'children' => [
                            [
                                'slug' => 'first',
                                'num' => 1,
                                'template' => 'note',
                                'content' => [
                                    'title' => 'First note',
                                    'uuid' => 'first-uuid',
                                    'intro' => 'Hello',
                                    'cover' => "- file://photo-uuid\n",
                                    'related' => "- page://home-uuid\n",
                                    'body' => json_encode([
                                        ['id' => 'b1', 'type' => 'heading', 'isHidden' => false, 'content' => ['text' => 'Welcome']],
                                        ['id' => 'b2', 'type' => 'image', 'isHidden' => false, 'content' => ['image' => ['file://photo-uuid']]]
                                    ]),
                                    'author' => "- user://grace\n",
                                    'sections' => json_encode([[
                                        'id' => 'l1',
                                        'attrs' => [],
                                        'columns' => [[
                                            'id' => 'c1',
                                            'width' => '1/1',
                                            'blocks' => [['id' => 'b3', 'type' => 'image', 'isHidden' => false, 'content' => ['image' => ['file://photo-uuid']]]]
                                        ]]
                                    ]])
                                ],
                                'files' => [
                                    ['filename' => 'photo.jpg', 'template' => 'image', 'content' => ['uuid' => 'photo-uuid', 'alt' => 'A lake at dawn']],
                                    ['filename' => 'invoice.pdf', 'template' => 'hidden']
                                ]
                            ]
                        ]
                    ],
                    [
                        'slug' => 'secret',
                        'num' => 2,
                        'template' => 'secret',
                        'content' => ['title' => 'Secret'],
                        'files' => [['filename' => 'plan.jpg', 'content' => ['uuid' => 'plan-uuid']]]
                    ]
                ]
            ],
            'blueprints' => [
                'pages/note' => [
                    'fields' => [
                        'intro' => ['type' => 'text', 'label' => 'Intro'],
                        'cover' => ['type' => 'files', 'multiple' => false],
                        'related' => ['type' => 'pages'],
                        'body' => ['type' => 'blocks', 'fieldsets' => ['heading', 'image']],
                        'author' => ['type' => 'users'],
                        'sections' => ['type' => 'layout', 'fieldsets' => ['image']]
                    ]
                ],
                'pages/secret' => ['options' => ['access' => false]],
                'files/image' => [
                    'fields' => [
                        'alt' => ['type' => 'text']
                    ]
                ],
                'files/hidden' => ['options' => ['list' => false]],
                'users/editor' => ['name' => 'editor', 'title' => 'Editor']
            ],
            'users' => [
                1 => ['id' => 'grace', 'email' => 'grace@example.com', 'name' => 'Grace', 'role' => 'editor']
            ]
        ];
    }

    private static function languageProps(): array
    {
        return [
            'options' => ['languages' => true],
            'languages' => [
                ['code' => 'en', 'name' => 'English', 'default' => true],
                ['code' => 'de', 'name' => 'Deutsch']
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'about',
                        'template' => 'about',
                        'translations' => [
                            ['code' => 'en', 'content' => ['title' => 'About', 'tagline' => 'Hello', 'price' => '10']]
                        ]
                    ]
                ]
            ],
            'blueprints' => [
                'pages/about' => [
                    'fields' => [
                        'tagline' => ['type' => 'text'],
                        'price' => ['type' => 'text', 'translate' => false]
                    ]
                ]
            ]
        ];
    }
}
