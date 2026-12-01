import { appendDraftCatalog } from "./draft-catalog.js";

// Bind an independently researched candidate to a saved search observation.
// This only checks consistency of supplied evidence, never the remote sources.
export function importReviewedPart(catalog, request, candidate) {
  const fail = message => { throw new Error(message); };
  if (request?.format !== "pcbwb-part-review-request" || request.version !== 1 ||
      request.orderReady !== false || request.reason !== "not-registered" ||
      request.source !== "https://jlcsearch.tscircuit.com/api/search")
    fail("Expected an unregistered review request");
  const observed = request.candidate;
  if (!observed || typeof observed.lcsc !== "string" || !/^C[1-9][0-9]{0,11}$/.test(observed.lcsc) ||
      observed.officialUrl !== "https://jlcpcb.com/partdetail/" + observed.lcsc ||
      typeof request.observedAt !== "string" || !Number.isFinite(Date.parse(request.observedAt)) ||
      new Date(request.observedAt).toISOString() !== request.observedAt)
    fail("Invalid review observation");
  if (!candidate || observed.lcsc !== candidate.lcsc ||
      typeof observed.manufacturerPart !== "string" || !observed.manufacturerPart ||
      observed.manufacturerPart !== candidate.manufacturerPart ||
      typeof observed.package !== "string" || !observed.package ||
      typeof candidate.package !== "string" || observed.package.toLowerCase() !== candidate.package.toLowerCase())
    fail("Reviewed identity differs from search observation");
  if (!candidate.pinoutEvidence) fail("Documented pinout evidence is required");
  // All identity, pin count, pinout and duplicate-ID validation and all
  // design-only defaults come from the existing importer. No approval flags.
  return appendDraftCatalog(catalog, [candidate]);
}
