import pathlib
import uuid
from unittest.mock import patch
import tempfile
import unittest
from scripts.zone_fill import inject_zones, audit_filled_zones, audit_zone_gerbers, zone_specs

BOARD='(kicad_pcb (net 1 "/GND") (net 2 "/VCC"))'
ZONES=[dict(id="Z1",net="GND",layer="top",clearance=.2,bounds=dict(xMin=-2,yMin=-3,xMax=2,yMax=3))]
FILL='(filled_polygon (layer "F.Cu") (pts (xy 99 98) (xy 101 98) (xy 101 102) (xy 99 102)))'

def filled():
    s=inject_zones(BOARD,ZONES)
    return s.rstrip()[:-1].rstrip()[:-1]+FILL+'))'

class ZoneFillTests(unittest.TestCase):
    def test_deterministic_common_zone_ids(self):
        for native, source, other_layer in ((False, BOARD, 'bottom'), (True, BOARD.replace('/GND','GND').replace('/VCC','VCC'), 'inner1')):
            with self.subTest(native=native):
                zones = ZONES + [dict(ZONES[0], id='Z2', layer=other_layer)]
                opts = dict(native_four_layer=native, deterministic_ids=True)
                a = inject_zones(source, zones, **opts)
                self.assertEqual(a, inject_zones(source, zones, **opts))
                import re
                ids = re.findall(r'\(uuid "([^"]+)"\)', a)
                self.assertEqual(len(set(ids)), 2)
                self.assertTrue(all(uuid.UUID(v).version == 5 for v in ids))
                self.assertNotEqual(ids, re.findall(r'\(uuid "([^"]+)"\)', inject_zones(source+'\n', zones, **opts)))
                self.assertNotEqual(a, inject_zones(source, [dict(zones[0], clearance=.3), zones[1]], **opts))
                with self.assertRaises(ValueError):
                    inject_zones(source, [zones[0], zones[0]], **opts)
        with patch('scripts.zone_fill.uuid.uuid4', return_value=uuid.UUID('00000000-0000-4000-8000-000000000001')) as random_id:
            self.assertIn(str(random_id.return_value), inject_zones(BOARD, ZONES))
            random_id.assert_called_once()
        with self.assertRaises(ValueError):
            inject_zones(BOARD,ZONES,deterministic_ids=1)

    def test_inject_and_audit(self):
        s=filled()
        self.assertIn('(net 1) (net_name "/GND")',s)
        self.assertEqual(audit_filled_zones(s,ZONES)[0]["polygonAreaMm2"],8)
    def test_reject_unfilled(self):
        with self.assertRaisesRegex(ValueError,"no filled copper"):
            audit_filled_zones(inject_zones(BOARD,ZONES),ZONES)
    def test_reject_wrong_net_layer_outline_or_clearance(self):
        s=filled()
        for old,new in [('(net 1)','(net 2)'),('(layer "F.Cu")','(layer "B.Cu")'),('(xy 98.000000 97.000000)','(xy 97.000000 97.000000)'),('(clearance 0.200000)','(clearance 0.100000)')]:
            with self.subTest(old=old),self.assertRaises(ValueError):
                audit_filled_zones(s.replace(old,new),ZONES)
    def test_reject_outside_fill(self):
        with self.assertRaisesRegex(ValueError,"outside"):
            audit_filled_zones(filled().replace("(xy 99 98)","(xy 97 98)"),ZONES)
    def test_reject_duplicate_layer_and_existing_zone(self):
        with self.assertRaises(ValueError):
            inject_zones(BOARD,ZONES+[dict(ZONES[0],id="Z2")])
        with self.assertRaises(ValueError):
            inject_zones(inject_zones(BOARD,ZONES),ZONES)
    def test_new_net_name_serialization(self):
        s=filled().replace('(net 1) (net_name "/GND")','(net "/GND")').replace('(net 1 "/GND")','').replace('(net 2 "/VCC")','')
        self.assertEqual(audit_filled_zones(s,ZONES)[0]["net"],"/GND")
    def test_gerber_regions(self):
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d)/"top.gbr"
            p.write_text("%TF.FileFunction,Copper,L1,Top*%\nG36*\nG37*\n")
            r=audit_filled_zones(filled(),ZONES)
            audit_zone_gerbers([p],r)
            p.write_text("%TF.FileFunction,Copper,L1,Top*%\n")
            with self.assertRaises(ValueError):
                audit_zone_gerbers([p],r)

    def test_separated_rectangles_on_same_and_opposite_layer(self):
        other = dict(ZONES[0], id="Z2", net="VCC", bounds=dict(xMin=3,yMin=-3,xMax=5,yMax=3))
        bottom = dict(ZONES[0], id="Z3", layer="bottom")
        zones = ZONES + [other, bottom]
        self.assertEqual(len(zone_specs(zones)),3)
        board = inject_zones(BOARD,zones)
        self.assertEqual(board.count("(zone "),3)
        self.assertIn('(net 2) (net_name "/VCC")',board)
        self.assertIn('(layer "B.Cu")',board)
        for x in (2,2.1,1.9):
            with self.subTest(x=x), self.assertRaisesRegex(ValueError,"outline separation"):
                zone_specs(ZONES+[dict(other,bounds=dict(xMin=x,yMin=-3,xMax=5,yMax=3))])
        self.assertEqual(len(zone_specs(ZONES+[dict(other,bounds=dict(xMin=2.2,yMin=-3,xMax=5,yMax=3))])),2)
        with self.assertRaises(ValueError):
            zone_specs([dict(ZONES[0],id="Z"+str(i+1),bounds=dict(xMin=i*10,yMin=-3,xMax=i*10+2,yMax=3)) for i in range(17)])

    def test_audit_rejects_nonfinite_clearance_and_crossed_outline(self):
        s=filled()
        with self.assertRaisesRegex(ValueError,"clearance mismatch"):
            audit_filled_zones(s.replace("(clearance 0.200000)","(clearance nan)"),ZONES)
        a="(xy 102.000000 97.000000)"
        b="(xy 102.000000 103.000000)"
        with self.assertRaisesRegex(ValueError,"outline mismatch"):
            audit_filled_zones(s.replace(a,"__SWAP__").replace(b,a).replace("__SWAP__",b),ZONES)

    def test_gerber_requires_each_requested_side(self):
        with tempfile.TemporaryDirectory() as d:
            top=pathlib.Path(d)/"top.gbr"
            bot=pathlib.Path(d)/"bot.gbr"
            top.write_text("%TF.FileFunction,Copper,L1,Top*%\nG36*\nG37*\n")
            bot.write_text("%TF.FileFunction,Copper,L2,Bot*%\nG36*\nG37*\n")
            results=[{"layer":"F.Cu"},{"layer":"B.Cu"}]
            audit_zone_gerbers([top,bot],results)
            with self.assertRaisesRegex(ValueError,"B.Cu"):
                audit_zone_gerbers([top],results)

    def test_native_inner_layers_and_net_identity(self):
        board = '(kicad_pcb (net 1 "GND") (net 2 "VCC"))'
        for layer, actual in (("top","F.Cu"),("inner1","In1.Cu"),("inner2","In2.Cu"),("bottom","B.Cu")):
            with self.subTest(layer=layer):
                zones = [dict(ZONES[0], layer=layer)]
                source = inject_zones(board,zones,native_four_layer=True)
                self.assertIn('(net 1) (net_name "GND")',source)
                self.assertIn('(layer "'+actual+'")',source)
                source = source.rstrip()[:-1].rstrip()[:-1]+FILL.replace("F.Cu",actual)+'))'
                self.assertEqual(audit_filled_zones(source,zones,native_four_layer=True)[0]["polygonAreaMm2"],8)
                with self.assertRaises(ValueError):
                    audit_filled_zones(source.replace('(net 1) (net_name "GND")','(net 2) (net_name "GND")'),zones,native_four_layer=True)
        with self.assertRaises(ValueError):
            inject_zones(BOARD,[dict(ZONES[0],layer="inner1")])
        with self.assertRaises(ValueError):
            inject_zones(BOARD,ZONES,native_four_layer=True)
