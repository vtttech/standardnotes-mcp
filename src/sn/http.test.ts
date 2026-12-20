import { afterEach, describe, expect, it, vi } from "vitest";

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));

vi.mock("undici", () => ({
  fetch: fetchMock,
  Agent: class {
    constructor(_opts?: unknown) {}
  },
}));

import { getLoginParams, SnApiError } from "./http.js";

function reply(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

const loginParams = { data: { identifier: "a@b.co", pw_nonce: "nonce", version: "004" } };

function headersOf(): Headers {
  const init = fetchMock.mock.calls[0]?.[1] as { headers?: HeadersInit } | undefined;
  return new Headers(init?.headers);
}

function bodyOf(): Record<string, unknown> {
  const init = fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined;
  return JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
}

describe("request identity and headers", () => {
  afterEach(() => fetchMock.mockReset());

  it("sends an honest project User-Agent, never a browser one", async () => {
    fetchMock.mockResolvedValueOnce(reply(loginParams));
    await getLoginParams({ serverUrl: "https://api.standardnotes.com" }, "a@b.co", "challenge");
    const ua = headersOf().get("User-Agent");
    expect(ua).toMatch(/^standardnotes-mcp\/\d+\.\d+\.\d+$/);
    expect(ua).not.toMatch(/Mozilla|Chrome|Safari/);
  });

  it("names the client in X-Client with the package version", async () => {
    fetchMock.mockResolvedValueOnce(reply(loginParams));
    await getLoginParams({ serverUrl: "https://api.standardnotes.com" }, "a@b.co", "challenge");
    expect(headersOf().get("X-Client")).toMatch(/^standardnotes-mcp\/\d+\.\d+\.\d+$/);
  });

  it("sends the version headers the api-gateway enforces", async () => {
    fetchMock.mockResolvedValueOnce(reply(loginParams));
    await getLoginParams({ serverUrl: "https://api.standardnotes.com" }, "a@b.co", "challenge");
    const headers = headersOf();
    expect(headers.get("X-SNJS-Version")).toMatch(/^\d+\.\d+\.\d+$/);
    expect(headers.get("X-Application-Version")).toMatch(/^\w+-\d+\.\d+\.\d+$/);
  });

  it("never adds Origin or Referer, on the cloud or self-hosted", async () => {
    fetchMock.mockResolvedValueOnce(reply(loginParams));
    await getLoginParams({ serverUrl: "https://api.standardnotes.com" }, "a@b.co", "challenge");
    let headers = headersOf();
    expect(headers.get("Origin")).toBeNull();
    expect(headers.get("Referer")).toBeNull();

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(reply(loginParams));
    await getLoginParams({ serverUrl: "https://sync.my-sn.example.com" }, "a@b.co", "challenge");
    headers = headersOf();
    expect(headers.get("Origin")).toBeNull();
    expect(headers.get("Referer")).toBeNull();
    expect(headers.get("X-Client")).toMatch(/^standardnotes-mcp\//);
  });

  it("forwards extraBody (MFA) fields into the login-params payload", async () => {
    fetchMock.mockResolvedValueOnce(reply(loginParams));
    await getLoginParams(
      { serverUrl: "https://api.standardnotes.com" },
      "a@b.co",
      "challenge",
      { mfa_1a2b3c: "654321" },
    );
    expect(bodyOf()).toMatchObject({
      email: "a@b.co",
      api: "20200115",
      code_challenge: "challenge",
      mfa_1a2b3c: "654321",
    });
  });
});

describe("error surfaces", () => {
  afterEach(() => fetchMock.mockReset());

  it("shows a snippet of a non-JSON body (Cloudflare 403)", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        "<html><head><title>Just a moment...</title></head><body>cf challenge</body></html>",
        { status: 403, headers: { "Content-Type": "text/html" } },
      ),
    );
    await expect(
      getLoginParams({ serverUrl: "https://example.test" }, "a@b.co", "challenge"),
    ).rejects.toThrow(
      /Non-JSON response from https:\/\/example\.test\/v2\/login-params \(status 403\): .*Just a moment/,
    );
  });

  it("lifts a top-level error envelope", async () => {
    fetchMock.mockResolvedValueOnce(
      reply({ error: { tag: "invalid-auth", message: "Invalid email or password." } }, { status: 400 }),
    );
    const err = await getLoginParams(
      { serverUrl: "https://api.standardnotes.com" },
      "a@b.co",
      "challenge",
    ).catch((e) => e);
    expect(err).toBeInstanceOf(SnApiError);
    expect((err as SnApiError).message).toBe("Invalid email or password.");
    expect((err as SnApiError).tag).toBe("invalid-auth");
    expect((err as SnApiError).status).toBe(400);
  });

  it("keeps the mfa_key from a top-level mfa-required error", async () => {
    fetchMock.mockResolvedValueOnce(
      reply(
        {
          error: { tag: "mfa-required", message: "Please enter your two-factor code.", payload: { mfa_key: "mfa_1a2b3c" } },
        },
        { status: 401 },
      ),
    );
    const err = await getLoginParams(
      { serverUrl: "https://api.standardnotes.com" },
      "a@b.co",
      "challenge",
    ).catch((e) => e);
    expect((err as SnApiError).tag).toBe("mfa-required");
    expect((err as SnApiError).payload).toEqual({ mfa_key: "mfa_1a2b3c" });
  });

  it("keeps the mfa_key from a gateway-wrapped envelope", async () => {
    fetchMock.mockResolvedValueOnce(
      reply(
        {
          meta: { auth: {} },
          data: {
            error: {
              tag: "mfa-required",
              message: "Please enter your two-factor authentication code.",
              payload: { mfa_key: "mfa_4d5e6f" },
            },
          },
        },
        { status: 401 },
      ),
    );
    const err = await getLoginParams(
      { serverUrl: "https://api.standardnotes.com" },
      "a@b.co",
      "challenge",
    ).catch((e) => e);
    expect(err).toBeInstanceOf(SnApiError);
    expect((err as SnApiError).tag).toBe("mfa-required");
    expect((err as SnApiError).payload).toEqual({ mfa_key: "mfa_4d5e6f" });
  });

  it("attaches a redacted snippet when a JSON error has no message", async () => {
    fetchMock.mockResolvedValueOnce(reply({ unexpected: "shape" }, { status: 400 }));
    const err = await getLoginParams(
      { serverUrl: "https://api.standardnotes.com" },
      "a@b.co",
      "challenge",
    ).catch((e) => e);
    expect((err as SnApiError).message).toMatch(/^HTTP 400: .*unexpected.*shape/);
  });

  it("redacts token-like runs inside a non-JSON snippet", async () => {
    const token = "A".repeat(40);
    fetchMock.mockResolvedValueOnce(
      new Response(`forbidden ${token} extra`, { status: 403, headers: { "Content-Type": "text/plain" } }),
    );
    await expect(
      getLoginParams({ serverUrl: "https://example.test" }, "a@b.co", "challenge"),
    ).rejects.toThrow(/\[REDACTED\]/);
  });
});
