#!/usr/bin/env python3
"""用同一套样本比较视觉模型的归一化题界精度。

与 App 保持一致：系统提示词与用户提示词从 prompts.ts 读取，图片按
IMAGE_PICKER_OPTIONS 的参数缩放，坐标换算复刻 boundingBoxNormalization.ts，
可疑框判定复刻 boundingBoxValidation.ts，请求体与 cloudClient.ts 一致。

用法：
    OPENROUTER_API_KEY=... python3 scripts/evaluate_bounding_boxes.py \
        --samples samples --models bytedance-seed/seed-2.0-mini,qwen/qwen4-35b-a3b

样本目录里放原始照片（jpg/png），不要放带 UI 或橙框的截图。
API Key 只从环境变量读取，不写进仓库、不出现在报告里。
"""
import argparse
import base64
import io
import json
import os
import re
import statistics
import sys
import time
from pathlib import Path

import requests
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
PROMPTS_PATH = ROOT / 'src' / 'feature' / 'artificial_intelligence' / 'prompts.ts'
CAPTURE_PATH = ROOT / 'src' / 'feature' / 'capture' / 'capturePipeline.ts'
DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1/chat/completions'
MAXIMUM_REASONABLE_BOX_AREA = 0.06
MAXIMUM_BOX_OVERLAP_RATIO = 0.25
NORMALIZED_TOLERANCE = 2
PERCENT_SCALE = 100
GRID_SCALE = 1000


def read_prompt_constants():
    source = PROMPTS_PATH.read_text(encoding='utf-8')
    system = re.search(
        r'STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT = `([\s\S]*?)`;', source
    )
    base = re.search(
        r"STRUCTURE_MULTIPLE_PROBLEMS_USER_PROMPT =\s*\n?\s*'([^']*)';", source
    )
    version = re.search(r"PROMPT_VERSION = '([^']+)'", source)
    if system is None or base is None or version is None:
        raise RuntimeError('无法从 prompts.ts 提取提示词常量')
    return system.group(1), base.group(1), version.group(1)


def read_image_parameters():
    source = CAPTURE_PATH.read_text(encoding='utf-8')
    quality = float(re.search(r'quality: ([0-9.]+) as const', source).group(1))
    long_edge = int(re.search(r'maxWidth: (\d+)', source).group(1))
    return long_edge, round(quality * 100)


def build_user_prompt(base, scope, subject_names):
    scope_instruction = (
        '只输出学生答错、有批改标记或与参考答案不一致的项目；答对的项目不要输出。'
        if scope == 'incorrect-only'
        else '输出页面上所有可独立判分的项目，包括学生答对的；不要遗漏任何格子或填空。'
    )
    subject_instruction = (
        f'可选学科：{"、".join(subject_names)}。subject 只能从中选一个；都不符合时填最接近的学科名称。'
        if subject_names
        else ''
    )
    exclusion = '听力题和抄写题不要放进 problems，只在 skippedSections 里说明。'
    return f'{base}{scope_instruction}{subject_instruction}{exclusion}'


def prepare_image(path, long_edge, jpeg_quality):
    with Image.open(path) as opened:
        image = opened.convert('RGB')
        width, height = image.size
        scale = min(1.0, long_edge / max(width, height))
        if scale < 1.0:
            image = image.resize(
                (round(width * scale), round(height * scale)), Image.LANCZOS
            )
        buffer = io.BytesIO()
        image.save(buffer, format='JPEG', quality=jpeg_quality)
    encoded = base64.b64encode(buffer.getvalue()).decode('ascii')
    return f'data:image/jpeg;base64,{encoded}', image.width, image.height


def clamp_unit_interval(value):
    return max(0.0, min(1.0, value))


def normalize_box(value, image_width, image_height):
    """复刻 normalizeCloudBoundingBox：按数量级判断制式，判断不了就丢弃。"""
    if not isinstance(value, dict):
        return None
    raw = [value.get(key) for key in ('x', 'y', 'width', 'height')]
    if any(not isinstance(number, (int, float)) or isinstance(number, bool) for number in raw):
        return None
    peak = max(abs(number) for number in raw)
    if peak <= NORMALIZED_TOLERANCE:
        scale_x = scale_y = 1
    elif peak <= PERCENT_SCALE + 0.5:
        scale_x = scale_y = PERCENT_SCALE
    elif peak <= GRID_SCALE + 0.5:
        scale_x = scale_y = GRID_SCALE
    elif image_width > 0 and image_height > 0:
        scale_x, scale_y = image_width, image_height
    else:
        return None
    x = clamp_unit_interval(raw[0] / scale_x)
    y = clamp_unit_interval(raw[1] / scale_y)
    width = clamp_unit_interval(min(raw[2] / scale_x, 1 - x))
    height = clamp_unit_interval(min(raw[3] / scale_y, 1 - y))
    if width <= 0 or height <= 0:
        return None
    return {'x': x, 'y': y, 'width': width, 'height': height}


def overlap_area(first, second):
    width = max(
        0.0,
        min(first['x'] + first['width'], second['x'] + second['width'])
        - max(first['x'], second['x']),
    )
    height = max(
        0.0,
        min(first['y'] + first['height'], second['y'] + second['height'])
        - max(first['y'], second['y']),
    )
    return width * height


