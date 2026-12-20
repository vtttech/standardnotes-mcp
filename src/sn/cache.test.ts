import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cacheTtlMs, DEFAULT_CACHE_TTL_MS, ensureFresh } from "./cache.js";

// Freeze the clock so age arithmetic in ensureFresh is deterministic.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-06T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ensureFresh", () => {
  it("refreshes a snapshot that has never synced", async () => {
    const refresh = vi.fn(async () => {});
    await ensureFresh({ lastSyncAt: 0 }, 30_000, refresh);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("serves a snapshot younger than the TTL without refreshing", async () => {
    const refresh = vi.fn(async () => {});
    await ensureFresh({ lastSyncAt: Date.now() - 5_000 }, 30_000, refresh);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refreshes once the TTL has been exceeded", async () => {
    const refresh = vi.fn(async () => {});
    await ensureFresh({ lastSyncAt: Date.now() - 31_000 }, 30_000, refresh);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes unconditionally when maxAgeMs is zero", async () => {
    const refresh = vi.fn(async () => {});
    await ensureFresh({ lastSyncAt: Date.now() - 100 }, 0, refresh);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("never refreshes when maxAgeMs is negative", async () => {
    const refresh = vi.fn(async () => {});
    await ensureFresh({ lastSyncAt: 0 }, -1, refresh);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("lets a refresh failure bubble up", async () => {
    const refresh = vi.fn(async () => {
      throw new Error("network down");
    });
    await expect(ensureFresh({ lastSyncAt: 0 }, 30_000, refresh)).rejects.toThrow(/network down/);
  });

  it("treats an age equal to the TTL as still fresh", async () => {
    const refresh = vi.fn(async () => {});
    await ensureFresh({ lastSyncAt: Date.now() - 30_000 }, 30_000, refresh);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("cacheTtlMs", () => {
  const saved = process.env.SN_CACHE_TTL_MS;
  afterEach(() => {
    if (saved === undefined) delete process.env.SN_CACHE_TTL_MS;
    else process.env.SN_CACHE_TTL_MS = saved;
  });

  it("defaults when the variable is unset", () => {
    delete process.env.SN_CACHE_TTL_MS;
    expect(cacheTtlMs()).toBe(DEFAULT_CACHE_TTL_MS);
  });

  it("defaults when the variable is blank", () => {
    process.env.SN_CACHE_TTL_MS = "";
    expect(cacheTtlMs()).toBe(DEFAULT_CACHE_TTL_MS);
  });

  it("reads a plain number", () => {
    process.env.SN_CACHE_TTL_MS = "5000";
    expect(cacheTtlMs()).toBe(5000);
  });

  it("honours 0 for strict per-call refresh", () => {
    process.env.SN_CACHE_TTL_MS = "0";
    expect(cacheTtlMs()).toBe(0);
  });

  it("honours -1 to switch refresh off", () => {
    process.env.SN_CACHE_TTL_MS = "-1";
    expect(cacheTtlMs()).toBe(-1);
  });

  it("falls back to the default for a non-numeric value", () => {
    process.env.SN_CACHE_TTL_MS = "not-a-number";
    expect(cacheTtlMs()).toBe(DEFAULT_CACHE_TTL_MS);
  });
});