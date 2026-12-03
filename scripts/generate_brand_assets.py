#!/usr/bin/env python3
"""生成「错题工作台」品牌资源。

唯一来源：本脚本。重新运行即可覆盖 SVG、品牌 PNG 与 Android 全部密度图标。
依赖：Python 3 + Pillow。用法：python scripts/generate_brand_assets.py

设计：紫色渐变圆角方底 + 打开的书（书页横线）+ 绿色对勾徽章 + 黄色星芒。
与 src/app/components.tsx 的 BrandLogo 组件使用同一套形状与色值。
"""

import base64
import math
import re
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
BRAND_DIRECTORY = ROOT / "assets" / "brand"
ANDROID_RESOURCE_DIRECTORY = ROOT / "android" / "app" / "src" / "main" / "res"

SUPERSAMPLE = 4

VIOLET_TOP = (124, 92, 250)
VIOLET_BOTTOM = (85, 51, 216)
VIOLET_PAGE_LINE = (201, 188, 255)
VIOLET_SPINE = (228, 219, 255)
MINT = (16, 185, 129)
STAR_YELLOW = (255, 211, 110)
WHITE = (255, 255, 255)

LAUNCHER_DENSITIES = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}

SVG_SOURCE = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <linearGradient id="brandGradient" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#7C5CFA"/>
      <stop offset="1" stop-color="#5533D8"/>
    </linearGradient>
    <linearGradient id="topHighlight" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.12"/>
      <stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <clipPath id="roundedFrame">
      <rect x="0" y="0" width="1024" height="1024" rx="225" ry="225"/>
    </clipPath>
  </defs>
  <g clip-path="url(#roundedFrame)">
    <rect x="0" y="0" width="1024" height="1024" fill="url(#brandGradient)"/>
    <rect x="0" y="0" width="1024" height="560" fill="url(#topHighlight)"/>
  </g>
  <!-- 打开的书 -->
  <rect x="195" y="277" width="634" height="470" rx="61" fill="#FFFFFF"/>
  <rect x="507" y="286" width="10" height="452" fill="#E4DBFF"/>
  <g fill="#C9BCFF">
    <rect x="246" y="369" width="205" height="18" rx="9"/>
    <rect x="246" y="461" width="154" height="18" rx="9"/>
    <rect x="246" y="553" width="184" height="18" rx="9"/>
    <rect x="558" y="369" width="205" height="18" rx="9"/>
    <rect x="558" y="461" width="154" height="18" rx="9"/>
    <rect x="558" y="553" width="184" height="18" rx="9"/>
  </g>
  <!-- 对勾徽章 -->
  <circle cx="768" cy="778" r="174" fill="#10B981" stroke="#FFFFFF" stroke-width="31"/>
  <path d="M691 783 L747 839 L848 717" fill="none" stroke="#FFFFFF"
        stroke-width="46" stroke-linecap="round" stroke-linejoin="round"/>
  <!-- 星芒 -->
  <path d="M849 52 L870 124 L942 145 L870 166 L849 238 L828 166 L756 145 L828 124 Z"
        fill="#FFD36E"/>
