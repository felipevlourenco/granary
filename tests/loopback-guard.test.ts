import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { capabilityHeader, prepareRequest, requestStatus } from "../desktop/request-guard.cjs";

const origin = "http://127.0.0.1:3900";
const capability = randomBytes(32).toString("base64url");
const headers = { host: "127.0.0.1:3900", [capabilityHeader]: capability };

describe("loopback request guard", () => {
  it("authenticates before dispatching both pages and assets", () => {
    for (const url of ["/", "/transactions?_rsc=x", "/_next/static/main.js"]) {
      expect(requestStatus({ method: "GET", headers: { host: headers.host }, url }, capability, origin)).toBe(403);
      expect(requestStatus({ method: "GET", headers, url }, capability, origin)).toBe(200);
    }
    expect(requestStatus({ method: "GET", headers: { ...headers, host: "localhost:3900" }, url: "/" }, capability, origin)).toBe(403);
    expect(requestStatus({ method: "GET", headers: { ...headers, "sec-fetch-site": "cross-site" }, url: "/" }, capability, origin)).toBe(403);
  });

  it("limits actions to bounded same-origin POSTs", () => {
    const request = { method: "POST", headers: { ...headers, origin, "content-length": "100" }, url: "/transactions" };
    expect(requestStatus(request, capability, origin)).toBe(200);
    expect(requestStatus({ ...request, headers: { ...request.headers, origin: "http://localhost:3900" } }, capability, origin)).toBe(403);
    expect(requestStatus({ ...request, headers: { ...request.headers, "transfer-encoding": "chunked" } }, capability, origin)).toBe(411);
    expect(requestStatus({ ...request, headers: { ...request.headers, "content-length": "1048577" } }, capability, origin)).toBe(413);
  });

  it("removes the capability and supplied forwarding metadata before Next", () => {
    const request = {
      headers: { ...headers, "x-forwarded-host": "localhost", forwarded: "host=localhost" },
      rawHeaders: ["Host", headers.host, "X-Granary-Capability", capability, "X-Forwarded-Host", "localhost", "Forwarded", "host=localhost"],
    };
    prepareRequest(request);
    expect(request.headers).toEqual({ host: headers.host });
    expect(request.rawHeaders).toEqual(["Host", headers.host]);
  });
});
