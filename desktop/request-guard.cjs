const { timingSafeEqual } = require("node:crypto");

const capabilityHeader = "x-granary-capability";
const maxActionBytes = 1024 * 1024;
const maxPdfBytes = 10 * 1024 * 1024;
const allowedMethods = new Set(["GET", "HEAD", "POST"]);
const pendingUpload = /^\/api\/documents\/[a-f0-9-]{36}\/pending$/i;
const documentItem = /^\/api\/documents\/[a-f0-9-]{36}$/i;

function requestStatus(request, capability, origin, readOnly = false) {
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
  if (readOnly && method !== "GET" && method !== "HEAD") return 405;
  const pdfPut = method === "PUT" && pendingUpload.test(url);
  const pdfDelete = method === "DELETE" && documentItem.test(url);
  if (!allowedMethods.has(method) && !pdfPut && !pdfDelete) return 405;
  if (method === "POST" || pdfPut || pdfDelete) {
    if (headers.origin !== origin) return 403;
    if (pdfDelete) return (headers["content-length"] ?? "0") === "0" && !headers["transfer-encoding"] ? 200 : 400;
    if (!/^\d+$/.test(headers["content-length"] ?? "") || headers["transfer-encoding"]) return 411;
    if (Number(headers["content-length"]) > (pdfPut ? maxPdfBytes : maxActionBytes)) return 413;
    if (pdfPut && headers["content-type"] !== "application/pdf") return 415;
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
