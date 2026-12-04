#!/usr/bin/env python3
"""生成「错题工作台」品牌资源。

唯一来源：本脚本。重新运行即可覆盖 SVG、品牌 PNG、App 内 Logo、Android 启动器图标、
自适应图标前景与通知栏小图标。依赖：Python 3 + Pillow。
用法：python scripts/generate_brand_assets.py

设计「圈中的小纸片」：一张折了角的奶油色错题纸片，长着一张「哎呀」的小脸，
被一道老师批改用的红笔圈环绕。红圈像行星环一样穿过纸片——上半圈在纸片后面，
下半圈在纸片前面；笔触起笔、收笔都收尖，收笔略微越过起笔，是手画圈的样子。
- 折角：学生给要回看的那页折个角，对应「收进错题本」。
- 红笔圈：老师圈出错题，对应「拍照识别、圈定题界」。
- 越过起笔的收尾：错题会再回来，对应「间隔复习」。

所有图形先在 0～1 的单位坐标里算成多边形，再分别输出成 PNG、SVG 与 Android
矢量图，几种格式的形状完全一致。
"""

import base64
import math
import re
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
BRAND_DIRECTORY = ROOT / "assets" / "brand"
ANDROID_RESOURCE_DIRECTORY = ROOT / "android" / "app" / "src" / "main" / "res"

SUPERSAMPLE = 4

BACKGROUND_TOP = "#7C5CFA"
BACKGROUND_BOTTOM = "#3D22B8"
SLIP_COLOR = "#FFF6E6"
FOLD_COLOR = "#FFC48F"
FACE_COLOR = "#2B1C6E"
RING_COLOR = "#FF5A4A"
SHADOW_COLOR = "#1E0E6B"
SHADOW_ALPHA = 0.32

# 在 App 内显示的 Logo：48dp 在 xxxhdpi 下是 192px。
IN_APP_LOGO_PIXELS = 192

LAUNCHER_DENSITIES = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}

Point = tuple[float, float]


@dataclass(frozen=True)
class Shape:
    points: list[Point]
    color: str
    alpha: float = 1.0


# ------------------------------------------------------------------ 几何


def _rotate(point: Point, center: Point, degrees: float) -> Point:
    radians = math.radians(degrees)
    cosine, sine = math.cos(radians), math.sin(radians)
    offset_x, offset_y = point[0] - center[0], point[1] - center[1]
    return (
        center[0] + offset_x * cosine - offset_y * sine,
        center[1] + offset_x * sine + offset_y * cosine,
    )


def _arc(center: Point, radius: float, start: float, end: float, steps: int = 10) -> list[Point]:
    return [
        (
            center[0] + radius * math.cos(math.radians(start + (end - start) * index / steps)),
            center[1] + radius * math.sin(math.radians(start + (end - start) * index / steps)),
        )
        for index in range(steps + 1)
    ]


def _ellipse(center: Point, radius_x: float, radius_y: float, steps: int = 40) -> list[Point]:
    return [
        (
            center[0] + radius_x * math.cos(2 * math.pi * index / steps),
            center[1] + radius_y * math.sin(2 * math.pi * index / steps),
        )
        for index in range(steps)
    ]


SLIP_CENTER: Point = (0.5, 0.49)
SLIP_WIDTH = 0.43
SLIP_HEIGHT = 0.53
SLIP_ROTATION = -8.0
SLIP_CORNER_RADIUS = 0.06
SLIP_FOLD = 0.14


def _slip_local_outline() -> list[Point]:
    """纸片轮廓（以纸片中心为原点，未旋转）；右上角是折角切口。"""
    half_width, half_height = SLIP_WIDTH / 2, SLIP_HEIGHT / 2
    radius, fold = SLIP_CORNER_RADIUS, SLIP_FOLD
    outline: list[Point] = []
    outline += _arc((-half_width + radius, -half_height + radius), radius, 180, 270)
    outline += [(half_width - fold, -half_height), (half_width, -half_height + fold)]
    outline += _arc((half_width - radius, half_height - radius), radius, 0, 90)
    outline += _arc((-half_width + radius, half_height - radius), radius, 90, 180)
    return outline


