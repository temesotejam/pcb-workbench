// Diagnostic only: an outer terminal rectangle is an asserted envelope, not verified assembly evidence.
// Closed bounding boxes intentionally flag tangency and rounded-pad corner false positives.
export function possibleForeignPadContacts(pads,terminals){
  const pairs=[];
  for(const t of terminals){
    if(![t.x,t.y,t.maxWidth,t.maxHeight,t.uncertaintyX,t.uncertaintyY].every(Number.isFinite)||
       t.maxWidth<=0||t.maxHeight<=0||t.uncertaintyX<0||t.uncertaintyY<0)
      throw Error("Invalid outer terminal envelope");
    for(const p of pads){
      if(p.pin===t.pin)continue;
      if(![p.x,p.y,p.width,p.height].every(Number.isFinite)||p.width<=0||p.height<=0)
        throw Error("Invalid aligned copper envelope");
      const gx=Math.abs(p.x-t.x)-(p.width+t.maxWidth)/2-t.uncertaintyX;
      const gy=Math.abs(p.y-t.y)-(p.height+t.maxHeight)/2-t.uncertaintyY;
      if(gx<=1e-9&&gy<=1e-9)pairs.push({terminalPin:t.pin,padPin:p.pin});
    }
  }
  return pairs;
}