</svg>
"""


def _draw_mark(image: Image.Image, side: int) -> None:
    """在透明画布上绘制书、对勾与星芒；side 为超采样后的边长。"""
    draw = ImageDraw.Draw(image)

    book_box = (
        round(0.19 * side),
        round(0.27 * side),
        round(0.81 * side),
        round(0.73 * side),
    )
    draw.rounded_rectangle(book_box, radius=round(0.06 * side), fill=WHITE)

    draw.rectangle(
        (
            round(0.495 * side),
            round(0.28 * side),
            round(0.505 * side),
            round(0.72 * side),
        ),
        fill=VIOLET_SPINE,
    )

    line_height = max(2, round(0.018 * side))
    for index, vertical_ratio in enumerate((0.36, 0.45, 0.54)):
        line_top = round(vertical_ratio * side)
        width_ratio = 0.2 if index % 2 == 0 else 0.15
        for left_ratio in (0.24, 0.545):
            left = round(left_ratio * side)
            draw.rounded_rectangle(
                (
                    left,
                    line_top,
                    round(left + width_ratio * side),
                    line_top + line_height,
                ),
                radius=line_height // 2,
                fill=VIOLET_PAGE_LINE,
            )

    center_x = round(0.75 * side)
    center_y = round(0.76 * side)
    radius = round(0.17 * side)
    draw.ellipse(
        (center_x - radius, center_y - radius, center_x + radius, center_y + radius),
        fill=MINT,
        outline=WHITE,
        width=max(2, round(0.03 * side)),
    )

    stroke_width = max(2, round(0.045 * side))
    check_points = [
        (round(center_x - 0.075 * side), round(center_y + 0.005 * side)),
        (round(center_x - 0.02 * side), round(center_y + 0.06 * side)),
        (round(center_x + 0.085 * side), round(center_y - 0.06 * side)),
    ]
    draw.line(check_points, fill=WHITE, width=stroke_width, joint="curve")
    for point_x, point_y in (check_points[0], check_points[-1]):
        half = stroke_width / 2
        draw.ellipse(
            (point_x - half, point_y - half, point_x + half, point_y + half),
            fill=WHITE,
        )

    star_x = round(0.83 * side)
    star_y = round(0.15 * side)
    outer = round(0.095 * side)
    inner = round(0.032 * side)
    star_points = []
    for corner in range(8):
        angle = math.pi / 2 + corner * math.pi / 4
        distance = outer if corner % 2 == 0 else inner
        star_points.append(
            (
                star_x + distance * math.cos(angle),
                star_y - distance * math.sin(angle),
            )
        )
    draw.polygon(star_points, fill=STAR_YELLOW)


def _rounded_mask(side: int, circular: bool) -> Image.Image:
    mask = Image.new("L", (side, side), 0)
    draw = ImageDraw.Draw(mask)
    if circular:
        draw.ellipse((0, 0, side - 1, side - 1), fill=255)
    else:
        draw.rounded_rectangle(
            (0, 0, side - 1, side - 1), radius=round(0.22 * side), fill=255
        )
    return mask


def draw_logo(size: int, circular: bool = False) -> Image.Image:
    side = size * SUPERSAMPLE
    background = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    gradient_draw = ImageDraw.Draw(background)
    for row in range(side):
        ratio = row / max(1, side - 1)
        color = tuple(
            round(VIOLET_TOP[channel] * (1 - ratio) + VIOLET_BOTTOM[channel] * ratio)
            for channel in range(3)
        ) + (255,)
        gradient_draw.line([(0, row), (side, row)], fill=color)

    highlight = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    highlight_draw = ImageDraw.Draw(highlight)
    highlight_height = round(0.55 * side)
    for row in range(highlight_height):
        alpha = round(30 * (1 - row / max(1, highlight_height - 1)))
        highlight_draw.line([(0, row), (side, row)], fill=(255, 255, 255, alpha))
    background = Image.alpha_composite(background, highlight)
    background.putalpha(_rounded_mask(side, circular))

    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.alpha_composite(background)
    _draw_mark(canvas, side)
    return canvas.resize((size, size), Image.LANCZOS)


def draw_mark_only(size: int) -> Image.Image:
    side = size * SUPERSAMPLE
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    _draw_mark(canvas, side)
    return canvas.resize((size, size), Image.LANCZOS)


def draw_adaptive_foreground(size: int) -> Image.Image:
    """透明底前景：把图形裁到实际边界后缩放至安全区约 62%，居中放置。"""
    side = size * SUPERSAMPLE
    full_mark = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    _draw_mark(full_mark, side)
    bounds = full_mark.getbbox()
    if bounds is None:
        return Image.new("RGBA", (size, size), (0, 0, 0, 0))
    cropped = full_mark.crop(bounds)
    target_side = round(side * 0.62)
    ratio = target_side / max(cropped.width, cropped.height)
    resized = cropped.resize(
        (
            max(1, round(cropped.width * ratio)),
            max(1, round(cropped.height * ratio)),
        ),
        Image.LANCZOS,
    )
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.alpha_composite(
        resized,
        ((side - resized.width) // 2, (side - resized.height) // 2),
    )
    return canvas.resize((size, size), Image.LANCZOS)


def sync_preview_logo() -> int:
    """把 Logo 内嵌进静态预览页，保证预览面板/离线打开都不依赖相对路径。

    幂等：无论页面里当前是相对路径还是旧的 data URI，都会换成最新的 Logo。
    """
    preview_path = ROOT / "docs" / "ui-preview.html"
    if not preview_path.exists():
        return 0
    encoded = base64.b64encode(
        (BRAND_DIRECTORY / "logo-1024.png").read_bytes()
    ).decode("ascii")
    data_uri = f"data:image/png;base64,{encoded}"
    pattern = re.compile(
        r'src="(?:data:image/png;base64,[^"]+|\.\./assets/brand/logo-1024\.png)"'
    )
    source = preview_path.read_text(encoding="utf-8")
    updated, count = pattern.subn(f'src="{data_uri}"', source)
    preview_path.write_text(updated, encoding="utf-8")
    return count


def main() -> None:
    BRAND_DIRECTORY.mkdir(parents=True, exist_ok=True)
    (BRAND_DIRECTORY / "logo.svg").write_text(SVG_SOURCE, encoding="utf-8")
    draw_logo(1024).save(BRAND_DIRECTORY / "logo-1024.png")
    draw_mark_only(1024).save(BRAND_DIRECTORY / "logo-mark-1024.png")
    draw_logo(512).save(BRAND_DIRECTORY / "play-store-512.png")
    draw_adaptive_foreground(432).save(
        BRAND_DIRECTORY / "adaptive-foreground-432.png"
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
    ):
        print(f"  assets/brand/{item}")
    for item in generated:
        print(f"  {item} (ic_launcher.png / ic_launcher_round.png)")
    embedded_count = sync_preview_logo()
    print(f"  docs/ui-preview.html: 内嵌 Logo {embedded_count} 处（自包含）")


if __name__ == "__main__":
    main()