def _place_on_slip(points: list[Point]) -> list[Point]:
    return [
        _rotate((SLIP_CENTER[0] + x, SLIP_CENTER[1] + y), SLIP_CENTER, SLIP_ROTATION)
        for x, y in points
    ]


def slip_outline() -> list[Point]:
    return _place_on_slip(_slip_local_outline())


def fold_triangle(inset: float = 0.0) -> list[Point]:
    """翻下来的折角；inset > 0 时向内收缩，用于单色图标里留出缝隙。"""
    half_width, half_height = SLIP_WIDTH / 2, SLIP_HEIGHT / 2
    fold = SLIP_FOLD
    corners = [
        (half_width - fold, -half_height),
        (half_width, -half_height + fold),
        (half_width - fold + 0.014, -half_height + fold - 0.014),
    ]
    if inset > 0:
        centroid_x = sum(x for x, _ in corners) / 3
        centroid_y = sum(y for _, y in corners) / 3
        corners = [
            (
                centroid_x + (x - centroid_x) * (1 - inset),
                centroid_y + (y - centroid_y) * (1 - inset),
            )
            for x, y in corners
        ]
    return _place_on_slip(corners)


FACE_CENTER: Point = (-0.012, 0.035)


def face_shapes() -> list[list[Point]]:
    """「哎呀」脸：两只竖椭圆眼睛 + 一个小圆嘴。"""
    eye_offset_x, eye_offset_y = 0.075, -0.03
    left_eye = _ellipse(
        (FACE_CENTER[0] - eye_offset_x, FACE_CENTER[1] + eye_offset_y), 0.03, 0.037
    )
    right_eye = _ellipse(
        (FACE_CENTER[0] + eye_offset_x, FACE_CENTER[1] + eye_offset_y), 0.03, 0.037
    )
    mouth = _ellipse((FACE_CENTER[0], FACE_CENTER[1] + 0.065), 0.024, 0.021)
    return [_place_on_slip(shape) for shape in (left_eye, right_eye, mouth)]


RING_CENTER: Point = (0.5, 0.575)
RING_RADIUS_X = 0.395
RING_RADIUS_Y = 0.172
RING_ROTATION = -16.0
RING_START = 165.0
RING_SWEEP = 392.0
RING_GROWTH = 0.16
RING_WIDTH = 0.068
RING_STEPS = 320


def _ring_samples() -> list[tuple[Point, float, bool]]:
    """红笔圈的中心线采样：(位置, 笔宽, 是否在纸片前面)。"""
    samples = []
    for index in range(RING_STEPS + 1):
        fraction = index / RING_STEPS
        angle = math.radians(RING_START + RING_SWEEP * fraction)
        # 前面几乎是闭合椭圆，最后一段才向外散开，收笔与起笔分开而不糊成一团。
        scale = 1 + RING_GROWTH * fraction**3
        local = (
            RING_CENTER[0] + RING_RADIUS_X * scale * math.cos(angle),
            RING_CENTER[1] + RING_RADIUS_Y * scale * math.sin(angle),
        )
        position = _rotate(local, RING_CENTER, RING_ROTATION)
        # 起笔快速变粗，收笔慢慢收尖。
        if fraction < 0.1:
            pressure = 0.12 + 0.88 * math.sin(fraction / 0.1 * math.pi / 2)
        elif fraction > 0.7:
            pressure = 0.08 + 0.92 * math.cos((fraction - 0.7) / 0.3 * math.pi / 2)
        else:
            pressure = 1.0
        samples.append((position, RING_WIDTH * pressure, math.sin(angle) > 0))
    return samples


def _stroke_polygon(samples: list[tuple[Point, float, bool]]) -> list[Point]:
    left: list[Point] = []
    right: list[Point] = []
    last = len(samples) - 1
    for index, (position, width, _) in enumerate(samples):
        previous = samples[max(0, index - 1)][0]
        following = samples[min(last, index + 1)][0]
        direction_x, direction_y = following[0] - previous[0], following[1] - previous[1]
        length = math.hypot(direction_x, direction_y) or 1.0
        normal_x, normal_y = -direction_y / length, direction_x / length
        half = width / 2
        left.append((position[0] + normal_x * half, position[1] + normal_y * half))
        right.append((position[0] - normal_x * half, position[1] - normal_y * half))
    return left + right[::-1]


