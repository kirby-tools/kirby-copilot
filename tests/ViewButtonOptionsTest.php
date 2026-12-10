<?php

declare(strict_types = 1);

use JohannSchopplich\Copilot\ViewButtonOptions;
use Kirby\Cms\App;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class ViewButtonOptionsTest extends ApiRouteTestCase
{
    private function appWithButtons(array $buttons): App
    {
        return self::bootApp([
            'blueprints' => [
                'pages/article' => [
                    'title' => 'Article',
                    'buttons' => $buttons
                ]
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'test',
                        'num' => 1,
                        'template' => 'article',
                        'content' => [
                            'title' => 'Kirby Copilot',
                            'customPrompt' => 'Write a teaser'
                        ]
                    ]
                ]
            ]
        ]);
    }

    #[Test]
    public function resolves_the_system_prompt_query(): void
    {
        $page = $this->appWithButtons([
            'copilot' => ['systemPrompt' => 'You write about {{ page.title }}']
        ])->page('test');

        $this->assertSame(
            'You write about Kirby Copilot',
            ViewButtonOptions::resolve($page)['systemPrompt']
        );
    }

    #[Test]
    public function reads_props_nested_under_props(): void
    {
        $page = $this->appWithButtons([
            'copilot' => [
                'component' => 'k-copilot-view-button',
                'props' => ['userPrompt' => '{{ page.customPrompt }}']
            ]
        ])->page('test');

        $this->assertSame(
            'Write a teaser',
            ViewButtonOptions::resolve($page)['userPrompt']
        );
    }
}
