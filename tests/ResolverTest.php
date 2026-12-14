<?php

declare(strict_types = 1);

use JohannSchopplich\Copilot\AI\ProviderConfig;
use JohannSchopplich\Copilot\AI\ProviderName;
use JohannSchopplich\Copilot\AI\Resolver;
use Kirby\Exception\InvalidArgumentException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class ResolverTest extends ApiRouteTestCase
{
    #[Test]
    public function fromKirbyOptions_defaults_to_google_without_a_provider_option(): void
    {
        self::bootApp(['options' => ['johannschopplich.copilot' => []]]);

        $resolver = Resolver::fromKirbyOptions();

        $this->assertSame(ProviderName::Google, $resolver->defaultProvider);
    }

    public static function reasoningEffortOptions(): array
    {
        return [
            'null'             => [null, null],
            'a level'          => ['high', 'high'],
            'provider-default' => ['provider-default', null],
        ];
    }

    #[Test]
    #[DataProvider('reasoningEffortOptions')]
    public function fromKirbyOptions_resolves_the_reasoningEffort_option(string|null $option, string|null $expected): void
    {
        self::bootApp(['options' => ['johannschopplich.copilot' => ['reasoningEffort' => $option]]]);

        $resolver = Resolver::fromKirbyOptions();

        $this->assertSame($expected, $resolver->forProvider(ProviderName::OpenAI)->reasoningEffort);
    }

    #[Test]
    public function fromKirbyOptions_throws_for_an_unknown_provider(): void
    {
        self::bootApp(['options' => ['johannschopplich.copilot' => ['provider' => 'bogus']]]);

        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('Unknown provider "bogus"');

        Resolver::fromKirbyOptions();
    }

    public static function unusableTimeouts(): array
    {
        return [
            'not a number' => ['thirty'],
            'zero' => [0],
            'negative' => [-5],
        ];
    }

    #[Test]
    #[DataProvider('unusableTimeouts')]
    public function forProvider_falls_back_to_the_default_timeout_when_timeout_is_not_a_positive_number(mixed $timeout): void
    {
        $resolver = new Resolver(
            defaultProvider: ProviderName::OpenAI,
            providers: ['openai' => ['timeout' => $timeout]],
        );

        $config = $resolver->forProvider(ProviderName::OpenAI);

        $this->assertSame(ProviderConfig::DEFAULT_TIMEOUT, $config->timeout);
    }

    #[Test]
    public function forProvider_reads_model_and_baseUrl(): void
    {
        $resolver = new Resolver(
            defaultProvider: ProviderName::OpenAI,
            providers: ['openai' => [
                'model' => 'gpt-5.4',
                'baseUrl' => 'https://gateway.example.com/openai',
            ]],
        );

        $config = $resolver->forProvider(ProviderName::OpenAI);

        $this->assertSame('gpt-5.4', $config->model);
        $this->assertSame('https://gateway.example.com/openai', $config->baseUrl);
    }

    #[Test]
    public function forProvider_falls_back_to_the_default_base_url_for_an_empty_baseUrl(): void
    {
        $resolver = new Resolver(
            defaultProvider: ProviderName::Mistral,
            providers: ['mistral' => ['baseUrl' => '']],
        );

        $this->assertSame(ProviderName::Mistral->defaultBaseUrl(), $resolver->forProvider(ProviderName::Mistral)->baseUrl);
    }

    #[Test]
    public function forProvider_returns_each_provider_its_own_config(): void
    {
        $resolver = new Resolver(
            defaultProvider: ProviderName::OpenAI,
            providers: [
                'openai' => ['apiKey' => 'sk-openai', 'model' => 'gpt-5.4'],
                'anthropic' => ['apiKey' => 'sk-ant', 'model' => 'claude-sonnet'],
            ],
        );

        $openai = $resolver->forProvider(ProviderName::OpenAI);
        $anthropic = $resolver->forProvider(ProviderName::Anthropic);

        $this->assertSame('sk-openai', $openai->apiKey);
        $this->assertSame('gpt-5.4', $openai->model);
        $this->assertSame('sk-ant', $anthropic->apiKey);
        $this->assertSame('claude-sonnet', $anthropic->model);
    }
}
