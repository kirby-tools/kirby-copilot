<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\Agents\Tools;

use JohannSchopplich\Copilot\Agents\Connection;
use JohannSchopplich\Copilot\Agents\ConnectionPermission;
use JohannSchopplich\Copilot\Agents\ContentVersion;
use JohannSchopplich\Copilot\Agents\MissingPermission;
use JohannSchopplich\Copilot\Agents\PublicUrlFetcher;
use JohannSchopplich\Copilot\Agents\Tool;
use JohannSchopplich\Copilot\Agents\ToolError;
use Kirby\Cms\File;
use Kirby\Cms\Language;
use Kirby\Cms\Page;
use Kirby\Cms\Site;
use Kirby\Exception\PermissionException;
use Kirby\Filesystem\Dir;
use Kirby\Filesystem\F;
use Kirby\Form\Field\FileListField;
use Kirby\Form\Fields;

/**
 * Kirby checks the template's `accept` rules and the file's contents, as for
 * a Panel upload.
 */
final class UploadFile
{
    /** The largest file a URL upload takes for a file template without its own `accept.maxsize`. */
    private const MAX_SIZE = 20 * 1024 * 1024;
    private const MAX_SIZE_TEXT = self::MAX_SIZE / 1024 / 1024 . ' MB';
    private const MAX_REDIRECTS = 5;
    private const DOWNLOAD_TIMEOUT = 60;

    /** A model writes base64 out token by token, so only a small file fits in a call. */
    private const MAX_DATA_SIZE = 100 * 1024;
    private const MAX_DATA_SIZE_TEXT = self::MAX_DATA_SIZE / 1024 . ' KB';

    public static function tool(): Tool
    {
        return new Tool(
            name: 'upload_file',
            title: 'Upload file',
            description: 'Uploads a file to the site or a page: from a public HTTPS URL, up to ' . self::MAX_SIZE_TEXT . ' unless the file template sets its own maximum, or as base64 for a small file, up to ' . self::MAX_DATA_SIZE_TEXT . '. An upload to a draft, or a page inside one, needs `content:prepare`; one to a published page or the site is live at once and needs `content:publish`. Write its fields, like the alt text, afterwards – view_image shows an image to describe, prepare_changes writes them. Call it only when the user asks. Returns the file and its etag.',
            inputSchema: [
                'type' => 'object',
                'properties' => [
                    'parent' => ['type' => 'string', 'description' => Arguments::PARENT_DESCRIPTION],
                    'filename' => ['type' => 'string', 'description' => 'The filename with its extension.'],
                    'url' => ['type' => 'string', 'description' => 'A public HTTPS URL that answers with the file itself, directly or after up to ' . self::MAX_REDIRECTS . ' redirects.'],
                    'data' => ['type' => 'string', 'description' => 'The file\'s content in base64, instead of `url`.'],
                    'template' => ['type' => 'string', 'description' => 'A file template the parent accepts. Required when it accepts several.']
                ],
                'required' => ['parent', 'filename'],
                'additionalProperties' => false
            ],
            annotations: [...Tool::WRITE, 'idempotentHint' => false, 'openWorldHint' => true],
            permission: ConnectionPermission::Prepare,
            handler: self::run(...)
        );
    }

