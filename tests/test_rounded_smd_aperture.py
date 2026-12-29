import unittest
from decimal import Decimal as D
from collections import Counter
from scripts.rounded_smd_aperture import rounded_rect_aperture, model_rounded_rect_aperture
from scripts.mixed_copper_audit import expected_geometry


class RoundedSmdApertureTests(unittest.TestCase):
    def test_real_reference_dimensions(self):
        for w,h in [('1.55','.6'),('1.1','.6'),('.6','1.55'),('.6','1.1'),('1.550001','.6')]:
            w,h,r = D(w),D(h),D('.05')
            self.assertEqual(model_rounded_rect_aperture(w,h,r), rounded_rect_aperture(w,h,r))
        self.assertEqual(rounded_rect_aperture(D('1.550001'),D('.6'),D('.05')),
                         ('roundrect',D('1.55'),D('.6'),D('.05')))

    def test_unsupported_radius(self):
        for w,h,r in [('1.55','.6','.3'),('1.55','.6','0'),('1.55','.6','-.05'),
                      ('1.55','.6','.300001'),('1.55','.6','.299999'),('100','100','.000001'),
                      ('100','100','.123456'),('1.5500001','.6','.05')]:
            with self.subTest(w=w,h=h,r=r), self.assertRaises(ValueError):
                model_rounded_rect_aperture(*map(D,(w,h,r)))

    def test_only_explicit_bare_shaped_scope(self):
        p = dict(ref='U1',pin='1',x=0,y=0,rotation=90,layer='top',
                 shape='pill',width=1.55,height=.6,radius=.05)
        q = dict(ref='J1',pin='1',x=5,y=0,rotation=0,layer='top',
                 shape='rect',width=1.8,height=1.6,drill=.8)
        preview = dict(pads=[p,q],segments=[],ratlines=[])
        for kwargs in ({},dict(common_mount_review=True,allow_shaped_plated=True),
                       dict(common_mount_review=True,allow_rounded_smd=True)):
            with self.assertRaises(ValueError):
                expected_geometry(preview,**kwargs)
        for four in (False,True):
            _,pads,through,_ = expected_geometry(preview,common_mount_review=True,
                allow_shaped_plated=True,allow_rounded_smd=True,four_layer=four)
            self.assertEqual(pads['top'],Counter({((100,-100),('roundrect',D('.6'),D('1.55'),D('.05'))):1}))
            self.assertEqual(sum(through.values()),1)
            self.assertEqual(sum(sum(v.values()) for v in pads.values()),1)
