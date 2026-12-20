import { afterEach, describe, expect, it, vi } from "vitest";

const {
  syncMock,
  loadSessionMock,
  saveSessionMock,
  getLoginParamsMock,
  loginMock,
} = vi.hoisted(() => ({
  syncMock: vi.fn(),
  loadSessionMock: vi.fn(),
  saveSessionMock: vi.fn(),
  getLoginParamsMock: vi.fn(),
  loginMock: vi.fn(),
}));

vi.mock("./http.js", async () => {
  const actual = await vi.importActual<typeof import("./http.js")>("./http.js");
  return { ...actual, sync: syncMock, getLoginParams: getLoginParamsMock, login: loginMock };
});

vi.mock("./session.js", () => ({
  loadSession: loadSessionMock,
  saveSession: saveSessionMock,
  deleteSession: vi.fn(),
}));

import { SnApiError } from "./http.js";
import { createClientFromLogin, createClientFromSession } from "./client.js";

const SESSION = {
  serverUrl: "https://example.test",
  email: "a@b.co",
  sessionPayload: { access_token: "tok", refresh_token: "ref" },
  masterKeyHex: "00".repeat(32),
  keyParams: { version: "004", identifier: "a@b.co", pw_nonce: "n" },
  savedAt: new Date().toISOString(),
};

function resetMocks(): void {
  syncMock.mockReset();
  loadSessionMock.mockReset();
  saveSessionMock.mockReset();
  getLoginParamsMock.mockReset();
  loginMock.mockReset();
}

describe("createClientFromSession bootstrap", () => {
  afterEach(resetMocks);

  it("ignores the stored syncToken so the cold-boot sync is full (fetches items_keys)", async () => {
    loadSessionMock.mockResolvedValue({
      ...SESSION,
      syncToken: "stale-token-from-previous-process",
    });

    // No items_key comes back, so the first sync fails; the server starts
    // anyway. What matters here is the syncToken sent to http.sync first.
    syncMock.mockResolvedValue({
      retrieved_items: [],
      saved_items: [],
      conflicts: [],
      sync_token: "fresh-token",
    });

    const client = await createClientFromSession({
      serverUrl: "https://example.test",
      email: "a@b.co",
    });
    expect(client.ready()).toBe(false);
    await expect(client.listNotes({ limit: 5, offset: 0, includeTrashed: false })).rejects.toThrow(
      /No items_key decrypted/,
    );

    expect(syncMock).toHaveBeenCalled();
    expect(syncMock.mock.calls[0]?.[1]?.syncToken).toBeUndefined();
  });
});

describe("Standard Notes unavailable", () => {
  afterEach(() => {
    syncMock.mockReset();
    loadSessionMock.mockReset();
    vi.useRealTimers();
  });

  it("starts anyway on a 503, and tool calls report a clear sn_unavailable error", async () => {
    vi.useFakeTimers();
    loadSessionMock.mockResolvedValue(SESSION);
    syncMock.mockRejectedValue(
      new SnApiError("Non-JSON response (status 503): upstream connect error", undefined, 503, undefined),
    );
    const client = await createClientFromSession({ serverUrl: "https://example.test", email: "a@b.co" });
    expect(client.ready()).toBe(false);
    // No tags are loaded yet, so no false "SN_READ_TAGS matched no tag" warnings.
    expect(client.scopeReport()).toBeNull();
    await expect(client.listTags()).rejects.toMatchObject({
      reason: "sn_unavailable",
      message: expect.stringContaining("HTTP 503"),
    });
  });

  it("retries in the background until Standard Notes answers", async () => {
    vi.useFakeTimers();
    loadSessionMock.mockResolvedValue(SESSION);
    syncMock.mockRejectedValue(
      Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }),
    );
    await createClientFromSession({ serverUrl: "https://example.test", email: "a@b.co" });
    const before = syncMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(syncMock.mock.calls.length).toBeGreaterThan(before);
    const afterFirst = syncMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(syncMock.mock.calls.length).toBeGreaterThan(afterFirst);
  });

  it("does not retry in the background on errors waiting won't fix", async () => {
    vi.useFakeTimers();
    loadSessionMock.mockResolvedValue(SESSION);
    syncMock.mockRejectedValue(new SnApiError("Invalid request", "invalid", 400, undefined));
    await createClientFromSession({ serverUrl: "https://example.test", email: "a@b.co" });
    const calls = syncMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(300_000);
    expect(syncMock.mock.calls.length).toBe(calls);
  });

  it("runs one sync at a time: overlapping tool calls share it", async () => {
    loadSessionMock.mockResolvedValue(SESSION);
    let release: () => void = () => {};
    syncMock.mockRejectedValueOnce(new SnApiError("down", undefined, 503, undefined));
    const client = await createClientFromSession({ serverUrl: "https://example.test", email: "a@b.co" });
    syncMock.mockReset();
    syncMock.mockImplementation(
      () =>
        new Promise((_, reject) => {
          release = () => reject(new SnApiError("still down", undefined, 502, undefined));
        }),
    );
    const a = client.listTags();
    const b = client.listTags();
    await Promise.resolve();
    expect(syncMock).toHaveBeenCalledTimes(1);
    release();
    await expect(a).rejects.toMatchObject({ reason: "sn_unavailable" });
    await expect(b).rejects.toMatchObject({ reason: "sn_unavailable" });
  });
});