    private static function run(Arguments $arguments, Connection $connection): array
    {
        $parent = $arguments->parent('parent');

        if (!self::isInDraft($parent) && !$connection->hasPermission(ConnectionPermission::Publish)) {
            throw new MissingPermission(ConnectionPermission::Publish);
        }

        $filename = F::safeName($arguments->requiredString('filename'));
        $url = $arguments->string('url');
        $base64Data = $arguments->string('data');
        $template = $arguments->string('template');
        $templates = self::templates($parent);

        if (($url === null) === ($base64Data === null)) {
            throw new ToolError('Pass exactly one of `url` and `data`.');
        }

        if ($templates === []) {
            throw new ToolError("{$parent->title()->value()} takes no new files.");
        }

        if ($template === null && count($templates) > 1) {
            throw new ToolError("{$parent->title()->value()} accepts files with several templates, so pass one as `template`: " . implode(', ', array_keys($templates)) . '.');
        }

        $template ??= array_key_first($templates);

        if (!array_key_exists($template, $templates)) {
            throw new ToolError("{$parent->title()->value()} accepts files with the templates: " . implode(', ', array_keys($templates)) . '.');
        }

        $file = new File(['filename' => $filename, 'parent' => $parent, 'template' => $template]);

        // Kirby checks this only once the file is downloaded.
        if ($file->guards()->isAvailable('create') !== true) {
            throw new PermissionException(message: 'The file cannot be created');
        }

        $root = sys_get_temp_dir() . '/copilot-upload-' . bin2hex(random_bytes(8));
        $sourcePath = $root . '/' . $filename;

        try {
            if ($url !== null) {
                Dir::make($root);
                self::download($url, $sourcePath, (int)($file->blueprint()->accept()['maxsize'] ?? self::MAX_SIZE));
            } else {
                F::write($sourcePath, self::decode($base64Data));
            }

            $file = $parent->createFile([
                'content' => ['sort' => $templates[$template]],
                'source' => $sourcePath,
                'filename' => $filename,
                'template' => $template
            ]);
        } finally {
            Dir::remove($root);
        }

        $language = Language::ensure('default');

        return [
            'file' => ModelSummary::file($file, $language),
            'etag' => ContentVersion::etag($file, $language)
        ];
    }

    private static function download(string $url, string $path, int $maxSize): void
    {
        $fetcher = new PublicUrlFetcher(
            maxBytes: $maxSize,
            acceptHeader: '*/*',
            timeout: self::DOWNLOAD_TIMEOUT,
            maxRedirects: self::MAX_REDIRECTS
        );

        $failureReason = $fetcher->download($url, $path);

        if ($failureReason !== null) {
            throw new ToolError("Couldn't fetch {$url}: {$failureReason}. Pass a public HTTPS URL that answers with the file itself, directly or after up to " . self::MAX_REDIRECTS . ' redirects, for a file of at most ' . F::niceSize($maxSize, false) . '.');
        }
    }

    private static function decode(string $base64Data): string
    {
        $content = base64_decode($base64Data, true);

        if ($content === false) {
            throw new ToolError('`data` must be the file\'s content in base64.');
        }

        if (strlen($content) > self::MAX_DATA_SIZE) {
            throw new ToolError('The file is larger than ' . self::MAX_DATA_SIZE_TEXT . '. Pass a `url` instead.');
        }

        return $content;
    }

    /**
     * Lists the templates a Panel upload to the parent takes, in field
     * order: a file list's own template, or `default` without one, and the
     * upload templates of the parent's other fields. A file list counts
     * where it lists the parent's files and takes uploads, on the parent's
     * view or on those of its ancestors and the site. Each comes with the
     * sort number a Panel upload gives the new file, which only a sortable
     * file list sets.
     *
     * @return array<string, int|null>
     */
    private static function templates(Site|Page $parent): array
    {
        $templates = [];

        foreach ($parent instanceof Site ? [$parent] : [$parent, ...$parent->parents()->values(), $parent->site()] as $view) {
            foreach (Fields::for($view) as $field) {
                if (!$field instanceof FileListField) {
                    if ($view === $parent) {
                        $templates += array_fill_keys($view->blueprint()->acceptRules()->fileBlueprints($field->name()), null);
                    }
                } elseif ($field->upload() !== false && $field->parentModel()->is($parent)) {
                    $templates[$field->blueprint() ?: 'default'] ??= $field->upload()['attributes']['sort'];
                }
            }
        }

        return $templates;
    }

    private static function isInDraft(Site|Page $parent): bool
    {
        for ($page = $parent; $page instanceof Page; $page = $page->parent()) {
            if ($page->isDraft()) {
                return true;
            }
        }

        return false;
    }
}
