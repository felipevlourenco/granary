const { timingSafeEqual } = require("node:crypto");

const capabilityHeader = "x-granary-capability";
const maxActionBytes = 1024 * 1024;
const allowedMethods = new Set(["GET", "HEAD", "POST"]);

function requestStatus(request, capability, origin) {
  const { headers, method, url } = request;
  const supplied = headers[capabilityHeader];
  if (typeof supplied !== "string" || !/^[\w-]{43}$/.test(supplied)
    || !timingSafeEqual(Buffer.from(supplied), Buffer.from(capability))
    || headers.host !== new URL(origin).host
    || (headers.origin !== undefined && headers.origin !== origin)
    || (headers["sec-fetch-site"] !== undefined && !["none", "same-origin"].includes(headers["sec-fetch-site"]))) {
    return 403;
  }
  if (!url?.startsWith("/") || url.startsWith("//") || url.includes("\\")) return 400;
  if (!allowedMethods.has(method)) return 405;
  if (method === "POST") {
    if (headers.origin !== origin) return 403;
    if (!/^\d+$/.test(headers["content-length"] ?? "") || headers["transfer-encoding"]) return 411;
    if (Number(headers["content-length"]) > maxActionBytes) return 413;
  }
  return 200;
}

const privateHeader = (name) =>
  name === capabilityHeader || name === "forwarded" || name.startsWith("x-forwarded-");

function prepareRequest(request) {
  for (const name of Object.keys(request.headers)) {
    if (privateHeader(name)) delete request.headers[name];
  }
  for (let index = request.rawHeaders.length - 2; index >= 0; index -= 2) {
    if (privateHeader(request.rawHeaders[index].toLowerCase())) {
      request.rawHeaders.splice(index, 2);
    }
  }
}

module.exports = { capabilityHeader, requestStatus, prepareRequest };
