// Conservative terminal-to-copper projected overlap; no assembly qualification.
export function roundedContactLowerBound(w,h,r,tw,th,dx,dy,ux,uy){
  if(![w,h,r,tw,th,dx,dy,ux,uy].every(Number.isFinite)||w<=0||h<=0||tw<=0||th<=0||r<0||r>Math.min(w,h)/2+1e-8||ux<0||uy<0)
    throw Error("Invalid rounded contact geometry");
  r=Math.min(r,w/2,h/2);
  const overlap=(a,b,d,u)=>Math.max(0,Math.min(a,b,(a+b)/2-Math.abs(d)-u));
  if(r===0)return overlap(w,tw,dx,ux)*overlap(h,th,dy,uy);
  // Each strip lies wholly inside the rounded rectangle. The strips are
  // disjoint, so their individual worst-case overlaps may safely be summed.
  // Evaluate both axes and retain the legacy cross rectangles as lower bounds.
  const strips=(width,height,tWidth,tHeight,x,y,uX,uY)=>{
    const core=height/2-r;
    let sum=overlap(width,tWidth,x,uX)*overlap(2*core,tHeight,y,uY);
    const count=32;
    for(let i=0;i<count;i++){
      const lo=r*i/count,hi=r*(i+1)/count;
      const half=Math.max(0,width/2-r+Math.sqrt(Math.max(0,(r-hi)*(r+hi))));
      const mid=core+(lo+hi)/2;
      sum+=overlap(2*half,tWidth,x,uX)*
        (overlap(hi-lo,tHeight,y+mid,uY)+overlap(hi-lo,tHeight,y-mid,uY));
    }
    return sum;
  };
  const legacy=Math.max(overlap(w,tw,dx,ux)*overlap(h-2*r,th,dy,uy),
    overlap(w-2*r,tw,dx,ux)*overlap(h,th,dy,uy));
  return Math.min(tw*th,w*h,Math.max(legacy,strips(w,h,tw,th,dx,dy,ux,uy),strips(h,w,th,tw,dy,dx,uy,ux)));
}
