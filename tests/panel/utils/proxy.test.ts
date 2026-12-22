import { describe, expect, it, vi } from "vitest";
import {
  PROXY_ERROR_MARKER,
  PROXY_UPSTREAM_HEADER,
} from "../../../src/panel/constants";
import { CopilotError } from "../../../src/panel/utils/error";
import {
  throwOnSiteError,
  watchForProxyError,
} from "../../../src/panel/utils/proxy";

vi.mock("kirbyuse", () => ({
  loadPluginModule: vi.fn(),
  usePanel: vi.fn(),
}));

async function pipe(chunks: string[]) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  }).pipeThrough(watchForProxyError());

  const output: string[] = [];
  for await (const chunk of stream) {
    output.push(decoder.decode(chunk));
  }
  return output;
}

describe("watchForProxyError", () => {
  it("passes chunks through unchanged", async () => {
    const chunks = ['data: {"delta":"Hi"}\n\n', "data: [DONE]\n\n"];

    const output = await pipe(chunks);

    expect(output).toEqual(chunks);
  });

  it("fails the stream with a CopilotError carrying the message after PROXY_ERROR_MARKER", async () => {
    const chunks = [
      'data: {"delta":"Hi"}\n\n',
      `: ${PROXY_ERROR_MARKER} Upstream request failed: Operation timed out\n\n`,
    ];

    const failure = pipe(chunks);

    await expect(failure).rejects.toBeInstanceOf(CopilotError);
    await expect(failure).rejects.toThrow(
      "Upstream request failed: Operation timed out",
    );
  });

  it("fails the stream on a PROXY_ERROR_MARKER split across two chunks", async () => {
    const line = `: ${PROXY_ERROR_MARKER} Upstream request failed: Operation timed out\n\n`;
    const chunks = [line.slice(0, 12), line.slice(12)];

    await expect(pipe(chunks)).rejects.toThrow(
      "Upstream request failed: Operation timed out",
    );
  });

  it("fails the stream on a PROXY_ERROR_MARKER line left open at close", async () => {
    const chunks = [`: ${PROXY_ERROR_MARKER} Upstream request failed`];

    await expect(pipe(chunks)).rejects.toThrow("Upstream request failed");
  });
});

describe("throwOnSiteError", () => {
  it("throws on a 524 plain-text error", async () => {
    const response = new Response("error code: 524", {
      status: 524,
      headers: { "content-type": "text/plain" },
    });

    await expect(throwOnSiteError(response)).rejects.toThrow(
      "The web server answered with an error (524) instead of the response of the AI model.",
    );
  });

  it("throws on a 401 HTML page of HTTP auth in front of the site", async () => {
    const response = new Response("<html>401 Authorization Required</html>", {
      status: 401,
      statusText: "Unauthorized",
      headers: { "content-type": "text/html" },
    });

    await expect(throwOnSiteError(response)).rejects.toThrow(
      "The web server answered with an error (401 Unauthorized) instead of the response of the AI model.",
    );
  });

  it("throws on a JSON error that is cut off", async () => {
    const response = new Response('{"status":"error","mess', {
      status: 502,
      headers: { "content-type": "application/json" },
    });

    await expect(throwOnSiteError(response)).rejects.toThrow(
      "The web server answered with an error (502) instead of the response of the AI model.",
    );
  });

  it("passes a 502 HTML page with PROXY_UPSTREAM_HEADER", async () => {
    const response = new Response("<html>502 Bad gateway</html>", {
      status: 502,
      headers: { "content-type": "text/html", [PROXY_UPSTREAM_HEADER]: "1" },
    });

    await expect(throwOnSiteError(response)).resolves.toBeUndefined();
  });
});
