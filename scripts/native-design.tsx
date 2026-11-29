import { JlcPassive, part } from "../library/parts"
import { qualifiedAutoChipProps } from "../library/numbered-chip.js"
import { qualifiedAutoRoutingProps } from "./qualified-kicad.js"
import { projectToCircuitPlan } from "./project-adapter.js"
type Plan = ReturnType<typeof projectToCircuitPlan>
export function NativeDesign({plan,routingDisabled}:{plan:Plan,routingDisabled:boolean}) {
  return <board width={plan.board.width+"mm"} height={plan.board.height+"mm"} routingDisabled={routingDisabled} {...qualifiedAutoRoutingProps(plan)}>
    {plan.placements.map(p=>plan.qualifiedChips?.includes(p.name)?<QualifiedChip key={p.name} {...p}/>:<JlcPassive key={p.name} {...p}/>)}
    {plan.nets.map(name=><net key={name} name={name}/>)}
    {plan.traces.map(t=><trace key={t.from} from={t.from} to={t.to}/>)}
  </board>
}

function QualifiedChip({lcsc,...placement}:Plan["placements"][number]){
  return <chip {...placement} {...qualifiedAutoChipProps(part(lcsc))}/>
}
