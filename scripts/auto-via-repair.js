// Bounded repair of automatic through-vias only; independent KiCad DRC is still mandatory.
const eps=1e-7, clearance=.225, step=.05, radius=1.5;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const near=(a,b)=>distance(a,b)<eps;
const xy=p=>({x:p.x,y:p.y});
const pointSegment=(p,a,b)=>{const dx=b.x-a.x,dy=b.y-a.y,d=dx*dx+dy*dy,t=d?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/d)):0;return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)};
const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
function segmentDistance(a,b,c,d){
  if(Math.max(a.x,b.x)+eps>=Math.min(c.x,d.x)&&Math.max(c.x,d.x)+eps>=Math.min(a.x,b.x)&&Math.max(a.y,b.y)+eps>=Math.min(c.y,d.y)&&Math.max(c.y,d.y)+eps>=Math.min(a.y,b.y)&&cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0)return 0;
  return Math.min(pointSegment(a,c,d),pointSegment(b,c,d),pointSegment(c,a,b),pointSegment(d,a,b));
}
function padDistance(a,b,p){
  const x=p.x,y=p.y,w=p.width/2,h=p.height/2;
  const inside=q=>Math.abs(q.x-x)<=w&&Math.abs(q.y-y)<=h;
  if(inside(a)||inside(b))return 0;
  const corners=[{x:x-w,y:y-h},{x:x+w,y:y-h},{x:x+w,y:y+h},{x:x-w,y:y+h}];
  return Math.min(...corners.map((c,i)=>segmentDistance(a,b,c,corners[(i+1)%4])));
}
const offsets=[];
for(let i=-radius/step;i<=radius/step;i++)for(let j=-radius/step;j<=radius/step;j++)if(i*i+j*j>0&&Math.hypot(i,j)*step<=radius+eps)offsets.push({x:i*step,y:j*step});
offsets.sort((a,b)=>Math.hypot(a.x,a.y)-Math.hypot(b.x,b.y)||a.x-b.x||a.y-b.y);
export function repairAutoVias(input){
  const json=structuredClone(input),of=t=>json.filter(e=>e.type===t),traces=of('pcb_trace'),vias=of('pcb_via'),pads=of('pcb_smtpad'),boards=of('pcb_board');
  const report={moved:[],unresolved:[],orderReady:false};
  const fail=reason=>({json:input,report:{...report,moved:[],unsupported:reason}});
  if(!vias.length)return {json:input,report};
  const finite=(...x)=>x.every(Number.isFinite),positive=(...x)=>finite(...x)&&x.every(v=>v>0);
  if(boards.length!==1||boards[0].num_layers!==2||!positive(boards[0].width,boards[0].height)||!finite(boards[0].center?.x,boards[0].center?.y)||of('pcb_plated_hole').length||of('pcb_hole').length||of('pcb_copper_pour').length||pads.some(p=>p.shape!=='rect'||p.layer!=='top'||!finite(p.x,p.y)||!positive(p.width,p.height)||(p.ccw_rotation??0)!==0)||vias.length>64||traces.length>128||pads.length>128||traces.reduce((n,t)=>n+(t.route?.length??0),0)>1024)return fail('unsupported board geometry');
  const board=boards[0],ports=new Map(of('pcb_port').map(p=>[p.pcb_port_id,p.source_port_id])),netBySource=new Map(),netByTrace=new Map(),nets=new Set(of('source_net').map(n=>n.source_net_id));
  for(const t of of('source_trace')){
    const n=t.connected_source_net_ids?.[0];
    if(t.connected_source_net_ids?.length!==1||!nets.has(n))return fail('ambiguous source net');
    netByTrace.set(t.source_trace_id,n);
    for(const p of t.connected_source_port_ids??[]){if(netBySource.has(p)&&netBySource.get(p)!==n)return fail('ambiguous source port');netBySource.set(p,n);}
  }
  const padNet=p=>netBySource.get(ports.get(p.pcb_port_id)),traceNet=t=>netByTrace.get(t.source_trace_id);
  if(pads.some(p=>!padNet(p))||traces.some(t=>!traceNet(t)||!Array.isArray(t.route)||t.route.length>512||t.route.some(p=>!finite(p.x,p.y)||!(p.route_type==='via'||p.route_type==='wire'&&['top','bottom'].includes(p.layer)&&positive(p.width)))))return fail('unresolved copper identity or geometry');
  const links=[];
  for(const v of vias){
    const ts=traces.filter(t=>t.pcb_trace_id===v.pcb_trace_id);
    if(ts.length!==1||!positive(v.outer_diameter,v.hole_diameter)||!finite(v.x,v.y)||v.layers?.length!==2||!v.layers.includes('top')||!v.layers.includes('bottom'))return fail('unsupported via');
    const t=ts[0],indices=t.route.map((p,i)=>p.route_type==='via'&&near(p,v)?i:-1).filter(i=>i>=0);
    if(indices.length!==1)return fail('via representation mismatch');
    const i=indices[0],a=t.route[i-1],b=t.route[i+1],p=t.route[i];
    if(a?.route_type!=='wire'||b?.route_type!=='wire'||!near(a,v)||!near(b,v)||a.layer===b.layer||!(p.from_layer===a.layer&&p.to_layer===b.layer||p.from_layer===b.layer&&p.to_layer===a.layer)||a.start_pcb_port_id||a.end_pcb_port_id||b.start_pcb_port_id||b.end_pcb_port_id||t.route[i-2]?.route_type!=='wire'||t.route[i+2]?.route_type!=='wire')return fail('unsupported via transition');
    links.push({v,t,i,net:traceNet(t)});
  }
  if(traces.reduce((n,t)=>n+t.route.filter(p=>p.route_type==='via').length,0)!==links.length||new Set(links.map(l=>l.t.pcb_trace_id+':'+l.i)).size!==links.length)return fail('unmatched route via');
  const foreignPadClear=(q,r,n)=>pads.every(p=>padNet(p)===n||padDistance(q,q,p)+eps>=r+clearance);
  const inBoard=(q,r)=>Math.abs(q.x-board.center.x)+r+.5<=board.width/2&&Math.abs(q.y-board.center.y)+r+.5<=board.height/2;
  const segments=()=>traces.flatMap(t=>t.route.flatMap((b,i)=>{const a=t.route[i-1];return a?.route_type==='wire'&&b.route_type==='wire'&&a.layer===b.layer?[{a,b,r:Math.max(a.width,b.width)/2,layer:a.layer,net:traceNet(t)}]:[]}));
  for(const l of links){
    const {v,t,i,net}=l,r=v.outer_diameter/2;
    if(foreignPadClear(v,r,net))continue;
    const before=xy(v),foreignSegments=segments().filter(s=>s.net!==net),foreignVias=links.filter(k=>k!==l&&k.net!==net),left=t.route[i-2],right=t.route[i+2],lr=t.route[i-1],rr=t.route[i+1];
    const segmentClear=(a,b,w,layer)=>distance(a,b)>eps&&inBoard(a,w)&&inBoard(b,w)&&(!('top'===layer)||pads.every(p=>padNet(p)===net||padDistance(a,b,p)+eps>=w+clearance))&&foreignSegments.every(s=>s.layer!==layer||segmentDistance(a,b,s.a,s.b)+eps>=w+s.r+clearance)&&foreignVias.every(k=>pointSegment(k.v,a,b)+eps>=w+k.v.outer_diameter/2+clearance);
    const q=offsets.map(o=>({x:before.x+o.x,y:before.y+o.y})).find(q=>inBoard(q,r)&&foreignPadClear(q,r,net)&&pads.every(p=>padNet(p)!==net||padDistance(q,q,p)+eps>=r)&&links.every(k=>k===l||distance(q,k.v)+eps>=r+k.v.outer_diameter/2+clearance)&&foreignSegments.every(s=>pointSegment(q,s.a,s.b)+eps>=r+s.r+clearance)&&segmentClear(left,q,Math.max(left.width,lr.width)/2,lr.layer)&&segmentClear(q,right,Math.max(right.width,rr.width)/2,rr.layer));
    if(!q){report.unresolved.push(v.pcb_via_id);continue;}
    for(const p of [v,lr,t.route[i],rr])Object.assign(p,q);
    report.moved.push({id:v.pcb_via_id,from:before,to:q});
  }
  return {json,report};
}