def ring_segments(in_front: bool) -> list[list[Point]]:
    """按前后切开的红圈；相邻两段各多带一个采样点，避免接缝处露出细缝。"""
    samples = _ring_samples()
    segments: list[list[Point]] = []
    start = None
    for index, (_, _, front) in enumerate(samples + [((0.0, 0.0), 0.0, not in_front)]):
        if front == in_front and start is None:
            start = index
        elif front != in_front and start is not None:
            first = max(0, start - 1)
            last = min(len(samples) - 1, index)
            segments.append(_stroke_polygon(samples[first : last + 1]))
            start = None
    return segments


def mark_shapes(include_shadow: bool) -> list[Shape]:
    """按绘制顺序排好的全部图形（后 → 前）。"""
    shapes: list[Shape] = []
    shapes += [Shape(points, RING_COLOR) for points in ring_segments(in_front=False)]
    if include_shadow:
        shadow = [(x + 0.006, y + 0.022) for x, y in slip_outline()]
        shapes.append(Shape(shadow, SHADOW_COLOR, SHADOW_ALPHA))
    shapes.append(Shape(slip_outline(), SLIP_COLOR))
    shapes.append(Shape(fold_triangle(), FOLD_COLOR))
    shapes += [Shape(points, FACE_COLOR) for points in face_shapes()]
    shapes += [Shape(points, RING_COLOR) for points in ring_segments(in_front=True)]
    return shapes


def _bounds(shapes: list[Shape]) -> tuple[float, float, float, float]:
    xs = [x for shape in shapes for x, _ in shape.points]
    ys = [y for shape in shapes for _, y in shape.points]
    return min(xs), min(ys), max(xs), max(ys)


# ------------------------------------------------------------------ 位图


def _hex_to_rgb(color: str) -> tuple[int, int, int]:
    return tuple(int(color[index : index + 2], 16) for index in (1, 3, 5))  # type: ignore[return-value]


def _draw_shapes(canvas: Image.Image, shapes: list[Shape], transform) -> None:
    for shape in shapes:
        layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        ImageDraw.Draw(layer).polygon(
            [transform(point) for point in shape.points],
            fill=_hex_to_rgb(shape.color) + (round(255 * shape.alpha),),
        )
        canvas.alpha_composite(layer)


def _background(side: int, circular: bool) -> Image.Image:
    background = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    draw = ImageDraw.Draw(background)
    top, bottom = _hex_to_rgb(BACKGROUND_TOP), _hex_to_rgb(BACKGROUND_BOTTOM)
    for row in range(side):
        ratio = row / max(1, side - 1)
        color = tuple(round(top[c] * (1 - ratio) + bottom[c] * ratio) for c in range(3))
        draw.line([(0, row), (side, row)], fill=color + (255,))
    mask = Image.new("L", (side, side), 0)
    mask_draw = ImageDraw.Draw(mask)
    if circular:
        mask_draw.ellipse((0, 0, side - 1, side - 1), fill=255)
    else:
        mask_draw.rounded_rectangle((0, 0, side - 1, side - 1), radius=round(0.22 * side), fill=255)
    background.putalpha(mask)
    return background


def draw_logo(size: int, circular: bool = False) -> Image.Image:
    side = size * SUPERSAMPLE
    canvas = _background(side, circular)
    _draw_shapes(canvas, mark_shapes(include_shadow=True), lambda p: (p[0] * side, p[1] * side))
    return canvas.resize((size, size), Image.LANCZOS)


def draw_mark_only(size: int) -> Image.Image:
    side = size * SUPERSAMPLE
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    _draw_shapes(canvas, mark_shapes(include_shadow=False), lambda p: (p[0] * side, p[1] * side))
    return canvas.resize((size, size), Image.LANCZOS)


# 自适应图标画布 108dp，系统蒙版至少露出中央 72dp，66dp 以内保证不被任何蒙版裁到。
# 按「离中心最远的点」缩放：红圈笔尖最远 35dp（在 72dp 可见区内），纸片与脸都在 66dp 安全区内。
ADAPTIVE_FARTHEST_RADIUS_RATIO = 35 / 108


