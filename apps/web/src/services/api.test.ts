import { describe, expect, it } from "vitest";
import { resolveApiBaseUrl } from "./api";

describe("API origin selection", () => {
  it("uses the current loopback hostname for the API when no override is configured", () => {
    expect(resolveApiBaseUrl("127.0.0.1")).toBe("http://127.0.0.1:4000/api/v1");
    expect(resolveApiBaseUrl("localhost")).toBe("http://localhost:4000/api/v1");
  });

  it("normalizes a localhost override to the page loopback hostname", () => {
    expect(resolveApiBaseUrl("127.0.0.1", "http://localhost:4000/api/v1")).toBe("http://127.0.0.1:4000/api/v1");
  });

  it("preserves explicit non-loopback API configuration", () => {
    expect(resolveApiBaseUrl("127.0.0.1", "https://api.learnsphere.example/api/v1")).toBe("https://api.learnsphere.example/api/v1");
  });
});