def suspicious_indexes(boxes):
    suspicious = {
        index
        for index, box in enumerate(boxes)
        if box is not None
        and box['width'] * box['height'] > MAXIMUM_REASONABLE_BOX_AREA
    }
    for first_index, first in enumerate(boxes):
        if first is None:
            continue
        for second_index in range(first_index + 1, len(boxes)):
            second = boxes[second_index]
            if second is None:
                continue
            smaller = min(
                first['width'] * first['height'],
                second['width'] * second['height'],
            )
            if (
                smaller > 0
                and overlap_area(first, second) / smaller > MAXIMUM_BOX_OVERLAP_RATIO
            ):
                suspicious.add(first_index)
                suspicious.add(second_index)
    return suspicious


def describe_boxes(boxes):
    present = [box for box in boxes if box is not None]
    areas = [box['width'] * box['height'] for box in present]
    return {
        'problemCount': len(boxes),
        'boxCount': len(present),
        'suspiciousBoxCount': len(suspicious_indexes(boxes)),
        'medianArea': round(statistics.median(areas), 4) if areas else None,
        'maximumArea': round(max(areas), 4) if areas else None,
        'medianHeight': round(statistics.median(box['height'] for box in present), 4)
        if present
        else None,
    }


def strip_markdown_fence(text):
    trimmed = text.strip()
    if trimmed.startswith('```'):
        trimmed = re.sub(r'^```[a-zA-Z]*\s*', '', trimmed)
        trimmed = re.sub(r'\s*```$', '', trimmed)
    return trimmed


def call_model(base_url, api_key, model, system_prompt, user_prompt, data_url, timeout):
    started = time.monotonic()
    response = requests.post(
        base_url,
        headers={'Content-Type': 'application/json', 'Authorization': f'Bearer {api_key}'},
        json={
            'model': model,
            'temperature': 0.2,
            'stream': False,
            'messages': [
                {'role': 'system', 'content': system_prompt},
                {
                    'role': 'user',
                    'content': [
                        {'type': 'image_url', 'image_url': {'url': data_url}},
                        {'type': 'text', 'text': user_prompt},
                    ],
                },
            ],
        },
        timeout=timeout,
    )
    elapsed = round(time.monotonic() - started, 2)
    response.raise_for_status()
    payload = response.json()
    choice = (payload.get('choices') or [{}])[0]
    content = (choice.get('message') or {}).get('content') or ''
    return {
        'elapsedSeconds': elapsed,
        'finishReason': choice.get('finish_reason'),
        'usage': payload.get('usage') or {},
        'content': strip_markdown_fence(content)
        if isinstance(content, str)
        else '',
    }


def main():
    parser = argparse.ArgumentParser(description='比较视觉模型的题界精度')
    parser.add_argument('--samples', default='samples', help='原始照片目录')
    parser.add_argument(
        '--models',
        default='bytedance-seed/seed-2.0-mini,qwen/qwen4-35b-a3b',
        help='逗号分隔的 OpenRouter 模型 id',
    )
    parser.add_argument('--scope', default='incorrect-only', choices=['incorrect-only', 'entire-page'])
    parser.add_argument('--subjects', default='', help='逗号分隔的可选学科')
    parser.add_argument('--base-url', default=DEFAULT_BASE_URL)
    parser.add_argument('--timeout', type=int, default=180)
    parser.add_argument('--output', default='bounding-box-report.json')
    args = parser.parse_args()

    api_key = os.environ.get('OPENROUTER_API_KEY', '')
    if not api_key:
        print('缺少 OPENROUTER_API_KEY 环境变量', file=sys.stderr)
        return 2

    sample_dir = Path(args.samples)
    samples = sorted(
        path
        for path in sample_dir.iterdir()
        if path.suffix.lower() in ('.jpg', '.jpeg', '.png')
    ) if sample_dir.is_dir() else []
    if not samples:
        print(f'{sample_dir} 里没有原始照片', file=sys.stderr)
        return 2

    system_prompt, base_prompt, prompt_version = read_prompt_constants()
    long_edge, jpeg_quality = read_image_parameters()
    user_prompt = build_user_prompt(
        base_prompt, args.scope, [name for name in args.subjects.split(',') if name]
    )
    models = [model.strip() for model in args.models.split(',') if model.strip()]
    print(
        f'提示词第 {prompt_version} 版；图片长边 {long_edge}px / 质量 {jpeg_quality}；'
        f'{len(samples)} 张样本 × {len(models)} 个模型 × {args.scope}'
    )

    report = {
        'promptVersion': prompt_version,
        'imageParameters': {'longEdge': long_edge, 'jpegQuality': jpeg_quality},
        'scope': args.scope,
        'models': models,
        'results': [],
    }
    for path in samples:
        data_url, width, height = prepare_image(path, long_edge, jpeg_quality)
        for model in models:
            entry = {'sample': path.name, 'model': model}
            try:
                answer = call_model(
                    args.base_url, api_key, model, system_prompt, user_prompt,
                    data_url, args.timeout,
                )
                parsed = json.loads(answer['content'])
                raw_boxes = [
                    item.get('boundingBox')
                    for item in (parsed.get('problems') or [])
                    if isinstance(item, dict)
                ]
                entry.update(answer)
                entry.pop('content', None)
                entry.update(describe_boxes([normalize_box(box, width, height) for box in raw_boxes]))
                entry['subject'] = parsed.get('subject')
            except Exception as error:  # 单个用例失败不影响整轮比较
                entry['error'] = str(error)
            report['results'].append(entry)
            print(
                f"{path.name} · {model}: "
                f"{entry.get('problemCount', '失败')} 题 / "
                f"可疑 {entry.get('suspiciousBoxCount', '-')} 框 / "
                f"{entry.get('elapsedSeconds', '-')}s"
                + (f" / {entry['error']}" if 'error' in entry else '')
            )

    output = Path(args.output)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'报告写入 {output}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
