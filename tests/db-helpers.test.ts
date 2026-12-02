import { describe, it, expect } from "vitest";
import { coerceIdForType } from "@/lib/db/helpers";

describe("Database Column Type Coercion Helpers", () => {
  it("returns null instead of throwing when a synthetic UUID is passed to an integer column", () => {
    expect(coerceIdForType("00000000-0000-0000-0000-000000000001", "integer")).toBeNull();
    expect(coerceIdForType("00000000-0000-0000-0000-000000000001", "bigint")).toBeNull();
  });

  it("converts numeric strings to numbers for integer columns", () => {
    expect(coerceIdForType("42", "integer")).toBe(42);
    expect(coerceIdForType(7, "integer")).toBe(7);
  });

  it("preserves valid UUIDs and rejects numeric IDs for uuid columns", () => {
    const uuid = "00000000-0000-0000-0000-000000000001";
    expect(coerceIdForType(uuid, "uuid")).toBe(uuid);
    expect(coerceIdForType("42", "uuid")).toBeNull();
  });

  it("passes string values through for text or unknown column types", () => {
    expect(coerceIdForType("abc", "text")).toBe("abc");
    expect(coerceIdForType(null, "uuid")).toBeNull();
  });
});
