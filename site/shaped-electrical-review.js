// Reproducible, catalog-only logical review; no physical validation or ERC pass.
import {auditShapedPinConnections,documentedShapedPinTypes} from "./shaped-pin-connections.js";
import {inspectShapedElectrical} from "./shaped-circuit-block.js";

export function reviewShapedElectricalSnapshot(doc,catalog){
  if(doc?.format!=="pcbwb-detached-round-tht-board")throw Error("Expected a detached board document");
  const audit=auditShapedPinConnections(doc,catalog);
  const rows=new Map(audit.rows.map(row=>[row.ref,row]));
  const base=inspectShapedElectrical(doc,[],rows);
  const issues=[...base.issues];
  const netSizes=new Map(doc.nets.map(n=>[n.name,n.pins.length]));
  const components=audit.rows.map(row=>{
    const types=documentedShapedPinTypes(row);
    const pins=row.pins.map(p=>{
      const type=types?.get(p.pin)??"unknown";
      const endpoint={ref:row.ref,pin:p.pin,type};
      if(type==="power_in"&&(p.net===null||netSizes.get(p.net)===1))
        issues.push({code:p.net===null?"unconnected-power-input":"singleton-power-input",net:p.net,pins:[endpoint]});
      if(p.advisory==="connected-do-not-use")
        issues.push({code:p.advisory,net:p.net,pins:[endpoint]});
      return {pin:p.pin,role:p.role,type,net:p.net};
    });
    return {ref:row.ref,lcsc:row.lcsc,manufacturerPart:row.manufacturerPart,package:row.package,
      status:row.status,source:row.source,reference:row.reference,pins};
  });
  return {format:"pcbwb-shaped-electrical-review",version:1,scope:"catalog-only-logical-advisory",
    coverage:{totalPins:base.total,knownPins:base.known,unknownPins:base.total-base.known,
      totalNets:base.totalNets,incompleteNets:base.incompleteNets},
    components,issues,sourceAuthenticated:false,physicalGeometryVerified:false,
    ercPassed:false,orderReady:false};
}

// The CLI and browser use the same bounded serialization. No approval is implied.
export function encodeShapedElectricalSnapshot(doc,catalog){
  const report=reviewShapedElectricalSnapshot(doc,catalog);
  const text=JSON.stringify(report,null,2)+"\n";
  if(new TextEncoder().encode(text).length>4*1024*1024)throw Error("Report exceeds 4 MiB");
  return {report,text};
}
