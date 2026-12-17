<?php

declare(strict_types = 1);

namespace JohannSchopplich\Copilot\AI\Providers;

use GuzzleHttp\Psr7\Utils;
use Psr\Http\Client\ClientInterface;
use Psr\Http\Message\RequestInterface;
use Psr\Http\Message\ResponseInterface;

/**
 * PSR-18 client that reshapes the Mistral bodies `openai-php/client` cannot
 * read: it parses a failed `{"object": "error", …}` or `{"detail": …}` as a
 * completion, and it types a message's content as a string, where Mistral
 * sends a list of thinking and text chunks for a reasoning run.
 *
 * @internal
 */
final readonly class ResponseBodyNormalizer implements ClientInterface
{
    public function __construct(
        private ClientInterface $client,
    ) {
    }

    public function sendRequest(RequestInterface $request): ResponseInterface
    {
        $response = $this->client->sendRequest($request);
        $body = (string)$response->getBody();
        $data = json_decode($body, associative: true);

        if (!is_array($data)) {
            return $response->withBody(Utils::streamFor($body));
        }

        $normalizedData = $response->getStatusCode() < 400
            ? $this->flattenContentChunks($data)
            : $this->wrapError($data, $body);

        return $response->withBody(Utils::streamFor(
            $normalizedData === $data ? $body : json_encode($normalizedData)
        ));
    }

    private function flattenContentChunks(array $data): array
    {
        foreach ($data['choices'] ?? [] as $index => $choice) {
            $content = $choice['message']['content'] ?? null;

            if (!is_array($content)) {
                continue;
            }

            $textParts = [];

            foreach ($content as $chunk) {
                if (($chunk['type'] ?? null) === 'text' && is_string($chunk['text'] ?? null)) {
                    $textParts[] = $chunk['text'];
                }
            }

            $data['choices'][$index]['message']['content'] = $textParts !== [] ? implode('', $textParts) : null;
        }

        return $data;
    }

    private function wrapError(array $data, string $body): array
    {
        if (isset($data['error']) || isset($data[0]['error'])) {
            return $data;
        }

        $message = $data['message'] ?? $data['detail'] ?? $body;

        return [
            'error' => [
                'message' => is_string($message) ? $message : json_encode($message),
                'type' => $data['type'] ?? null,
                'code' => $data['code'] ?? null,
            ],
        ];
    }
}
