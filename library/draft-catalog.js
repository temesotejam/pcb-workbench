import { documentedPinFunctions } from "../site/pin-functions.js";
import { numberedChipProps } from "./numbered-chip.js";

// Import reviewed identity evidence, not a live inventory feed. All new parts
// start as logical-only drafts; the caller cannot set manufacturing flags.
export function appendDraftCatalog(catalog, candidates) {
  if (catalog?.version !== 1 || !Array.isArray(catalog.parts)) throw new Error("Invalid catalog");
  if (!Array.isArray(candidates) || candidates.length < 1 || candidates.length > 100)
    throw new Error("Expected 1–100 draft candidates");
  const keys = new Set(["lcsc","manufacturer","manufacturerPart","kind","value","package","tier","description","identityChecked","pinCount","pinoutEvidence","assembly"]);
  const ids = new Set(catalog.parts.map(p => p.lcsc));
  const text = (s, max=160) => typeof s === "string" && s.length > 0 && s.length <= max && s.trim() === s && !/[\u0000-\u001f\u007f]/.test(s);
  const drafts = candidates.map(c => {
    if (!c || typeof c !== "object" || Array.isArray(c) || Object.keys(c).some(k => !keys.has(k)))
      throw new Error("Unexpected draft candidate field");
    if (typeof c.lcsc !== "string" || !/^C[1-9][0-9]{0,11}$/.test(c.lcsc) || ids.has(c.lcsc))
      throw new Error("Invalid or duplicate candidate C-number");
    if (!["manufacturer","manufacturerPart","value","package"].every(k=>text(c[k])) || !text(c.description,500) ||
        !["Basic","Extended"].includes(c.tier)) throw new Error("Incomplete candidate identity");
    if (typeof c.identityChecked !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(c.identityChecked))
      throw new Error("Invalid identity evidence date");
    const d = new Date(c.identityChecked+"T00:00:00Z");
    if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10)!==c.identityChecked)
      throw new Error("Invalid identity evidence date");
    // Only explicit plated connector identities enter this logical-only path.
    const tht = c.assembly === "tht";
    if (Object.hasOwn(c,"assembly") && !tht) throw new Error("Unsupported explicit assembly");
    if (tht && (c.kind !== "connector" || !Number.isInteger(c.pinCount) || c.pinCount < 2 || c.pinCount > 16 || !c.pinoutEvidence))
      throw new Error("THT connector requires 2–16 numbered pins and documented pinout evidence");
    // Whitelist identity fields and derive all physical/procurement defaults.
    const draft = {
      lcsc:c.lcsc, manufacturer:c.manufacturer, manufacturerPart:c.manufacturerPart,
      kind:c.kind, value:c.value, package:c.package, tier:c.tier, description:c.description,
      assembly:tht?"tht":"smd", footprint:"jlcpcb:"+c.lcsc, officialUrl:"https://jlcpcb.com/partdetail/"+c.lcsc,
      identityChecked:c.identityChecked, stock:null, priceUsd:null, availabilityChecked:null,
      geometryReviewed:false, datasheetReviewed:false, designOnly:true, pinCount:c.pinCount
    };
    if (!tht) numberedChipProps(draft);
    if (c.pinoutEvidence !== undefined) {
      const e=c.pinoutEvidence;
      const evidenceKeys = ["manufacturer","manufacturerPart","lcsc","package","datasheetUrl","orderingUrl","reference","pins"];
      if (!e || typeof e !== "object" || Array.isArray(e) || Object.keys(e).some(k=>!evidenceKeys.includes(k)))
        throw new Error("Invalid pinout evidence fields");
      draft.pinoutEvidence = Object.fromEntries(evidenceKeys.filter(k=>Object.hasOwn(e,k)).map(k=>[k,e[k]]));
      draft.pinoutEvidence.pins = documentedPinFunctions(draft);
    }
    ids.add(c.lcsc);
    return draft;
  });
  return {...catalog, parts:[...catalog.parts,...drafts]};
}

// Verify an already registered manifest against the same draft derivation used
// by the importer. Deliberate promotions require a different qualification
// workflow; a manifest check must never bless edited or promoted entries.
export function verifyDraftCatalog(catalog, candidates) {
  if (catalog?.version !== 1 || !Array.isArray(catalog.parts)) throw new Error("Invalid catalog");
  if (!Array.isArray(candidates) || candidates.length < 1 || candidates.length > 100)
    throw new Error("Expected 1–100 draft candidates");
  const ids = new Set(candidates.map(c=>c?.lcsc));
  const registered = catalog.parts.filter(p=>ids.has(p.lcsc));
  const base = {...catalog, parts:catalog.parts.filter(p=>!ids.has(p.lcsc))};
  const derived = appendDraftCatalog(base,candidates).parts.slice(base.parts.length);
  // JSON object key order is immaterial, but extra fields and array order are not.
  const canonical = v => Array.isArray(v) ? v.map(canonical) :
    v !== null && typeof v === "object" ?
      Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])) : v;
  for (const expected of derived) {
    const matches = registered.filter(p=>p.lcsc===expected.lcsc);
    if (matches.length!==1) throw new Error("Missing or duplicate registered draft: "+expected.lcsc);
    if (JSON.stringify(canonical(matches[0]))!==JSON.stringify(canonical(expected)))
      throw new Error("Registered draft differs from manifest: "+expected.lcsc);
  }
  return {verified:derived.length, lcsc:derived.map(p=>p.lcsc), scope:"draft-manifest-parity-only", orderReady:false};
}
