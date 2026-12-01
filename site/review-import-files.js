// Local files are evidence inputs, not a project or a manufacturing approval.
const MAX_EVIDENCE_BYTES = 128 * 1024;

async function readEvidence(file, label) {
  if (!file || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_EVIDENCE_BYTES)
    throw new Error(label + ": JSON must be 1–131072 bytes");
  const text = await file.text();
  if (new TextEncoder().encode(text).length > MAX_EVIDENCE_BYTES)
    throw new Error(label + ": JSON is too large");
  try { return JSON.parse(text); }
  catch { throw new Error(label + ": invalid JSON"); }
}

export async function prepareReviewedCatalogFiles(catalog, requestFile, candidateFile, importer) {
  const request = await readEvidence(requestFile, "Review request");
  const candidate = await readEvidence(candidateFile, "Part candidate");
  // Shared CLI validator is the only authority for deriving draft entries.
  const proposed = importer(catalog, request, candidate);
  return { filename: "pcbwb-proposed-catalog-" + candidate.lcsc + ".json", text: JSON.stringify(proposed, null, 2), evidence: {request,candidate} };
}
