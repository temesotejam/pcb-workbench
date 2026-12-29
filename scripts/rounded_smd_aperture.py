"""Exact KiCad rounded-rectangle Gerber aperture dimensions (millimetres)."""
from decimal import Decimal, ROUND_HALF_UP

NM = Decimal('0.000001')


def rounded_rect_aperture(width, height, radius):
    if (min(width, height, radius) <= 0 or
            any(v % NM for v in (width, height, radius))):
        raise ValueError('Unsupported rounded pad dimensions')
    hx, hy = (width // (2*NM))*NM, (height // (2*NM))*NM
    if min(hx, hy)-radius < 10*NM:
        raise ValueError('Unsupported degenerate rounded pad dimensions')
    return ('roundrect', 2*hx, 2*hy, radius)


def model_rounded_rect_aperture(width, height, radius):
    # The detached board serializer writes the radius ratio to six decimals.
    # Reject radii that cannot survive this quantization exactly on KiCad's IU grid.
    if min(width, height, radius) <= 0:
        raise ValueError('Invalid rounded pad dimensions')
    ratio = (radius/min(width, height)).quantize(NM, rounding=ROUND_HALF_UP)
    if not 0 < ratio < Decimal('0.5'):
        raise ValueError('Unsupported rounded pad ratio')
    actual = ((min(width, height)/NM)*ratio).to_integral_value(rounding=ROUND_HALF_UP)*NM
    if actual != radius:
        raise ValueError('Rounded pad radius cannot be serialized exactly')
    return rounded_rect_aperture(width, height, radius)
