// Source-backed example only: no route or fabrication admission.
export const c7836Reference = {
  "format": "pcbwb-independent-part-references",
  "version": 1,
  "parts": [
    {
      "lcsc": "C7836",
      "pinout": {
        "format": "pcbwb-pinout-reference",
        "version": 1,
        "lcsc": "C7836",
        "manufacturerPart": "SN74LVC1G17DBVR",
        "package": "SOT-23-5",
        "manufacturer": "Texas Instruments",
        "source": "https://www.ti.com/lit/ds/symlink/sn74lvc1g17.pdf",
        "reference": "SCES351Y section 4, DBV top view and pin functions",
        "pins": {
          "1": "NC",
          "2": "A",
          "3": "GND",
          "4": "Y",
          "5": "VCC"
        }
      },
      "landPattern": {
        "format": "pcbwb-land-pattern-reference",
        "version": 1,
        "units": "mm",
        "lcsc": "C7836",
        "manufacturerPart": "SN74LVC1G17DBVR",
        "package": "SOT-23-5",
        "source": "https://www.ti.com/lit/ml/mpds018t/mpds018t.pdf",
        "drawing": "TI DBV0005A 4214839/K 08/2024, p.2 example board layout; nominal metric dimensions",
        "pads": [
          {
            "pin": "1",
            "x": -1.3,
            "y": 0.95,
            "width": 1.1,
            "height": 0.6,
            "rotation": 0
          },
          {
            "pin": "2",
            "x": -1.3,
            "y": 0,
            "width": 1.1,
            "height": 0.6,
            "rotation": 0
          },
          {
            "pin": "3",
            "x": -1.3,
            "y": -0.95,
            "width": 1.1,
            "height": 0.6,
            "rotation": 0
          },
          {
            "pin": "4",
            "x": 1.3,
            "y": -0.95,
            "width": 1.1,
            "height": 0.6,
            "rotation": 0
          },
          {
            "pin": "5",
            "x": 1.3,
            "y": 0.95,
            "width": 1.1,
            "height": 0.6,
            "rotation": 0
          }
        ]
      }
    }
  ]
};
