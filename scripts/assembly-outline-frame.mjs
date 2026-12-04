// Bounded native rectangular outline / POS coordinate-frame check, not a Gerber parser for arbitrary boards.
export function auditOutline(board, gerber) {
  if(!board.startsWith('(kicad_pcb (version 20240108) (generator pcbwb_reference_review)'))
    throw Error("Unsupported reference board");
  const rects=board.split(/\r?\n/).filter(l=>l.includes('(layer "Edge.Cuts")')&&l.startsWith("(gr_"));
  const rect=rects.length===1&&rects[0].match(/^\(gr_rect \(start (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)\) \(end (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)\) \(stroke \(width 0\.05\) \(type default\)\) \(fill none\) \(layer "Edge\.Cuts"\) \(uuid "[0-9a-f-]+"\)\)$/);
  if(!rect) throw Error("Expected one native rectangular outline");
  const [x1,y1,x2,y2]=rect.slice(1).map(Number);
  if(![x1,y1,x2,y2].every(v=>Number.isFinite(v)&&Math.abs(v)<=10000)||x1>=x2||y1>=y2) throw Error("Invalid board outline");
  const lines=gerber.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const fmt=lines.filter(l=>/^%FSLAX[1-6][3-6]Y[1-6][3-6]\*%$/.test(l));
  if(fmt.length!==1||lines.filter(l=>l==="%MOMM*%").length!==1||lines.at(-1)!=="M02*"||
      lines.filter(l=>/^(?:%TF\.FileFunction,Profile,(?:NP|P)\*%|G04 #@! TF\.FileFunction,Profile,(?:NP|P)\*)$/.test(l)).length!==1)
    throw Error("Unsupported Gerber outline header");
  const f=fmt[0].match(/X(\d)(\d)Y(\d)(\d)/);
  if(f[1]!==f[3]||f[2]!==f[4]) throw Error("Mismatched Gerber axis formats");
  const scale=10**Number(f[2]), maxDigits=Number(f[1])+Number(f[2]);
  const toGrid=n=>{const scaled=n*scale,rounded=Math.round(scaled);if(Math.abs(scaled-rounded)>1e-5)throw Error("Outline exceeds Gerber precision");return rounded;};
  const point=(x,y)=>`${x},${y}`;
  const edge=(a,b)=>[a,b].sort().join("|");
  const corners=[[x1,-y1],[x2,-y1],[x2,-y2],[x1,-y2]].map(([x,y])=>point(toGrid(x),toGrid(y)));
  const expected=new Set(corners.map((p,i)=>edge(p,corners[(i+1)%4])));
  const drawn=new Set();
  let previous, aperture, interpolation=false, ended=false, formatSeen=false, unitsSeen=false;
  const apertures=new Set();
  for(const line of lines){
    if(ended)throw Error("Data after Gerber terminator");
    if(line==="M02*"){ended=true;continue;}
    if(line===fmt[0]){formatSeen=true;continue;}
    if(line==="%MOMM*%"){unitsSeen=true;continue;}
    if(/^G04(?: .*)?\*$/.test(line)||/^%(?:TF|TA|TO|TD)(?:[^%*]*)\*%$/.test(line)||line==="%LPD*%")continue;
    const add=line.match(/^%ADD(\d+)C,(\d+(?:\.\d+)?)\*%$/);
    if(add){if(Number(add[1])<10||Number(add[2])<=0||apertures.has(add[1]))throw Error("Invalid outline aperture");apertures.add(add[1]);continue;}
    const select=line.match(/^D(\d+)\*$/);
    if(select&&apertures.has(select[1])){aperture=select[1];continue;}
    if(line==="G01*"){interpolation=true;continue;}
    const m=line.match(/^(G01)?X(-?\d+)Y(-?\d+)D0([12])\*$/);
    if(!m||!formatSeen||!unitsSeen||!aperture)throw Error("Unsupported Gerber outline command: "+line.slice(0,80));
    if(m[1])interpolation=true;
    if([m[2],m[3]].some(v=>v.replace(/^-/,"").length>maxDigits))throw Error("Invalid Gerber coordinate");
    const next=point(Number(m[2]),Number(m[3]));
    if(m[4]==="1"){
      if(!interpolation||previous===undefined)throw Error("Missing linear outline start");
      const e=edge(previous,next);
      if(!expected.has(e)||drawn.has(e))throw Error("Outline coordinate or edge mismatch");
      drawn.add(e);
    }
    previous=next;
  }
  if(drawn.size!==4||!ended)throw Error("Incomplete Gerber rectangle");
  return {outlineFrameParity:true,edges:4,coordinateResolutionMm:1/scale,
    posBoundsMm:{minX:x1,maxX:x2,minY:-y2,maxY:-y1}};
}