def _adaptive_transform(shapes: list[Shape], side: float):
    left, top, right, bottom = _bounds(shapes)
    center_x, center_y = (left + right) / 2, (top + bottom) / 2
    farthest = max(
        math.hypot(x - center_x, y - center_y) for shape in shapes for x, y in shape.points
    )
    scale = side * ADAPTIVE_FARTHEST_RADIUS_RATIO / farthest
    return lambda p: (side / 2 + (p[0] - center_x) * scale, side / 2 + (p[1] - center_y) * scale)


def draw_adaptive_foreground(size: int) -> Image.Image:
    side = size * SUPERSAMPLE
    shapes = mark_shapes(include_shadow=True)
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    _draw_shapes(canvas, shapes, _adaptive_transform(shapes, side))
    return canvas.resize((size, size), Image.LANCZOS)


# ------------------------------------------------------------------ 矢量


def _path_data(points: list[Point], transform, precision: int) -> str:
    formatted = [
        f"{round(x, precision):g},{round(y, precision):g}"
        for x, y in (transform(point) for point in points)
    ]
    return "M" + " L".join(formatted) + " Z"


def build_svg() -> str:
    paths = []
    for shape in mark_shapes(include_shadow=True):
        opacity = f' fill-opacity="{shape.alpha:g}"' if shape.alpha < 1 else ""
        data = _path_data(shape.points, lambda p: (p[0] * 1024, p[1] * 1024), 1)
        paths.append(f'  <path fill="{shape.color}"{opacity} d="{data}"/>')
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">\n'
        "  <!-- 由 scripts/generate_brand_assets.py 生成，请勿手改。 -->\n"
        "  <defs>\n"
        '    <linearGradient id="brandGradient" x1="0" y1="0" x2="0" y2="1">\n'
        f'      <stop offset="0" stop-color="{BACKGROUND_TOP}"/>\n'
        f'      <stop offset="1" stop-color="{BACKGROUND_BOTTOM}"/>\n'
        "    </linearGradient>\n"
        "  </defs>\n"
        '  <rect x="0" y="0" width="1024" height="1024" rx="225" ry="225" fill="url(#brandGradient)"/>\n'
        + "\n".join(paths)
        + "\n</svg>\n"
    )


def build_adaptive_foreground_vector() -> str:
    shapes = mark_shapes(include_shadow=True)
    transform = _adaptive_transform(shapes, 108)
    paths = []
    for shape in shapes:
        alpha = f'\n        android:fillAlpha="{shape.alpha:g}"' if shape.alpha < 1 else ""
        paths.append(
            "    <path\n"
            f'        android:fillColor="{shape.color}"{alpha}\n'
            f'        android:pathData="{_path_data(shape.points, transform, 2)}" />'
        )
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<!-- 自适应图标前景：108dp 画布。红圈笔尖离中心最远 35dp（在 72dp 可见区内），纸片与脸在 66dp 安全区内。\n"
        "     由 scripts/generate_brand_assets.py 生成，与 assets/brand/logo.svg 同一套形状，请勿手改。 -->\n"
        '<vector xmlns:android="http://schemas.android.com/apk/res/android"\n'
        '    android:width="108dp"\n'
        '    android:height="108dp"\n'
        '    android:viewportWidth="108"\n'
        '    android:viewportHeight="108">\n'
        + "\n".join(paths)
        + "\n</vector>\n"
    )


