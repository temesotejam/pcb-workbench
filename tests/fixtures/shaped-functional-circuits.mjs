// Functional circuit topology test candidates, not finished products.
// Synthetic plated contacts are lab interfaces, not supplier-qualified parts.
// External supply bypass and appropriate voltages/load are required.
const ep=s=>{const [ref,pin]=s.split(":");return {ref,pin};};
const group=s=>s.split(" ").map(ep);
const clean=n=>Number(n.toFixed(6))||0;
const contact=(ys)=>({format:"pcbwb-shaped-tht-reference",version:1,units:"mm",
  manufacturerPart:"SYNTHETIC_LAB_CONTACTS",package:"Lab test contacts",
  source:"https://github.com/temesotejam/pcb-workbench",drawing:"Synthetic lab contact geometry, not a supplier part",
  datum:"Top view X right Y up",pads:ys.map((y,i)=>({pin:String(i+1),x:0,y,width:1.8,height:1.6,drill:.8,shape:"rect"}))});
export function functionalShapedFixtures(references,resistor){
  const byId=id=>{const p=references.find(x=>x.lcsc===id);if(!p)throw Error("Missing real part reference "+id);return p;};
  const out=[];
  for(const version of [1,2])for(const kind of ["schmitt-pulldown","dual-follower"]){
    const doc={format:"pcbwb-detached-round-tht-board",version,
      board:{width:36,height:36,...(version===2?{copperLayerCount:4}:{})},components:[],nets:[],routes:[]};
    const c=(ref,reference,x,y)=>doc.components.push({ref,reference,pcb:{x,y,rotation:0}});
    const n=(name,pins)=>doc.nets.push({name,pins:group(pins)});
    const t=(net,from,to,points=[])=>doc.routes.push({id:"T"+(doc.routes.length+1),net,from:ep(from),to:ep(to),layer:"top",width:.22,
      waypoints:points.map(([x,y])=>({x,y}))});
    let groups,unconnected;
    if(kind==="schmitt-pulldown"){
      // SN74LVC1G17: A=2, GND=3, Y=4, VCC=5, NC=1.
      c("U1",byId("C7836"),0,0);c("R1",resistor,-6,0);
      c("J1",contact([3.5,-3.5]),-12,-.5);c("J2",contact([3.5,-3.5]),12,-.5);
      n("INPUT","U1:2 R1:2 J1:1");n("GND","U1:3 R1:1 J1:2");
      n("OUTPUT","U1:4 J2:2");n("VCC","U1:5 J2:1");
      t("INPUT","U1:2","R1:2");t("INPUT","R1:2","J1:1",[[-5,3]]);
      t("GND","U1:3","J1:2",[[-3,-.95],[-5,-2.5],[-10,-2.5]]);
      t("GND","R1:1","J1:2",[[-7,-4]]);
      t("OUTPUT","U1:4","J2:2",[[3,-.95]]);t("VCC","U1:5","J2:1",[[3,.95]]);
      groups=["J1:1 U1:2 R1:2","J1:2 U1:3 R1:1","J2:2 U1:4","J2:1 U1:5"];
      unconnected=[ep("U1:1")];
    }else{
      // LM358: both amplifiers connected as voltage followers. Inputs
      // and outputs are separately exposed; external dual/single supply as appropriate.
      c("U1",byId("C5423"),0,0);
      c("J1",contact([5,0,-5]),-12,0);c("J2",contact([5,0,-5]),12,0);
      n("A_OUT","U1:1 U1:2 J1:1");n("A_IN","U1:3 J1:2");n("V_MINUS","U1:4 J1:3");
      n("B_OUT","U1:6 U1:7 J2:2");n("B_IN","U1:5 J2:3");n("V_PLUS","U1:8 J2:1");
      t("A_OUT","U1:1","U1:2");t("A_OUT","U1:1","J1:1",[[-5,1.905]]);
      t("A_IN","U1:3","J1:2",[[-5,-.635]]);t("V_MINUS","U1:4","J1:3",[[-5,-1.905]]);
      t("B_OUT","U1:7","U1:6");t("B_OUT","U1:7","J2:2",[[5,.635]]);
      t("B_IN","U1:5","J2:3",[[5,-1.905]]);t("V_PLUS","U1:8","J2:1",[[5,1.905]]);
      groups=["J1:1 U1:1 U1:2","J1:2 U1:3","J1:3 U1:4","J2:2 U1:6 U1:7","J2:3 U1:5","J2:1 U1:8"];
      unconnected=[];
    }
    if(version===2){
      for(const c of doc.components)c.pcb={x:clean(-c.pcb.y),y:clean(c.pcb.x),rotation:90};
      for(const r of doc.routes)r.waypoints=r.waypoints.map(p=>({x:clean(-p.y),y:clean(p.x)}));
    }
    out.push({id:kind+"-"+(version===2?4:2)+"layer",doc,contract:{format:"pcbwb-circuit-topology-contract",version:1,groups:groups.map(group),unconnected}});
  }
  return out;
}
