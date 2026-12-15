import { describe, expect, it } from "vitest";
import { sameOrigin } from "./aiDevProxy.ts";

describe("dev proxy origin check", () => {
  it("accepts the dev server's own origin, including loopback aliases", () => {
    expect(sameOrigin("http://localhost:5173", "localhost:5173")).toBe(true);
    expect(sameOrigin("http://127.0.0.1:5173", "localhost:5173")).toBe(true);
  });
  it("rejects other sites and other ports", () => {
    expect(sameOrigin("https://evil.example", "localhost:5173")).toBe(false);
    expect(sameOrigin("http://localhost:3000", "localhost:5173")).toBe(false);
    expect(sameOrigin("null", "localhost:5173")).toBe(false);
    expect(sameOrigin("http://localhost:5173", undefined)).toBe(false);
  });
});
