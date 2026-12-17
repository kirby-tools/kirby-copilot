<?php

declare(strict_types = 1);

use Kirby\Exception\InvalidArgumentException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class ContextRouteTest extends ApiRouteTestCase
{
    private function callContextRoute(array $options): mixed
    {
        return $this->callRoute(self::bootApp(['options' => $options]), '__copilot__/context');
    }

    private static function buildConfigWithOverride(string $path, mixed $value): array
    {
        $keys = explode('.', $path);
        $override = $value;
        foreach (array_reverse($keys) as $key) {
            $override = [$key => $override];
        }

        return array_replace_recursive(
            ['providers' => ['openai' => ['apiKey' => 'test-key']]],
            $override,
        );
    }

    private static function readConfigPath(array $config, string $path): mixed
    {
        foreach (explode('.', $path) as $key) {
            if (!is_array($config) || !array_key_exists($key, $config)) {
                return null;
            }
            $config = $config[$key];
        }
        return $config;
    }

    #[Test]
    public function invalid_enum_throws_in_debug_mode(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessageMatches('/Invalid reasoningEffort: ultra\. Must be one of: /');

        $this->callContextRoute([
            'debug' => true,
            'johannschopplich.copilot' => self::buildConfigWithOverride('reasoningEffort', 'ultra'),
        ]);
    }

    /** @return array<string, array{0: string, 1: mixed, 2: string|null}> */
    public static function invalidEnumFallbacks(): array
    {
        return [
            'reasoningEffort falls back to null' => ['reasoningEffort', 'ultra', null],
            'logLevel falls back to warn'        => ['logLevel',        'trace', 'warn'],
        ];
    }

    #[Test]
    #[DataProvider('invalidEnumFallbacks')]
    public function invalid_enum_falls_back_without_debug(string $path, mixed $value, string|null $expected): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => self::buildConfigWithOverride($path, $value),
        ]);

        $this->assertSame($expected, self::readConfigPath($response['config'], $path));
    }

    #[Test]
    public function throws_for_an_unknown_provider_without_debug(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('Unknown provider "bogus"');

        $this->callContextRoute([
            'johannschopplich.copilot' => self::buildConfigWithOverride('provider', 'bogus'),
        ]);
    }

    #[Test]
    public function drops_an_invalid_providers_openai_api_without_debug(): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => [
                'providers' => [
                    'openai' => [
                        'apiKey' => 'test-key',
                        'api' => 'bogus',
                    ],
                ],
            ],
        ]);

        $this->assertArrayNotHasKey('api', $response['config']['providers']['openai']);
    }

    #[Test]
    public function keeps_valid_enum_values(): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => [
                'provider' => 'anthropic',
                'reasoningEffort' => 'xhigh',
                'logLevel' => 'debug',
                'providers' => [
                    'openai' => [
                        'apiKey' => 'test-key',
                        'api' => 'chat',
                    ],
                ],
            ],
        ]);

        $this->assertSame('anthropic', $response['config']['provider']);
        $this->assertSame('xhigh', $response['config']['reasoningEffort']);
        $this->assertSame('debug', $response['config']['logLevel']);
        $this->assertSame('chat', $response['config']['providers']['openai']['api']);
    }

    #[Test]
    public function tells_the_panel_whether_agents_are_on(): void
    {
        $this->assertTrue($this->callContextRoute(['johannschopplich.copilot' => ['agents' => true]])['config']['agents']);
        $this->assertFalse($this->callContextRoute(['johannschopplich.copilot' => []])['config']['agents']);
    }

    #[Test]
    public function defaults_fill_in_missing_config(): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => [],
        ]);

        $this->assertSame('google', $response['config']['provider']);
        // No `reasoningEffort`: the Panel's `DEFAULT_REASONING_EFFORT` owns that default.
        $this->assertNull($response['config']['reasoningEffort']);
        $this->assertSame('warn', $response['config']['logLevel']);
        // No `completionModel`: the Panel's `PROVIDER_REGISTRY` owns that default
        // so it can keep the fallback on the same AI gateway as the primary model.
        $this->assertSame([
            'openai'    => ['hasApiKey' => false, 'model' => 'gpt-6.2-sol'],
            'google'    => ['hasApiKey' => false, 'model' => 'gemini-4-hydrogen'],
            'anthropic' => ['hasApiKey' => false, 'model' => 'claude-sonnet-5-5'],
            'mistral'   => ['hasApiKey' => false, 'model' => 'mistral-medium-latest'],
        ], $response['config']['providers']);
    }

    #[Test]
    public function uppercase_provider_keys_still_receive_model_defaults(): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => [
                'providers' => ['OpenAI' => ['apiKey' => 'test-key']],
            ],
        ]);

        $this->assertSame(
            ['hasApiKey' => true, 'model' => 'gpt-6.2-sol'],
            $response['config']['providers']['openai'],
        );
    }

    #[Test]
    public function provider_keys_that_differ_only_in_case_throw_in_debug_mode(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessageMatches('/Conflicting provider keys: openai/');

        $this->callContextRoute([
            'debug' => true,
            'johannschopplich.copilot' => [
                'providers' => [
                    'OpenAI' => ['apiKey' => 'test-key'],
                    'openai' => ['model' => 'gpt-6.2-sol'],
                ],
            ],
        ]);
    }

    #[Test]
    public function mistyped_option_throws_in_debug_mode(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessageMatches('/Invalid providers\.openai: expected array, got string/');

        $this->callContextRoute([
            'debug' => true,
            'johannschopplich.copilot' => self::buildConfigWithOverride('providers.openai', 'test-key'),
        ]);
    }

    /** @return array<string, array{0: string, 1: mixed, 2: string, 3: mixed}> */
    public static function mistypedOptionFallbacks(): array
    {
        return [
            'providers'        => ['providers',        'openai',   'providers.openai.model', 'gpt-6.2-sol'],
            'providers.openai' => ['providers.openai', 'test-key', 'providers.openai.model', 'gpt-6.2-sol'],
            'completion'       => ['completion',       'yes',      'completion',             ['debounce' => 1000]],
            'promptTemplates'  => ['promptTemplates',  'nope',     'promptTemplates',        []],
            'skills'           => ['skills',           'nope',     'skills',                 []],
        ];
    }

    #[Test]
    #[DataProvider('mistypedOptionFallbacks')]
    public function mistyped_option_falls_back_without_debug(
        string $path,
        mixed $value,
        string $observedPath,
        mixed $expected,
    ): void {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => self::buildConfigWithOverride($path, $value),
        ]);

        $this->assertSame($expected, self::readConfigPath($response['config'], $observedPath));
    }

    /** @return array<string, array{0: array<string, mixed>}> */
    public static function invalidSkillEntries(): array
    {
        return [
            'missing id'           => [['label' => 'x', 'instructions' => 'y']],
            'missing label'        => [['id' => 'a', 'instructions' => 'y']],
            'missing instructions' => [['id' => 'a', 'label' => 'x']],
            'blank id'             => [['id' => '   ', 'label' => 'x', 'instructions' => 'y']],
            'blank label'          => [['id' => 'a', 'label' => '   ', 'instructions' => 'y']],
            'blank instructions'   => [['id' => 'a', 'label' => 'x', 'instructions' => '   ']],
            'id with spaces'       => [['id' => 'foo bar', 'label' => 'x', 'instructions' => 'y']],
            'id with slash'        => [['id' => 'foo/bar', 'label' => 'x', 'instructions' => 'y']],
            'id with colon'        => [['id' => 'foo:bar', 'label' => 'x', 'instructions' => 'y']],
            'non-ascii id'         => [['id' => 'tonalität', 'label' => 'x', 'instructions' => 'y']],
        ];
    }

    #[Test]
    #[DataProvider('invalidSkillEntries')]
    public function drops_invalid_skill_entries_without_debug(array $entry): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => [
                'providers' => ['openai' => ['apiKey' => 'test-key']],
                'skills'    => [$entry],
            ],
        ]);

        $this->assertSame([], $response['config']['skills']);
    }

    #[Test]
    #[DataProvider('invalidSkillEntries')]
    public function invalid_skill_entry_throws_in_debug_mode(array $entry): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessageMatches('/^Invalid skills\[0\]: /');

        $this->callContextRoute([
            'debug' => true,
            'johannschopplich.copilot' => [
                'providers' => ['openai' => ['apiKey' => 'test-key']],
                'skills'    => [$entry],
            ],
        ]);
    }

    #[Test]
    public function invalid_skill_entry_throws_with_its_config_key_in_debug_mode(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessageMatches('/^Invalid skills\[brand\]: /');

        $this->callContextRoute([
            'debug' => true,
            'johannschopplich.copilot' => [
                'providers' => ['openai' => ['apiKey' => 'test-key']],
                'skills'    => ['brand' => ['label' => 'x', 'instructions' => 'y']],
            ],
        ]);
    }

    /**
     * @return array<string, array{0: string}>
     */
    public static function slugSafeSkillIds(): array
    {
        return [
            'letters and hyphens' => ['be-brief-v2'],
            'underscore'          => ['brand_voice'],
            'uppercase and digit' => ['X9'],
        ];
    }

    #[Test]
    #[DataProvider('slugSafeSkillIds')]
    public function slug_safe_skill_id_survives_normalization(string $id): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => [
                'providers' => ['openai' => ['apiKey' => 'test-key']],
                'skills'    => [['id' => $id, 'label' => 'x', 'instructions' => 'y']],
            ],
        ]);

        $this->assertSame([$id], array_column($response['config']['skills'], 'id'));
    }

    #[Test]
    public function duplicate_skill_ids_throw_in_debug_mode(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('Duplicate skill ids: brand-voice');

        $this->callContextRoute([
            'debug' => true,
            'johannschopplich.copilot' => [
                'providers' => ['openai' => ['apiKey' => 'test-key']],
                'skills'    => [
                    ['id' => 'brand-voice', 'label' => 'First', 'instructions' => 'x'],
                    ['id' => 'brand-voice', 'label' => 'Second', 'instructions' => 'y'],
                ],
            ],
        ]);
    }

    #[Test]
    public function duplicate_skill_ids_reach_the_panel_without_debug(): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => [
                'providers' => ['openai' => ['apiKey' => 'test-key']],
                'skills'    => [
                    ['id' => 'brand-voice', 'label' => 'First', 'instructions' => 'x'],
                    ['id' => 'brand-voice', 'label' => 'Second', 'instructions' => 'y'],
                ],
            ],
        ]);

        $this->assertSame(
            ['First', 'Second'],
            array_column($response['config']['skills'], 'label')
        );
    }

    #[Test]
    public function skill_multilang_fields_fall_back_to_en_when_user_language_is_unresolvable(): void
    {
        $response = $this->callContextRoute([
            'languages' => true,
            'johannschopplich.copilot' => [
                'providers' => ['openai' => ['apiKey' => 'test-key']],
                'skills' => [
                    [
                        'id' => 'bilingual',
                        'label' => ['en' => 'Bilingual', 'de' => 'Zweisprachig'],
                        'instructions' => ['en' => 'Write bilingual.', 'de' => 'Zweisprachig.'],
                    ],
                ],
            ],
        ]);

        $this->assertSame('Bilingual', $response['config']['skills'][0]['label']);
        $this->assertSame('Write bilingual.', $response['config']['skills'][0]['instructions']);
    }

    #[Test]
    public function keeps_prompt_templates_with_label_and_prompt(): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => [
                'providers' => ['openai' => ['apiKey' => 'test-key']],
                'promptTemplates' => [
                    ['label' => 'Summarize', 'prompt' => 'Summarize this page.'],
                    ['label' => 'Translate', 'prompt' => 'Translate to DE.'],
                ],
            ],
        ]);

        $this->assertSame([
            ['label' => 'Summarize', 'prompt' => 'Summarize this page.'],
            ['label' => 'Translate', 'prompt' => 'Translate to DE.'],
        ], $response['config']['promptTemplates']);
    }

    /** @return array<string, array{0: array<string, mixed>}> */
    public static function invalidPromptTemplateEntries(): array
    {
        return [
            'missing label'  => [['prompt' => 'p']],
            'missing prompt' => [['label' => 'L']],
            'blank label'    => [['label' => '',  'prompt' => 'p']],
            'blank prompt'   => [['label' => 'L', 'prompt' => '']],
            'null label'     => [['label' => null, 'prompt' => 'p']],
        ];
    }

    #[Test]
    #[DataProvider('invalidPromptTemplateEntries')]
    public function drops_invalid_prompt_template_entries_without_debug(array $entry): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => [
                'providers' => ['openai' => ['apiKey' => 'test-key']],
                'promptTemplates' => [$entry],
            ],
        ]);

        $this->assertSame([], $response['config']['promptTemplates']);
    }

    #[Test]
    #[DataProvider('invalidPromptTemplateEntries')]
    public function invalid_prompt_template_entry_throws_in_debug_mode(array $entry): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessageMatches('/^Invalid promptTemplates\[0\]: /');

        $this->callContextRoute([
            'debug' => true,
            'johannschopplich.copilot' => [
                'providers' => ['openai' => ['apiKey' => 'test-key']],
                'promptTemplates' => [$entry],
            ],
        ]);
    }

    #[Test]
    public function prompt_template_multilang_fields_fall_back_to_en_when_user_language_is_unresolvable(): void
    {
        $response = $this->callContextRoute([
            'languages' => true,
            'johannschopplich.copilot' => [
                'providers' => ['openai' => ['apiKey' => 'test-key']],
                'promptTemplates' => [
                    [
                        'label'  => ['en' => 'Summarize', 'de' => 'Zusammenfassen'],
                        'prompt' => ['en' => 'Summarize this.', 'de' => 'Fasse dies zusammen.'],
                    ],
                ],
            ],
        ]);

        $this->assertSame('Summarize', $response['config']['promptTemplates'][0]['label']);
        $this->assertSame('Summarize this.', $response['config']['promptTemplates'][0]['prompt']);
    }

    /** @return array<string, array{0: mixed, 1: mixed}> */
    public static function completionValues(): array
    {
        return [
            'false stays false'                    => [false, false],
            'true expands to default debounce'     => [true, ['debounce' => 1000]],
            'empty array becomes false'            => [[], false],
            'debounce raises 100 to 500'           => [['debounce' => 100], ['debounce' => 500]],
            'debounce keeps 2500'                  => [['debounce' => 2500], ['debounce' => 2500]],
        ];
    }

    #[Test]
    #[DataProvider('completionValues')]
    public function normalizes_the_completion_option(mixed $input, mixed $expected): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => [
                'providers'  => ['openai' => ['apiKey' => 'test-key']],
                'completion' => $input,
            ],
        ]);

        $this->assertSame($expected, $response['config']['completion']);
    }

    #[Test]
    public function resolves_api_key_closures_to_has_api_key_flags(): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => [
                'providers' => [
                    'openai' => ['apiKey' => fn () => 'resolved-key'],
                    'google' => ['apiKey' => fn () => null],
                ],
            ],
        ]);

        $this->assertTrue($response['config']['providers']['openai']['hasApiKey']);
        $this->assertFalse($response['config']['providers']['google']['hasApiKey']);
        $this->assertArrayNotHasKey('apiKey', $response['config']['providers']['openai']);
    }

    #[Test]
    public function omits_options_the_panel_never_reads(): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => [
                'providers' => ['openai' => ['apiKey' => 'test-key']],
                'internalWebhook' => 'https://hooks.internal/deploy',
            ],
        ]);

        $this->assertArrayNotHasKey('internalWebhook', $response['config']);
        $this->assertStringNotContainsString('hooks.internal', json_encode($response));
    }

    #[Test]
    public function omits_the_provider_timeout(): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => [
                'providers' => ['openai' => ['apiKey' => 'test-key', 'timeout' => 30]],
            ],
        ]);

        $this->assertArrayNotHasKey('timeout', $response['config']['providers']['openai']);
    }

    #[Test]
    public function forwards_system_prompt_and_excluded_blocks_unchanged(): void
    {
        $response = $this->callContextRoute([
            'johannschopplich.copilot' => [
                'providers' => ['openai' => ['apiKey' => 'test-key']],
                'systemPrompt' => 'Write like a pirate',
                'excludedBlocks' => ['gallery'],
            ],
        ]);

        $this->assertSame('Write like a pirate', $response['config']['systemPrompt']);
        $this->assertSame(['gallery'], $response['config']['excludedBlocks']);
    }
}
