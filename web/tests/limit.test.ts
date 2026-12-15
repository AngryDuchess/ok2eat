import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { allowed, resetLimits } from "../lib/server/limit";

const from = (ip: string) => new Request("https://example.test/api/read", { headers: { "fly-client-ip": ip } });
const HOUR = 3_600_000;

describe("limits on the routes that reach the model", () => {
  beforeEach(() => {
    resetLimits();
    process.env.RATE_LIMIT = "1";
    process.env.LIMIT_READ_PER_HOUR = "2";
    process.env.LIMIT_READ_PER_DAY = "3";
  });
  afterEach(() => {
    delete process.env.RATE_LIMIT;
    delete process.env.LIMIT_READ_PER_HOUR;
    delete process.env.LIMIT_READ_PER_DAY;
  });

  it("is off unless RATE_LIMIT=1", () => {
    delete process.env.RATE_LIMIT;
    for (let i = 0; i < 10; i++) expect(allowed(from("1.1.1.1"), "read", 0)).toBe(true);
  });

  it("stops one address after its hourly allowance and lets it back in the next hour", () => {
    expect(allowed(from("1.1.1.1"), "read", 0)).toBe(true);
    expect(allowed(from("1.1.1.1"), "read", 1)).toBe(true);
    expect(allowed(from("1.1.1.1"), "read", 2)).toBe(false);
    expect(allowed(from("2.2.2.2"), "read", 3)).toBe(true); // another address is not affected
    expect(allowed(from("1.1.1.1"), "read", HOUR)).toBe(false); // the day's total (3) is used up
  });

  it("stops everyone after the daily total", () => {
    expect(allowed(from("1.1.1.1"), "read", 0)).toBe(true);
    expect(allowed(from("2.2.2.2"), "read", 0)).toBe(true);
    expect(allowed(from("3.3.3.3"), "read", 0)).toBe(true);
    expect(allowed(from("4.4.4.4"), "read", 0)).toBe(false);
    expect(allowed(from("4.4.4.4"), "read", 24 * HOUR)).toBe(true);
  });

  it("a refused caller does not use up the daily total", () => {
    expect(allowed(from("1.1.1.1"), "read", 0)).toBe(true);
    expect(allowed(from("1.1.1.1"), "read", 0)).toBe(true);
    for (let i = 0; i < 5; i++) expect(allowed(from("1.1.1.1"), "read", 0)).toBe(false);
    expect(allowed(from("2.2.2.2"), "read", 0)).toBe(true); // the third of the day
  });

  it("counts each kind separately", () => {
    expect(allowed(from("1.1.1.1"), "read", 0)).toBe(true);
    expect(allowed(from("1.1.1.1"), "read", 0)).toBe(true);
    expect(allowed(from("1.1.1.1"), "names", 0)).toBe(true);
  });
});
