import {test} from "node:test";
import assert from "node:assert/strict";
import {duplicateReviewComponent,removeReviewComponent} from "../site/round-tht-edit.js";
const fixture={
  "components": [
    {
      "ref": "J1",
      "reference": {
        "pads": [
          1,
          2
        ]
      },
      "pcb": {
        "x": 0,
        "y": 0,
        "rotation": 90
      }
    },
    {
      "ref": "R1",
      "reference": {
        "pads": [
          1
        ]
      },
      "pcb": {
        "x": 3,
        "y": 0,
        "rotation": 0
      }
    },
    {
      "ref": "J2",
      "reference": {
        "pads": [
          1
        ]
      },
      "pcb": {
        "x": 5,
        "y": 0,
        "rotation": 0
      }
    }
  ],
  "nets": [
    {
      "name": "N1",
      "pins": [
        {
          "ref": "J1",
          "pin": "1"
        },
        {
          "ref": "R1",
          "pin": "1"
        },
        {
          "ref": "J2",
          "pin": "1"
        }
      ]
    },
    {
      "name": "N2",
      "pins": [
        {
          "ref": "J1",
          "pin": "2"
        }
      ]
    }
  ],
  "routes": [
    {
      "id": "T1",
      "from": {
        "ref": "J1",
        "pin": "1"
      },
      "to": {
        "ref": "R1",
        "pin": "1"
      }
    },
    {
      "id": "T2",
      "from": {
        "ref": "R1",
        "pin": "1"
      },
      "to": {
        "ref": "J2",
        "pin": "1"
      }
    }
  ]
};
test("duplicate is independent and unconnected",()=>{
 const before=JSON.stringify(fixture),next=duplicateReviewComponent(fixture,"J1","J3",1,2);
 assert.equal(next.components.length,4);assert.deepEqual(next.components[3].pcb,{x:1,y:2,rotation:90});
 assert.deepEqual(next.nets,fixture.nets);assert.deepEqual(next.routes,fixture.routes);
 next.components[3].reference.pads.push(3);assert.equal(JSON.stringify(fixture),before);
});
test("invalid duplicates and connected removals reject",()=>{
 for(const args of [["J1","R1",0,0],["J1","bad ref",0,0],["bad","J3",0,0],["J1","J3",NaN,0]])assert.throws(()=>duplicateReviewComponent(fixture,...args));
 for(const args of [["J1"],["J1","true"],["no"]])assert.throws(()=>removeReviewComponent(fixture,...args));
});
test("explicit cascade removes only incident copper and empty nets",()=>{
 const before=JSON.stringify(fixture),next=removeReviewComponent(fixture,"J1",true);
 assert.deepEqual(next.components.map(c=>c.ref),["R1","J2"]);assert.equal(next.nets.length,1);assert.deepEqual(next.nets[0].pins.map(p=>p.ref),["R1","J2"]);assert.deepEqual(next.routes.map(r=>r.id),["T2"]);assert.equal(JSON.stringify(fixture),before);
 const copy=duplicateReviewComponent(fixture,"J1","J3",1,2);assert.deepEqual(removeReviewComponent(copy,"J3"),fixture);
});
