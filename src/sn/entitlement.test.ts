import { describe, expect, it } from "vitest";
import {
  canViewRevision,
  decideNoteType,
  entitlementFromRoles,
} from "./entitlement.js";

const free = entitlementFromRoles(["CORE_USER"]);
const plus = entitlementFromRoles(["CORE_USER", "PLUS_USER"]);
const pro = entitlementFromRoles(["PRO_USER"]);
const unknown = entitlementFromRoles(null);

describe("entitlementFromRoles", () => {
  it("maps SN roles to a plan", () => {
    expect(free.plan).toBe("free");
    expect(plus.plan).toBe("paid");
    expect(pro.plan).toBe("paid");
    expect(unknown.plan).toBe("unknown");
  });
});

describe("decideNoteType", () => {
  it("keeps any type on paid plans", () => {
    expect(decideNoteType("super", pro)).toEqual({ noteType: "super" });
  });
  it("downgrades paid editors to plain-text on free/unknown plans with a notice", () => {
    for (const e of [free, unknown]) {
      const d = decideNoteType("markdown", e);
      expect(d.noteType).toBe("plain-text");
      expect(d.notice).toMatch(/plain-text note/);
      expect(d.notice).not.toMatch(/paid|upgrade/i);
    }
  });
  it("refuses super on free plans", () => {
    expect(() => decideNoteType("super", free)).toThrow(/isn.t available on this account/);
  });
});

describe("canViewRevision follows the app's role windows", () => {
  it("free sees CORE revisions only", () => {
    expect(canViewRevision("CORE_USER", free)).toBe(true);
    expect(canViewRevision("PLUS_USER", free)).toBe(false);
    expect(canViewRevision("PRO_USER", free)).toBe(false);
  });
  it("plus sees up to PLUS, pro sees all", () => {
    expect(canViewRevision("PLUS_USER", plus)).toBe(true);
    expect(canViewRevision("PRO_USER", plus)).toBe(false);
    expect(canViewRevision("PRO_USER", pro)).toBe(true);
  });
  it("unknown required roles are not viewable", () => {
    expect(canViewRevision("FUTURE_ROLE", pro)).toBe(false);
  });
});
