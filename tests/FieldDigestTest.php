<?php

declare(strict_types = 1);

use JohannSchopplich\Copilot\FieldDigest;
use Kirby\Cms\App;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class FieldDigestTest extends ApiRouteTestCase
{
    private const PLAYGROUND_BLUEPRINTS = __DIR__ . '/../playground/site/blueprints';

    #[Test]
    public function describes_a_text_field_with_its_help_as_plain_text(): void
    {
        $digest = FieldDigest::for($this->playgroundApp()->page('product'))['fields'];

        $this->assertSame([
            'name' => 'price',
            'type' => 'text',
            'label' => 'Price',
            'help' => 'Product pricing information',
            'required' => false,
            'translate' => true,
            'disabled' => false,
            'hint' => 'single-line plain text without line breaks or formatting'
        ], self::findField($digest, 'price'));
    }

    #[Test]
    public function lists_the_options_of_a_select_field(): void
    {
        $digest = FieldDigest::for($this->playgroundApp()->page('product'))['fields'];
        $category = self::findField($digest, 'category');

        $this->assertSame('the value of one of the options', $category['hint']);
        $this->assertSame(
            ['value' => 'Electronics', 'text' => 'Electronics'],
            $category['options'][0]
        );
    }

    #[Test]
    public function lists_an_ampersand_and_an_apostrophe_in_a_queried_option_text_unescaped(): void
    {
        $page = self::bootApp([
            'blueprints' => ['pages/default' => ['fields' => ['category' => ['type' => 'radio', 'options' => ['type' => 'query', 'query' => 'site.children.not(page)', 'value' => '{{ item.slug }}', 'text' => '{{ item.title }}']]]]],
            'site' => ['children' => [['slug' => 'test'], ['slug' => 'news', 'content' => ['title' => "Editor's News & Events"]]]]
        ])->page('test');

        $this->assertSame([['value' => 'news', 'text' => "Editor's News & Events"]], FieldDigest::for($page)['fields'][0]['options']);
    }

    #[Test]
    public function names_the_link_types_a_link_field_narrows_to(): void
    {
        $page = self::bootApp([
            'blueprints' => ['pages/default' => ['fields' => ['cta' => ['type' => 'link', 'options' => ['url', 'page']], 'source' => ['type' => 'link']]]],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $this->assertSame([
            'name' => 'cta',
            'type' => 'link',
            'label' => 'Cta',
            'required' => false,
            'translate' => true,
            'disabled' => false,
            'hint' => 'a link: a page (page://...) or a file (file://...) by its UUID, an external URL (https://...), an email address (mailto:...), a phone number (tel:...), or an anchor (#section)',
            'linkTypes' => ['url', 'page']
        ], FieldDigest::for($page)['fields'][0]);
        $this->assertArrayNotHasKey('linkTypes', FieldDigest::for($page)['fields'][1]);
    }

    #[Test]
    public function describes_the_sub_fields_of_a_structure_field(): void
    {
        $digest = FieldDigest::for($this->playgroundApp()->page('product'))['fields'];
        $features = self::findField($digest, 'features');

        $this->assertSame('structure', $features['type']);
        $this->assertSame(['title', 'description', 'icon'], array_column($features['fields'], 'name'));
        $this->assertSame(
            FieldDigest::hints()['writer'],
            self::findField($features['fields'], 'description')['hint']
        );
    }

    #[Test]
    public function describes_each_fieldset_of_a_blocks_field(): void
    {
        $digest = FieldDigest::for($this->playgroundApp()->page('article'));
        $content = self::findField($digest['fields'], 'content');

        $this->assertSame('blocks', $content['type']);
        $this->assertSame(
            ['heading', 'text', 'quote', 'image', 'list', 'code', 'related-pages'],
            $content['fieldsets']
        );

        $relatedPages = $digest['fieldsets']['related-pages'];
        $this->assertSame('related-pages', $relatedPages['type']);
        $this->assertSame('Related Pages', $relatedPages['name']);
        $this->assertContains('style', array_column($relatedPages['fields'], 'name'));
    }

    #[Test]
    public function resolves_query_options_against_the_model(): void
    {
        $relatedPages = FieldDigest::for($this->playgroundApp()->page('article'))['fieldsets']['related-pages'];

        $this->assertSame(
            ['article', 'landing', 'product'],
            array_column(self::findField($relatedPages['fields'], 'source')['options'], 'value')
        );
    }

    #[Test]
    public function merges_the_fields_of_all_tabs_of_a_fieldset(): void
    {
        $hero = FieldDigest::for($this->playgroundApp()->page('landing'))['fieldsets']['hero'];

        $this->assertContains('title', array_column($hero['fields'], 'name'));
        $this->assertContains('text_alignment', array_column($hero['fields'], 'name'));
    }

    #[Test]
    public function lists_the_column_layouts_of_a_layout_field(): void
    {
        $layout = self::findField(FieldDigest::for($this->playgroundApp()->page('landing'))['fields'], 'layout');

        $this->assertSame([['1/1'], ['1/2', '1/2']], array_slice($layout['layouts'], 0, 2));
        $this->assertContains('faq', $layout['fieldsets']);
    }

    #[Test]
    public function describes_a_fieldset_shared_by_two_fields_once(): void
    {
        $page = self::bootApp([
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'intro' => ['type' => 'blocks', 'fieldsets' => ['heading', 'text']],
                        'body' => ['type' => 'blocks', 'fieldsets' => ['text', 'quote']]
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $digest = FieldDigest::for($page);

        $this->assertSame([['heading', 'text'], ['text', 'quote']], array_column($digest['fields'], 'fieldsets'));
        $this->assertSame(['heading', 'text', 'quote'], array_keys($digest['fieldsets']));
    }

    #[Test]
    public function describes_a_block_type_with_the_description_of_its_blueprint(): void
    {
        $page = self::bootApp([
            'blueprints' => [
                'blocks/teaser' => ['name' => 'Teaser', 'description' => ['en' => 'One sentence that links to another page.'], 'fields' => ['text' => ['type' => 'text']]],
                'pages/default' => [
                    'fields' => [
                        'body' => ['type' => 'blocks', 'fieldsets' => ['teaser', 'text']]
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $fieldsets = FieldDigest::for($page)['fieldsets'];

        $this->assertSame('One sentence that links to another page.', $fieldsets['teaser']['description']);
    }

    #[Test]
    public function hides_the_block_types_in_excludedBlocks(): void
    {
        $page = self::bootApp([
            'options' => ['johannschopplich.copilot' => ['excludedBlocks' => ['quote']]],
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'body' => ['type' => 'blocks', 'fieldsets' => ['text', 'quote']],
                        'aside' => ['type' => 'blocks', 'fieldsets' => ['heading']]
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $digest = FieldDigest::for($page);

        $this->assertSame([['text'], ['heading']], array_column($digest['fields'], 'fieldsets'));
        $this->assertSame(['text', 'heading'], array_keys($digest['fieldsets']));
        $this->assertSame([['quote']], array_column($digest['fields'], 'hiddenFieldsets'));
        $this->assertSame(['text', 'citation'], array_column($digest['hiddenFieldsets']['quote']['fields'], 'name'));
    }

    #[Test]
    public function hides_a_block_type_with_copilot_false(): void
    {
        $page = self::bootApp([
            'blueprints' => [
                'blocks/divider' => ['name' => 'Divider', 'copilot' => false, 'fields' => ['style' => ['type' => 'text']]],
                'pages/default' => [
                    'fields' => [
                        'body' => ['type' => 'blocks', 'fieldsets' => ['text', 'divider']]
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $digest = FieldDigest::for($page);

        $this->assertSame(['text'], array_keys($digest['fieldsets']));
        $this->assertSame(['divider'], array_keys($digest['hiddenFieldsets']));
    }

    #[Test]
    public function hides_the_block_types_nested_in_a_hidden_one(): void
    {
        $page = self::bootApp([
            'options' => ['johannschopplich.copilot' => ['excludedBlocks' => ['columns']]],
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'body' => [
                            'type' => 'blocks',
                            'fieldsets' => [
                                'columns' => ['name' => 'Columns', 'fields' => ['blocks' => ['type' => 'blocks', 'fieldsets' => ['text' => ['name' => 'Lead', 'fields' => ['text' => ['type' => 'textarea']]]]]]],
                                'text'
                            ]
                        ]
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $digest = FieldDigest::for($page);

        $this->assertSame(['text'], array_keys($digest['fieldsets']));
        $this->assertSame('Lead', $digest['hiddenFieldsets']['text']['name']);
    }

    #[Test]
    public function keys_a_fieldset_that_a_field_defines_differently_apart(): void
    {
        $page = self::bootApp([
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'intro' => ['type' => 'blocks', 'fieldsets' => ['text']],
                        'body' => [
                            'type' => 'blocks',
                            'fieldsets' => [
                                'text' => ['name' => 'Lead', 'fields' => ['text' => ['type' => 'textarea']]]
                            ]
                        ]
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $digest = FieldDigest::for($page);

        $this->assertSame([['text'], ['text-2']], array_column($digest['fields'], 'fieldsets'));
        $this->assertSame('text', $digest['fieldsets']['text-2']['type']);
        $this->assertSame('Lead', $digest['fieldsets']['text-2']['name']);
    }

    #[Test]
    public function skips_fields_without_a_value_and_hidden_fields(): void
    {
        $page = self::bootApp([
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'intro' => ['type' => 'info', 'text' => 'Welcome'],
                        'section' => ['type' => 'headline'],
                        'secret' => ['type' => 'hidden'],
                        'body' => ['type' => 'textarea']
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $this->assertSame(['body'], array_column(FieldDigest::for($page)['fields'], 'name'));
    }

    #[Test]
    public function leaves_out_a_field_with_copilot_false(): void
    {
        $page = self::bootApp([
            'fields' => ['locator' => PluginField::class],
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'body' => ['type' => 'blocks', 'fieldsets' => [
                            'card' => ['fields' => ['text' => ['type' => 'text'], 'tone' => ['type' => 'select', 'options' => ['light', 'dark'], 'copilot' => false]]]
                        ]],
                        'links' => ['type' => 'structure', 'fields' => ['url' => ['type' => 'url'], 'style' => ['type' => 'text', 'copilot' => false]]],
                        'theme' => ['type' => 'text', 'copilot' => false],
                        'map' => ['type' => 'locator', 'copilot' => false]
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $digest = FieldDigest::for($page);

        $this->assertSame(['body', 'links'], array_column($digest['fields'], 'name'));
        $this->assertSame(['text'], array_column($digest['fieldsets']['card']['fields'], 'name'));
        $this->assertSame(['url'], array_column($digest['fields'][1]['fields'], 'name'));
        $this->assertSame([], $digest['unhinted']);
    }

    #[Test]
    public function leaves_out_a_field_and_hides_a_block_type_with_copilot_agents_false_but_not_with_copilot_generate_false(): void
    {
        $page = self::bootApp([
            'blueprints' => [
                'blocks/divider' => ['name' => 'Divider', 'copilot' => ['agents' => false], 'fields' => ['style' => ['type' => 'text']]],
                'blocks/spacer' => ['name' => 'Spacer', 'copilot' => ['generate' => false], 'fields' => ['size' => ['type' => 'text']]],
                'pages/default' => [
                    'fields' => [
                        'body' => ['type' => 'blocks', 'fieldsets' => ['divider', 'spacer']],
                        'theme' => ['type' => 'text', 'copilot' => ['agents' => false]],
                        'tone' => ['type' => 'text', 'copilot' => ['generate' => false]]
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $digest = FieldDigest::for($page);

        $this->assertSame(['body', 'tone'], array_column($digest['fields'], 'name'));
        $this->assertSame(['spacer'], array_keys($digest['fieldsets']));
    }

    #[Test]
    public function describes_reference_fields_as_uuid_lists(): void
    {
        $kirby = self::bootApp([
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'cover' => ['type' => 'files', 'multiple' => false, 'query' => 'page.images'],
                        'related' => ['type' => 'pages', 'query' => 'site.find("notes").children'],
                        'authors' => ['type' => 'users', 'max' => 3]
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]],
            'users' => [
                ['id' => 'ada', 'email' => 'ada@example.com', 'name' => 'Ada', 'role' => 'admin'],
                ['id' => 'grace', 'email' => 'grace@example.com', 'role' => 'admin']
            ]
        ]);
        $kirby->impersonate('ada');

        $digest = FieldDigest::for($kirby->page('test'))['fields'];

        $this->assertSame(
            ['a list of file UUIDs (file://...)', 'a list of page UUIDs (page://...)', 'a list of user UUIDs (user://...)'],
            array_column($digest, 'hint')
        );
        $this->assertSame([1, null, 3], array_map(fn (array $field) => $field['max'] ?? null, $digest));
        $this->assertSame(['page.images', 'site.find("notes").children'], [$digest[0]['query'], $digest[1]['query']]);
        $this->assertSame([['value' => 'user://ada', 'text' => 'Ada'], ['value' => 'user://grace', 'text' => 'grace@example.com']], $digest[2]['options']);
    }

    #[Test]
    public function offers_users_by_id_without_uuids(): void
    {
        $kirby = self::bootApp([
            'options' => ['content' => ['uuid' => false]],
            'blueprints' => ['pages/default' => ['fields' => ['authors' => ['type' => 'users']]]],
            'site' => ['children' => [['slug' => 'test']]],
            'users' => [['id' => 'ada', 'email' => 'ada@example.com', 'role' => 'admin']]
        ]);
        $kirby->impersonate('ada');

        $this->assertSame('ada', FieldDigest::for($kirby->page('test'))['fields'][0]['options'][0]['value']);
    }

    #[Test]
    public function names_the_marks_and_nodes_a_writer_field_narrows_to(): void
    {
        $page = self::bootApp([
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'text' => ['type' => 'writer'],
                        'teaser' => ['type' => 'writer', 'marks' => ['bold', 'link'], 'nodes' => false, 'headings' => [2, 3]]
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        [$text, $teaser] = FieldDigest::for($page)['fields'];

        $this->assertSame([], array_intersect_key($text, ['marks' => 0, 'nodes' => 0, 'headings' => 0]));
        $this->assertSame(['marks' => ['bold', 'link'], 'nodes' => false, 'headings' => [2, 3]], array_intersect_key($teaser, ['marks' => 0, 'nodes' => 0, 'headings' => 0]));
    }

    #[Test]
    public function skips_the_title_slug_and_uuid_fields(): void
    {
        $page = self::bootApp([
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'title' => ['type' => 'text'],
                        'slug' => ['type' => 'slug'],
                        'uuid' => ['type' => 'text'],
                        'body' => ['type' => 'textarea']
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $this->assertSame(['body'], array_column(FieldDigest::for($page)['fields'], 'name'));
    }

    #[Test]
    public function resolves_a_custom_field_type_to_its_base_type(): void
    {
        $page = self::bootApp([
            'fields' => [
                'headline-text' => CustomTextField::class
            ],
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'heading' => ['type' => 'headline-text']
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $this->assertSame('text', FieldDigest::for($page)['fields'][0]['type']);
    }

    #[Test]
    public function coreType_keeps_markdown_although_its_class_extends_a_core_field(): void
    {
        self::bootApp(['fields' => ['markdown' => MarkdownField::class]]);

        $this->assertSame('markdown', FieldDigest::coreType('markdown'));
    }

    #[Test]
    public function coreType_keeps_an_unregistered_type(): void
    {
        self::bootApp();

        $this->assertSame('unregistered', FieldDigest::coreType('unregistered'));
    }

    #[Test]
    public function picks_the_hint_variant_from_the_field_props(): void
    {
        $page = self::bootApp([
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'teaser' => ['type' => 'writer', 'inline' => true],
                        'start' => ['type' => 'date', 'time' => true],
                        'rating' => ['type' => 'range', 'min' => 1, 'max' => 5],
                        'keywords' => ['type' => 'tags'],
                        'topics' => ['type' => 'checkboxes', 'options' => ['news', 'events']],
                        'topicTags' => ['type' => 'tags', 'options' => ['news', 'events']],
                        'links' => ['type' => 'entries', 'field' => 'url', 'max' => 3],
                        'accent' => ['type' => 'color'],
                        'shade' => ['type' => 'color', 'format' => 'hsl']
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $this->assertSame([
            'inlineWriter',
            'dateWithTime',
            'number',
            'multipleSelection',
            'predefinedMultipleSelection',
            'openMultipleSelection',
            'entries',
            'hexColor',
            'hslColor'
        ], array_map(fn (string $hint) => array_search($hint, FieldDigest::hints(), true), array_column(FieldDigest::for($page)['fields'], 'hint')));
    }

    #[Test]
    public function hints_a_select_field_with_numeric_option_values_at_its_predefined_options(): void
    {
        $page = self::bootApp([
            'blueprints' => ['pages/default' => ['fields' => ['columns' => ['type' => 'select', 'options' => [1, 2, 3]]]]],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $this->assertSame('the value of one of the options', FieldDigest::for($page)['fields'][0]['hint']);
    }

    #[Test]
    public function keeps_the_condition_and_input_guidance_of_a_field(): void
    {
        $page = self::bootApp([
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'registrationOpen' => ['type' => 'toggle'],
                        'registrationUrl' => [
                            'type' => 'text',
                            'when' => ['registrationOpen' => true],
                            'placeholder' => 'events/summer',
                            'before' => 'https://tickets.example.com/',
                            'after' => '/register',
                            'pattern' => '[a-z0-9/-]+'
                        ]
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $this->assertSame(
            ['when' => ['registrationopen' => true], 'placeholder' => 'events/summer', 'before' => 'https://tickets.example.com/', 'after' => '/register', 'pattern' => '[a-z0-9/-]+'],
            array_intersect_key(FieldDigest::for($page)['fields'][1], array_flip(['when', 'placeholder', 'before', 'after', 'pattern']))
        );
    }

    #[Test]
    public function leaves_out_the_placeholder_kirby_fills_in_for_the_field_type(): void
    {
        $page = self::bootApp([
            'fields' => [
                'rating' => SourcedTextField::class
            ],
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'category' => ['type' => 'select', 'options' => ['news' => 'News']],
                        'website' => ['type' => 'url'],
                        'contact' => ['type' => 'email', 'placeholder' => 'press@example.com'],
                        'score' => ['type' => 'rating', 'source' => 'reviews', 'placeholder' => 'Rate it']
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $this->assertSame([null, null, 'press@example.com', 'Rate it'], array_map(fn (array $field) => $field['placeholder'] ?? null, FieldDigest::for($page)['fields']));
    }

    #[Test]
    public function lists_the_info_texts_of_a_structure_a_fieldset_and_layout_settings(): void
    {
        $page = self::bootApp([
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'faq' => ['type' => 'structure', 'fields' => ['faqGuide' => ['type' => 'info', 'text' => 'One question per row.'], 'question' => ['type' => 'text']]],
                        'body' => ['type' => 'blocks', 'fieldsets' => ['teaser' => ['fields' => ['teaserGuide' => ['type' => 'info', 'text' => 'Under 160 characters.'], 'text' => ['type' => 'text']]]]],
                        'layout' => ['type' => 'layout', 'settings' => ['fields' => ['settingsGuide' => ['type' => 'info', 'text' => 'Dark rows sparingly.'], 'background' => ['type' => 'text']]]]
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $digest = FieldDigest::for($page);
        [$faq, , $layout] = $digest['fields'];

        $this->assertSame(
            ['One question per row.', 'Under 160 characters.', 'Dark rows sparingly.'],
            [$faq['info'][0]['text'], $digest['fieldsets']['teaser']['info'][0]['text'], $layout['info'][0]['text']]
        );
    }

    #[Test]
    public function leaves_out_blank_and_non_string_blueprint_instructions(): void
    {
        $page = self::bootApp([
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'title2' => ['type' => 'text', 'copilot' => ['instructions' => '  ']],
                        'teaser' => ['type' => 'text', 'copilot' => ['instructions' => ['en' => 'Short.']]],
                        'tone' => ['type' => 'text', 'copilot' => ['generate' => false, 'instructions' => "Formal.\n"]]
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $digest = FieldDigest::for($page);

        $this->assertSame([null, null, 'Formal.'], array_map(fn (array $field) => $field['instructions'] ?? null, $digest['fields']));
    }

    #[Test]
    public function leaves_out_an_info_text_with_copilot_false_or_copilot_agents_false(): void
    {
        $page = self::bootApp([
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'hidden' => ['type' => 'info', 'text' => 'Hidden.', 'copilot' => false],
                        'panelOnly' => ['type' => 'info', 'text' => 'For editors.', 'copilot' => ['agents' => false]],
                        'shown' => ['type' => 'info', 'text' => 'For agents too.', 'copilot' => ['generate' => false]]
                    ]
                ]
            ],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $this->assertSame(['For agents too.'], array_column(FieldDigest::for($page)['info'], 'text'));
    }

    #[Test]
    public function keeps_a_negative_info_text_but_leaves_out_the_error_field_of_a_nested_copilot_field(): void
    {
        $page = self::bootApp([
            'blueprints' => ['pages/default' => ['fields' => ['links' => ['type' => 'structure', 'fields' => [
                'url' => ['type' => 'url'],
                'warning' => ['type' => 'info', 'theme' => 'negative', 'text' => 'No tracking links.'],
                'copilot' => ['type' => 'copilot', 'field' => 'url']
            ]]]]],
            'site' => ['children' => [['slug' => 'test']]]
        ])->page('test');

        $this->assertSame(['No tracking links.'], array_column(FieldDigest::for($page)['fields'][0]['info'], 'text'));
    }

    #[Test]
    public function disables_an_untranslatable_field_in_a_secondary_language(): void
    {
        $page = $this->multilangApp()->page('event');

        $this->assertFalse(self::findField(FieldDigest::for($page, 'en')['fields'], 'price')['disabled']);
        $this->assertTrue(self::findField(FieldDigest::for($page, 'de')['fields'], 'price')['disabled']);
        $this->assertFalse(self::findField(FieldDigest::for($page, 'de')['fields'], 'tagline')['disabled']);
    }

    #[Test]
    public function keeps_a_translatable_structure_field_enabled_in_a_secondary_language(): void
    {
        $digest = FieldDigest::for($this->multilangApp()->page('product'), 'de')['fields'];
        $features = self::findField($digest, 'features');

        $this->assertFalse($features['disabled']);
        $this->assertSame(['title', 'description', 'icon'], array_column($features['fields'], 'name'));
    }

    private function playgroundApp(): App
    {
        return self::bootApp([
            'roots' => ['blueprints' => self::PLAYGROUND_BLUEPRINTS],
            'site' => [
                'children' => [
                    ['slug' => 'article', 'template' => 'article', 'content' => ['title' => 'Article']],
                    ['slug' => 'landing', 'template' => 'landing', 'content' => ['title' => 'Landing']],
                    ['slug' => 'product', 'template' => 'product', 'content' => ['title' => 'Product']]
                ]
            ]
        ]);
    }

    private function multilangApp(): App
    {
        return self::bootApp([
            'roots' => ['blueprints' => self::PLAYGROUND_BLUEPRINTS],
            'options' => ['languages' => true],
            'languages' => [
                ['code' => 'en', 'name' => 'English', 'default' => true],
                ['code' => 'de', 'name' => 'Deutsch']
            ],
            'blueprints' => [
                'pages/event' => [
                    'fields' => [
                        'price' => ['type' => 'text', 'translate' => false],
                        'tagline' => ['type' => 'text']
                    ]
                ]
            ],
            'site' => [
                'children' => [
                    ['slug' => 'event', 'template' => 'event'],
                    ['slug' => 'product', 'template' => 'product']
                ]
            ]
        ]);
    }

    private static function findField(array $fields, string $name): array
    {
        foreach ($fields as $field) {
            if ($field['name'] === $name) {
                return $field;
            }
        }

        throw new OutOfBoundsException("No field named \"{$name}\"");
    }
}
