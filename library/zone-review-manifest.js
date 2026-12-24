// Shared format/scope contract. Callers must still independently validate all design, evidence and archive contents.
export function zoneReviewManifestIdentity({fourLayer=false,mixedSides=false,singleMount=false,includeSilk=false,includeParts=false,includeGerbers=false,silkPreview=false}={}){
  if([fourLayer,mixedSides,singleMount,includeSilk,includeParts,includeGerbers,silkPreview].some(v=>typeof v!=="boolean")||
     (mixedSides&&!fourLayer)||
     (singleMount&&(!fourLayer||mixedSides||silkPreview||!includeGerbers))||
     (includeParts&&(!includeGerbers||(!singleMount&&!includeSilk)))||
     (silkPreview&&(!mixedSides||!includeSilk||includeGerbers||includeParts))||
     (includeSilk&&!includeGerbers&&!silkPreview))
    throw Error("Unsupported zone review identity");
  if(singleMount&&includeSilk)return includeParts?
    {format:"pcbwb-common-single-mount-four-layer-zoned-silk-parts-review",scope:"filled-board-plot-anchor-review-only"}:
    {format:"pcbwb-common-single-mount-four-layer-zoned-silk-review",scope:"filled-board-silk-plot-review-only"};
  if(singleMount)return includeParts?
    {format:"pcbwb-common-single-mount-four-layer-zone-parts-review",scope:"filled-board-plot-anchor-review-only"}:
    {format:"pcbwb-common-single-mount-four-layer-zone-plot-review",scope:"filled-board-plot-review-only"};
  if(silkPreview)return {format:"pcbwb-common-mixed-four-layer-zoned-silk-fill-review",scope:"filled-board-silk-preview-only"};
  if(includeSilk){
    if(mixedSides&&includeParts)return {format:"pcbwb-common-mixed-four-layer-zoned-silk-parts-review",scope:"filled-board-silk-plot-anchor-review-only"};
    return {format:mixedSides?"pcbwb-common-mixed-four-layer-zoned-silk-review":"pcbwb-common-zoned-silk-review",scope:"filled-board-silk-plot-review-only"};
  }
  return {format:mixedSides?"pcbwb-common-mixed-four-layer-zone-fill-review":fourLayer?"pcbwb-common-four-layer-zone-fill-review":"pcbwb-common-zone-fill-review",
    scope:includeGerbers?"filled-board-plot-review-only":"filled-board-review-only"};
}