describe("createClientFromLogin MFA handling", () => {
  afterEach(resetMocks);

  // SN verifies MFA inside /v2/login-params: with 2FA enabled the first
  // getLoginParams call comes back 401 mfa-required. The prompt fires, the
  // code goes back via a second getLoginParams call with { [mfa_key]: code },
  // and only then do we hit /v2/login.
  it("prompts for the 2FA code and resubmits with mfa_<key>=code", async () => {
    let attempts = 0;
    getLoginParamsMock.mockImplementation(
      async (_cfg: unknown, _email: unknown, _challenge: unknown, extra?: Record<string, string>) => {
        attempts += 1;
        if (attempts === 1) {
          throw new SnApiError(
            "Please enter your two-factor authentication code.",
            "mfa-required",
            401,
            { mfa_key: "mfa_1a2b3c" },
          );
        }
        expect(extra).toEqual({ mfa_1a2b3c: "654321" });
        return { identifier: "a@b.co", pw_nonce: "deadbeef".repeat(8), version: "004" };
      },
    );
    loginMock.mockResolvedValue({
      session: { access_token: "tok", refresh_token: "ref", access_expiration: 0, refresh_expiration: 0 },
      key_params: { version: "004", identifier: "a@b.co", pw_nonce: "deadbeef".repeat(8) },
      user: { uuid: "u-uuid", email: "a@b.co" },
    });
    syncMock.mockResolvedValue({ retrieved_items: [], saved_items: [], conflicts: [], sync_token: "tok" });

    const mfaPrompt = vi.fn().mockResolvedValue("654321");

    await expect(
      createClientFromLogin(
        { serverUrl: "https://example.test", email: "a@b.co" },
        "correct horse battery staple",
        mfaPrompt,
      ),
    ).rejects.toThrow(/No items_key decrypted/);

    expect(mfaPrompt).toHaveBeenCalledTimes(1);
    expect(getLoginParamsMock).toHaveBeenCalledTimes(2);
    expect(loginMock).toHaveBeenCalledTimes(1);
    // Login must never see the MFA code â€” that's a /v2/login-params concern.
    expect(loginMock.mock.calls[0]).toHaveLength(4);
  });

  it("fails fast (without calling login) when 2FA is on but no mfaPrompt is provided", async () => {
    getLoginParamsMock.mockRejectedValueOnce(
      new SnApiError(
        "Please enter your two-factor authentication code.",
        "mfa-required",
        401,
        { mfa_key: "mfa_1a2b3c" },
      ),
    );

    await expect(
      createClientFromLogin(
        { serverUrl: "https://example.test", email: "a@b.co" },
        "correct horse battery staple",
      ),
    ).rejects.toThrow(/Two-factor authentication is enabled/);

    expect(loginMock).not.toHaveBeenCalled();
  });
});
