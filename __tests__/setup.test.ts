import { afterEach, describe, expect, it, vi } from "vitest";
import { parseEnvLine, resolveVersion, splitImageReference } from "../src/setup.js";

describe("parseEnvLine", () => {
  it("splits on the first equals sign", () => {
    expect(parseEnvLine("AUTHENTIK_FOO__BAR=a=b")).toEqual({
      key: "AUTHENTIK_FOO__BAR",
      value: "a=b",
    });
  });

  it("allows an empty value", () => {
    expect(parseEnvLine("FOO=")).toEqual({ key: "FOO", value: "" });
  });

  it("rejects a line without an equals sign, without echoing it", () => {
    expect(() => parseEnvLine("s3cr3t")).toThrow("env: every line must be KEY=VALUE");
  });

  it("rejects an invalid variable name", () => {
    expect(() => parseEnvLine("1FOO=bar")).toThrow('env: "1FOO" is not a valid variable name');
  });
});

describe("splitImageReference", () => {
  it("splits an image and tag", () => {
    expect(splitImageReference("ghcr.io/goauthentik/server:2026.8")).toEqual({
      image: "ghcr.io/goauthentik/server",
      tag: "2026.8",
    });
  });

  it("keeps a registry port in the image", () => {
    expect(splitImageReference("127.0.0.1:5000/server:e2e")).toEqual({
      image: "127.0.0.1:5000/server",
      tag: "e2e",
    });
  });
});

describe("resolveVersion", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const stubIndex = () =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          families: [
            { family: "2026.11", version: "2026.11.0" },
            { family: "2026.8", version: "2026.8.7" },
          ],
        }),
      ),
    );

  it("picks stable and oldstable from the index", async () => {
    stubIndex();
    expect(await resolveVersion(0)).toBe("2026.11.0");
    expect(await resolveVersion(1)).toBe("2026.8.7");
  });

  it("fails when the family is missing", async () => {
    stubIndex();
    await expect(resolveVersion(2)).rejects.toThrow("no family at position 2");
  });
});
