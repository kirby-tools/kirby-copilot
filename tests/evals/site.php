<?php

/**
 * The Kirby props of the eval site: a bilingual coffee roaster whose
 * blueprints hold what agents meet on real sites – house rules in `help`,
 * a field with one value for all languages, a disabled one, and one of a
 * plugin type agents can't write.
 */
$text = ['label' => 'Text', 'type' => 'blocks', 'fieldsets' => ['heading', 'text', 'list', 'quote']];
$pageLists = fn (array $templates) => ['sections' => ['pages' => ['type' => 'pages', 'templates' => $templates]]];
$images = ['type' => 'files', 'template' => 'image'];

return [
    'options' => [
        'languages' => true,
        'johannschopplich.copilot' => ['agents' => true]
    ],
    'languages' => [
        ['code' => 'en', 'name' => 'English', 'default' => true, 'url' => '/'],
        ['code' => 'de', 'name' => 'Deutsch']
    ],
    'users' => [
        ['id' => 'ada', 'email' => 'ada@nordlicht.example', 'name' => 'Ada Holm', 'role' => 'editor'],
        ['id' => 'grace', 'email' => 'grace@nordlicht.example', 'name' => 'Grace Lind', 'role' => 'editor']
    ],
    'blueprints' => [
        'users/editor' => ['name' => 'editor', 'title' => 'Editor'],
        'site' => ['title' => 'Site', 'columns' => [
            ['width' => '1/2', 'sections' => [
                'pages' => ['type' => 'pages', 'templates' => ['info', 'journal', 'shop', 'landing', 'faq']]
            ]],
            ['width' => '1/2', 'fields' => [
                'phone' => ['label' => 'Phone in the footer', 'type' => 'tel', 'translate' => false],
                'hours' => ['label' => 'Opening hours in the footer', 'type' => 'text'],
                'claim' => ['label' => 'Claim', 'type' => 'text']
            ]]
        ]],
        'pages/info' => ['title' => 'Info page', 'columns' => [
            ['width' => '2/3', 'fields' => [
                'intro' => ['label' => 'Intro', 'type' => 'writer', 'inline' => true],
                'text' => $text,
                'metadescription' => ['label' => 'Meta description', 'type' => 'textarea', 'maxlength' => 160]
            ]],
            ['width' => '1/3', 'sections' => ['images' => $images, 'subpages' => ['type' => 'pages', 'templates' => ['info']]]]
        ]],
        'pages/faq' => ['title' => 'FAQ', 'fields' => [
            'questions' => ['label' => 'Questions', 'type' => 'structure', 'fields' => [
                'question' => ['label' => 'Question', 'type' => 'text', 'required' => true],
                'answer' => ['label' => 'Answer', 'type' => 'writer']
            ]]
        ]],
        'pages/shop' => ['title' => 'Shop', ...$pageLists(['product'])],
        'pages/product' => ['title' => 'Product', 'columns' => [
            ['width' => '2/3', 'fields' => [
                'description' => ['label' => 'Description', 'type' => 'writer', 'headings' => [3]],
                'brewing' => ['label' => 'Brewing guide', 'type' => 'structure', 'fields' => [
                    'step' => ['label' => 'Step', 'type' => 'text', 'required' => true],
                    'seconds' => ['label' => 'Seconds', 'type' => 'number', 'min' => 0]
                ]]
            ]],
            ['width' => '1/3', 'fields' => [
                'price' => ['label' => 'Price in euros', 'type' => 'number', 'min' => 1, 'step' => 0.01, 'translate' => false],
                'roast' => ['label' => 'Roast', 'type' => 'select', 'options' => ['light' => 'Light', 'medium' => 'Medium', 'dark' => 'Dark'], 'translate' => false],
                'sku' => ['label' => 'SKU', 'type' => 'text', 'disabled' => true, 'translate' => false],
                'stars' => ['label' => 'Staff rating', 'type' => 'rating'],
                'order' => ['label' => 'Order link', 'type' => 'link', 'options' => ['url', 'page']],
                'accent' => ['label' => 'Accent color', 'type' => 'color', 'format' => 'hsl'],
                'notes' => ['label' => 'Tasting notes', 'type' => 'tags', 'options' => ['cocoa' => 'Cocoa', 'walnut' => 'Walnut', 'citrus' => 'Citrus']]
            ], 'sections' => ['images' => $images]]
        ]],
        'pages/journal' => ['title' => 'Journal', ...$pageLists(['article'])],
        'pages/article' => ['title' => 'Article', 'columns' => [
            ['width' => '2/3', 'fields' => [
                'teaser' => ['label' => 'Teaser', 'type' => 'textarea', 'maxlength' => 300, 'required' => true, 'help' => 'One sentence of at most 120 characters. No exclamation marks.'],
                'text' => $text
            ]],
            ['width' => '1/3', 'fields' => [
                'topic' => ['label' => 'Topic', 'type' => 'select', 'required' => true, 'options' => ['origins' => 'Origins', 'brewing' => 'Brewing', 'company' => 'Company news']],
                'related' => ['label' => 'Related articles', 'type' => 'pages', 'max' => 3]
            ], 'sections' => ['images' => $images]]
        ]],
        'pages/landing' => ['title' => 'Landing page', 'fields' => [
            'layout' => [
                'label' => 'Layout',
                'type' => 'layout',
                'layouts' => ['1/1', '1/2, 1/2', '1/3, 1/3, 1/3'],
                'fieldsets' => ['heading', 'text', 'quote'],
                'settings' => ['fields' => ['background' => ['label' => 'Background', 'type' => 'select', 'options' => ['white' => 'White', 'sand' => 'Sand', 'night' => 'Night']]]]
            ]
        ]],
        'files/image' => ['title' => 'Image', 'accept' => ['type' => 'image'], 'fields' => [
            'alt' => ['label' => 'Alt text', 'type' => 'text', 'help' => 'Say what the image shows in one sentence, without “image of”.'],
            'credit' => ['label' => 'Credit', 'type' => 'text']
        ]]
    ]
];