def build_notification_icon_vector() -> str:
    """通知栏小图标：单色剪影。纸片上镂空出脸，折角单独成块并留一道缝。"""
    slip = slip_outline()
    # 折角整块从纸片上镂空，再把缩小一圈的折角填回去，中间留出一道缝。
    fold_cutout = fold_triangle()
    fold = fold_triangle(inset=0.3)
    reference = [Shape(slip, "#FFFFFF"), Shape(fold, "#FFFFFF")]
    left, top, right, bottom = _bounds(reference)
    scale = 20 / max(right - left, bottom - top)
    offset_x = 12 - (left + right) / 2 * scale
    offset_y = 12 - (top + bottom) / 2 * scale

    def transform(p: Point) -> Point:
        return (offset_x + p[0] * scale, offset_y + p[1] * scale)

    silhouette = " ".join(
        _path_data(points, transform, 2) for points in [slip, fold_cutout, *face_shapes()]
    )
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<!-- 通知栏小图标：单色剪影（折角纸片 + 镂空的「哎呀」脸），系统按主题着色。\n"
        "     由 scripts/generate_brand_assets.py 生成，请勿手改。 -->\n"
        '<vector xmlns:android="http://schemas.android.com/apk/res/android"\n'
        '    android:width="24dp"\n'
        '    android:height="24dp"\n'
        '    android:viewportWidth="24"\n'
        '    android:viewportHeight="24">\n'
        "    <path\n"
        '        android:fillColor="#FFFFFFFF"\n'
        '        android:fillType="evenOdd"\n'
        f'        android:pathData="{silhouette}" />\n'
        "    <path\n"
        '        android:fillColor="#FFFFFFFF"\n'
        f'        android:pathData="{_path_data(fold, transform, 2)}" />\n'
        "</vector>\n"
    )


# ------------------------------------------------------------------ 输出


def sync_preview_logo() -> int:
    """把 Logo 内嵌进静态预览页，保证预览面板/离线打开都不依赖相对路径。

    幂等：无论页面里当前是相对路径还是旧的 data URI，都会换成最新的 Logo。
    """
    preview_path = ROOT / "docs" / "ui-preview.html"
    if not preview_path.exists():
        return 0
    encoded = base64.b64encode((BRAND_DIRECTORY / "logo-1024.png").read_bytes()).decode("ascii")
    data_uri = f"data:image/png;base64,{encoded}"
    pattern = re.compile(r'src="(?:data:image/png;base64,[^"]+|\.\./assets/brand/logo-1024\.png)"')
    source = preview_path.read_text(encoding="utf-8")
    updated, count = pattern.subn(f'src="{data_uri}"', source)
    preview_path.write_text(updated, encoding="utf-8")
    return count


def main() -> None:
    BRAND_DIRECTORY.mkdir(parents=True, exist_ok=True)
    (BRAND_DIRECTORY / "logo.svg").write_text(build_svg(), encoding="utf-8")
    draw_logo(1024).save(BRAND_DIRECTORY / "logo-1024.png")
    draw_mark_only(1024).save(BRAND_DIRECTORY / "logo-mark-1024.png")
    draw_logo(512).save(BRAND_DIRECTORY / "play-store-512.png")
    draw_adaptive_foreground(432).save(BRAND_DIRECTORY / "adaptive-foreground-432.png")
    draw_logo(IN_APP_LOGO_PIXELS).save(BRAND_DIRECTORY / f"logo-{IN_APP_LOGO_PIXELS}.png")

    drawable_directory = ANDROID_RESOURCE_DIRECTORY / "drawable"
    (drawable_directory / "ic_launcher_foreground.xml").write_text(
        build_adaptive_foreground_vector(), encoding="utf-8"
    )
    (drawable_directory / "ic_notification_review.xml").write_text(
        build_notification_icon_vector(), encoding="utf-8"
    )

    generated = []
    for density, pixels in LAUNCHER_DENSITIES.items():
        directory = ANDROID_RESOURCE_DIRECTORY / f"mipmap-{density}"
        directory.mkdir(parents=True, exist_ok=True)
        draw_logo(pixels).save(directory / "ic_launcher.png")
        draw_logo(pixels, circular=True).save(directory / "ic_launcher_round.png")
        generated.append(f"mipmap-{density}: {pixels}px")

    print("品牌资源已生成：")
    for item in (
        "logo.svg",
        "logo-1024.png",
        "logo-mark-1024.png",
        "play-store-512.png",
        "adaptive-foreground-432.png",
        f"logo-{IN_APP_LOGO_PIXELS}.png",
    ):
        print(f"  assets/brand/{item}")
    print("  drawable/ic_launcher_foreground.xml、drawable/ic_notification_review.xml")
    for item in generated:
        print(f"  {item} (ic_launcher.png / ic_launcher_round.png)")
    embedded_count = sync_preview_logo()
    print(f"  docs/ui-preview.html: 内嵌 Logo {embedded_count} 处（自包含）")


if __name__ == "__main__":
    main()
