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
  return {
    ...actual,
    sync: syncMock,
    getLoginParams: getLoginParamsMock,
    login: loginMock,
  };
});

vi.mock("./session.js", () => ({
  loadSession: loadSessionMock,
  saveSession: saveSessionMock,
  deleteSession: vi.fn(),
}));

import { SnApiError } from "./http.js";
import { createClientFromLogin, createClientFromSession } from "./client.js";

describe("createClientFromSession bootstrap", () => {
  afterEach(() => {
    syncMock.mockReset();
    loadSessionMock.mockReset();
    saveSessionMock.mockReset();
    getLoginParamsMock.mockReset();
    loginMock.mockReset();
  });

  it("ignores the stored syncToken so the cold-boot sync is full (fetches items_keys)", async () => {
    loadSessionMock.mockResolvedValue({
      serverUrl: "https://example.test",
      email: "a@b.co",
      sessionPayload: { access_token: "tok", refresh_token: "ref" },
      masterKeyHex: "00".repeat(32),
      keyParams: { version: "004", identifier: "a@b.co", pw_nonce: "n" },
      syncToken: "stale-token-from-previous-process",
      savedAt: new Date().toISOString(),
    });

    // No items_key comes back, so the first sync fails ("No items_key
    // decrypted"). The server starts anyway, without a loaded vault; tool
    // calls sync first and report the error. What we care about here is the
    // syncToken passed to http.sync on the first call.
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
    const firstCallParams = syncMock.mock.calls[0]?.[1];
    expect(firstCallParams?.syncToken).toBeUndefined();
  });
});

describe("Standard Notes unavailable", () => {
  const session = {
    serverUrl: "https://example.test",
    email: "a@b.co",
    sessionPayload: { access_token: "tok", refresh_token: "ref" },
    masterKeyHex: "00".repeat(32),
    keyParams: { version: "004", identifier: "a@b.co", pw_nonce: "n" },
    savedAt: new Date().toISOString(),
  };

  afterEach(() => {
    syncMock.mockReset();
    loadSessionMock.mockReset();
    vi.useRealTimers();
  });

  it("starts anyway when the first sync gets a 503, and tool calls get a clear sn_unavailable error", async () => {
    vi.useFakeTimers();
    loadSessionMock.mockResolvedValue(session);
    syncMock.mockRejectedValue(new SnApiError("Non-JSON response (status 503): upstream connect error", undefined, 503, undefined));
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
    loadSessionMock.mockResolvedValue(session);
    syncMock.mockRejectedValue(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }));
    await createClientFromSession({ serverUrl: "https://example.test", email: "a@b.co" });
    const callsAfterStart = syncMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(syncMock.mock.calls.length).toBeGreaterThan(callsAfterStart);
    const afterFirstRetry = syncMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(syncMock.mock.calls.length).toBeGreaterThan(afterFirstRetry);
  });

  it("does not retry in the background on errors waiting won't fix", async () => {
    vi.useFakeTimers();
    loadSessionMock.mockResolvedValue(session);
    syncMock.mockRejectedValue(new SnApiError("Invalid request", "invalid", 400, undefined));
    await createClientFromSession({ serverUrl: "https://example.test", email: "a@b.co" });
    const calls = syncMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(300_000);
    expect(syncMock.mock.calls.length).toBe(calls);
  });

  it("runs one sync at a time: overlapping tool calls share it", async () => {
    loadSessionMock.mockResolvedValue(session);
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
  afterEach(() => {
    syncMock.mockReset();
    loadSessionMock.mockReset();
    saveSessionMock.mockReset();
    getLoginParamsMock.mockReset();
    loginMock.mockReset();
  });

  // SN verifies MFA inside the /v2/login-params handler — when 2FA is enabled,
  // the FIRST getLoginParams call comes back as 401 mfa-required. This test
  // pins down the contract: the prompt fires, the user's code goes back via
  // a second getLoginParams call with `{ [mfa_key]: code }`, and ONLY THEN do
  // we hit /v2/login. The previous 0.3.4 release wrapped the try/catch around
  // http.login instead, so the MFA error from login-params propagated straight
  // to the logger as "Login failed" without ever prompting (issue #3, Adaluin).
  it("prompts for the 2FA code on mfa-required from /v2/login-params and resubmits with mfa_<key>=code", async () => {
    let getLoginParamsCalls = 0;
    getLoginParamsMock.mockImplementation(async (_cfg, _email, _challenge, extra?: Record<string, string>) => {
      getLoginParamsCalls += 1;
      if (getLoginParamsCalls === 1) {
        // First attempt: server demands MFA.
        throw new SnApiError(
          "Please enter your two-factor authentication code.",
          "mfa-required",
          401,
          { mfa_key: "mfa_1a2b3c" },
        );
      }
      // Second attempt: the MFA code has to be in the body, under the key the
      // server gave us. Anything else means the wrong endpoint got the code.
      expect(extra).toEqual({ mfa_1a2b3c: "654321" });
      return {
        identifier: "a@b.co",
        pw_nonce: "deadbeef".repeat(8),
        version: "004",
      };
    });
    loginMock.mockResolvedValue({
      session: {
        access_token: "tok",
        refresh_token: "ref",
        access_expiration: 0,
        refresh_expiration: 0,
      },
      key_params: {
        version: "004",
        identifier: "a@b.co",
        pw_nonce: "deadbeef".repeat(8),
      },
      user: { uuid: "u-uuid", email: "a@b.co" },
    });
    syncMock.mockResolvedValue({
      retrieved_items: [],
      saved_items: [],
      conflicts: [],
      sync_token: "tok",
    });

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
    // Login must never see the MFA code — that's a /v2/login-params concern.
    const loginArgs = loginMock.mock.calls[0];
    expect(loginArgs).toHaveLength(4);
  });

  it("fails fast (without ever calling login) when 2FA is enabled but no mfaPrompt is provided", async () => {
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
