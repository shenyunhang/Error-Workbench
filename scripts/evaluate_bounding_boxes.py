#!/usr/bin/env python3
"""用同一套样本比较视觉模型的归一化题界精度。

与 App 保持一致：系统提示词与用户提示词从 prompts.ts 读取，图片按
IMAGE_PICKER_OPTIONS 的参数缩放，坐标换算复刻 boundingBoxNormalization.ts，
可疑框判定复刻 boundingBoxValidation.ts，分组扩框复刻 boundingBoxExpansion.ts，
编号行碎框合并复刻 numberedRowMerging.ts，请求体与 cloudClient.ts 一致。

用法：
    OPENROUTER_API_KEY=... python3 scripts/evaluate_bounding_boxes.py \
        --samples samples --models bytedance-seed/seed-2.0-mini,qwen/qwen4-35b-a3b
    OPENROUTER_API_KEY=... python3 scripts/evaluate_bounding_boxes.py \
        --samples samples --ground-truth scripts/bounding_box_ground_truth.json

传 --ground-truth 且样本名命中标注时，额外输出平均 IoU、真值框覆盖率、
题干覆盖率，以及扩框后同一组指标。样本目录里放原始照片（jpg/png），
不要放带 UI 或橙框的截图。
API Key 只从环境变量读取，不写进仓库、不出现在报告里。
"""
import argparse
import base64
import io
import json
import math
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


# 以下常量与复刻实现对齐 src/feature/capture/numberedRowMerging.ts。
NUMBERED_ROW_MARKER = re.compile(r'[（(]\s*\d{1,2}\s*[)）]|^\s*\d{1,2}\s*[.)]')
NUMBERED_ROW_MARKER_SCAN_LENGTH = 16
NUMBERED_ROW_VERTICAL_TOLERANCE_RATIO = 0.6
NUMBERED_ROW_HORIZONTAL_SPAN = 0.85
NUMBERED_ROW_FRAGMENT_MAXIMUM_LENGTH = 40
MINIMUM_NUMBERED_ROW_FRAGMENTS = 2


def box_center_y(box):
    return box['y'] + box['height'] / 2


def is_same_numbered_row(anchor, fragment):
    height_scale = max(anchor['height'], fragment['height'])
    if (
        abs(box_center_y(anchor) - box_center_y(fragment))
        > height_scale * NUMBERED_ROW_VERTICAL_TOLERANCE_RATIO
    ):
        return False
    center_x = fragment['x'] + fragment['width'] / 2
    return (
        center_x >= anchor['x'] - 0.02
        and fragment['x'] <= anchor['x'] + NUMBERED_ROW_HORIZONTAL_SPAN
    )


def union_box(boxes):
    left = min(box['x'] for box in boxes)
    top = min(box['y'] for box in boxes)
    right = max(box['x'] + box['width'] for box in boxes)
    bottom = max(box['y'] + box['height'] for box in boxes)
    return {
        'x': clamp_unit_interval(left),
        'y': clamp_unit_interval(top),
        'width': max(0.01, clamp_unit_interval(right) - clamp_unit_interval(left)),
        'height': max(0.01, clamp_unit_interval(bottom) - clamp_unit_interval(top)),
    }


def merge_numbered_row_fragments(problems, boxes):
    """复刻编号行碎框合并，返回 (合并后的 problems, boxes, 被吸收的碎片数)。

    题界评测只关心题目数与框，因此文本字段保留编号锚的原文，不做拼接。
    """
    groups = {}
    for index, (item, box) in enumerate(zip(problems, boxes)):
        if box is None:
            continue
        key = (item.get('sectionTitle') or '').strip()
        group = groups.setdefault(key, {'anchors': [], 'fragments': []})
        stem = item.get('stemText') or ''
        if NUMBERED_ROW_MARKER.search(stem[:NUMBERED_ROW_MARKER_SCAN_LENGTH]):
            group['anchors'].append(index)
        elif 0 < len(stem.strip()) <= NUMBERED_ROW_FRAGMENT_MAXIMUM_LENGTH:
            group['fragments'].append(index)

    absorbed = {}
    for group in groups.values():
        if (
            not group['anchors']
            or len(group['fragments']) < MINIMUM_NUMBERED_ROW_FRAGMENTS
        ):
            continue
        for fragment_index in group['fragments']:
            fragment = boxes[fragment_index]
            candidates = [
                anchor_index
                for anchor_index in group['anchors']
                if is_same_numbered_row(boxes[anchor_index], fragment)
            ]
            if not candidates:
                continue
            candidates.sort(
                key=lambda anchor_index: (
                    abs(box_center_y(boxes[anchor_index]) - box_center_y(fragment)),
                    abs(boxes[anchor_index]['x'] - fragment['x']),
                )
            )
            absorbed.setdefault(candidates[0], []).append(fragment_index)

    if not absorbed:
        return problems, boxes, 0
    absorbed_indexes = {
        index for indexes in absorbed.values() for index in indexes
    }
    merged_problems, merged_boxes = [], []
    for index, (item, box) in enumerate(zip(problems, boxes)):
        if index in absorbed_indexes:
            continue
        fragment_indexes = absorbed.get(index)
        if fragment_indexes is None:
            merged_problems.append(item)
            merged_boxes.append(box)
        else:
            row_boxes = [boxes[i] for i in [index] + fragment_indexes if boxes[i] is not None]
            merged_problems.append(item)
            merged_boxes.append(union_box(row_boxes))
    return merged_problems, merged_boxes, len(absorbed_indexes)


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


# 以下常量与复刻实现对齐 src/feature/capture/boundingBoxExpansion.ts。
DENSE_BOX_HEIGHT_RATIO = 0.72
DENSE_BOX_GAP_EXPANSION_RATIO = 0.45
MINIMUM_DENSE_GRID_BOX_COUNT = 6
MINIMUM_COLUMN_PAIR_RATIO = 0.5
MAXIMUM_DENSE_GRID_MEDIAN_HEIGHT = 0.12
OPPOSITE_SIDE_EXPANSION_RATIO = 0.15
MINIMUM_EXPANSION = 0.002


def box_iou(first, second):
    intersection = overlap_area(first, second)
    union = (
        first['width'] * first['height']
        + second['width'] * second['height']
        - intersection
    )
    return intersection / union if union > 0 else 0.0


def coverage_ratio(inner, outer):
    """inner 被 outer 覆盖的面积比例。"""
    area = inner['width'] * inner['height']
    return overlap_area(inner, outer) / area if area > 0 else 0.0


def greedy_match(predictions, truths):
    pairs = []
    for predicted_index, predicted in enumerate(predictions):
        if predicted is None:
            continue
        for truth_index, truth in enumerate(truths):
            iou = box_iou(predicted, truth)
            if iou > 0:
                pairs.append((iou, predicted_index, truth_index))
    pairs.sort(reverse=True)
    used_predictions, used_truths, matched = set(), set(), []
    for iou, predicted_index, truth_index in pairs:
        if predicted_index in used_predictions or truth_index in used_truths:
            continue
        used_predictions.add(predicted_index)
        used_truths.add(truth_index)
        matched.append((predicted_index, truth_index, iou))
    return matched


def describe_alignment(predictions, ground_truth):
    """按贪心最大 IoU 匹配后给 IoU、真值框 recall 与题干覆盖率。"""
    truths = [entry['box'] for entry in ground_truth]
    stems = [entry['stem'] for entry in ground_truth]
    matched = greedy_match(predictions, truths)
    if not matched:
        return {
            'matchedBoxCount': 0,
            'meanIoU': None,
            'meanBoxRecall': None,
            'meanStemCoverage': None,
        }
    return {
        'matchedBoxCount': len(matched),
        'meanIoU': round(statistics.mean(item[2] for item in matched), 4),
        'meanBoxRecall': round(
            statistics.mean(
                coverage_ratio(truths[truth_index], predictions[predicted_index])
                for predicted_index, truth_index, _ in matched
            ),
            4,
        ),
        'meanStemCoverage': round(
            statistics.mean(
                coverage_ratio(stems[truth_index], predictions[predicted_index])
                for predicted_index, truth_index, _ in matched
            ),
            4,
        ),
    }


def horizontal_overlap_ratio(first, second):
    overlap = max(
        0.0,
        min(first['x'] + first['width'], second['x'] + second['width'])
        - max(first['x'], second['x']),
    )
    narrower = min(first['width'], second['width'])
    return overlap / narrower if narrower > 0 else 0.0


def row_pitch(index, boxes):
    box = boxes[index]
    if box is None:
        return None
    distances = []
    for other_index, other in enumerate(boxes):
        if (
            other is None
            or other_index == index
            or horizontal_overlap_ratio(box, other) <= 0.5
        ):
            continue
        separated = (
            other['y'] + other['height'] <= box['y']
            or other['y'] >= box['y'] + box['height']
        )
        if separated:
            distances.append(
                abs(
                    (box['y'] + box['height'] / 2)
                    - (other['y'] + other['height'] / 2)
                )
            )
    return min(distances) if distances else None


def vertical_gaps(index, boxes):
    box = boxes[index]
    if box is None:
        return 0.0, 0.0
    nearest_above, nearest_below = float('inf'), float('inf')
    for other_index, other in enumerate(boxes):
        if (
            other is None
            or other_index == index
            or horizontal_overlap_ratio(box, other) <= 0.5
        ):
            continue
        if other['y'] + other['height'] <= box['y']:
            nearest_above = min(nearest_above, box['y'] - (other['y'] + other['height']))
        if other['y'] >= box['y'] + box['height']:
            nearest_below = min(nearest_below, other['y'] - (box['y'] + box['height']))
    above = nearest_above if math.isfinite(nearest_above) else box['height'] / 2
    below = nearest_below if math.isfinite(nearest_below) else box['height'] / 2
    return (
        max(0.0, min(above, box['y'])),
        max(0.0, min(below, 1 - box['y'] - box['height'])),
    )


def stem_side(section_title):
    if '看拼音' in section_title:
        return 'above'
    if '写拼音' in section_title:
        return 'below'
    return 'both'


def expand_dense_boxes(boxes, stem_sides):
    """复刻 App 按大题分组的安全扩框，用于评测「云端原框」与「落地框」的差别。"""
    result = list(boxes)
    for side in sorted(set(stem_sides)):
        indexes = [index for index, value in enumerate(stem_sides) if value == side]
        expanded = expand_dense_group([boxes[index] for index in indexes], side)
        for local_index, global_index in enumerate(indexes):
            result[global_index] = expanded[local_index]
    return result


def expand_dense_group(boxes, side):
    """单个大题内的扩框；与 capturePipeline.ts 的 describeStemSide 分组一致。"""
    present = [box for box in boxes if box is not None]
    if (
        len(boxes) < MINIMUM_DENSE_GRID_BOX_COUNT
        or not present
        or statistics.median(box['height'] for box in present)
        > MAXIMUM_DENSE_GRID_MEDIAN_HEIGHT
    ):
        return boxes
    paired = sum(1 for index in range(len(boxes)) if row_pitch(index, boxes) is not None)
    if paired < len(boxes) * MINIMUM_COLUMN_PAIR_RATIO:
        return boxes

    originals = [dict(box) if box is not None else None for box in boxes]
    candidates = list(originals)
    requested = {}
    for index, box in enumerate(originals):
        if box is None:
            continue
        pitch = row_pitch(index, originals)
        gap_above, gap_below = vertical_gaps(index, originals)
        if pitch is None or box['height'] >= pitch * DENSE_BOX_HEIGHT_RATIO:
            continue
        needed = pitch * DENSE_BOX_HEIGHT_RATIO - box['height']
        if side == 'above':
            above, below = needed, needed * OPPOSITE_SIDE_EXPANSION_RATIO
        elif side == 'below':
            above, below = needed * OPPOSITE_SIDE_EXPANSION_RATIO, needed
        else:
            above = below = needed / 2
        above = min(above, gap_above * DENSE_BOX_GAP_EXPANSION_RATIO, box['y'])
        below = min(
            below, gap_below * DENSE_BOX_GAP_EXPANSION_RATIO,
            1 - box['y'] - box['height'],
        )
        if above + below <= MINIMUM_EXPANSION:
            continue
        requested[index] = (above, below)
        candidates[index] = {
            'x': box['x'],
            'y': max(0.0, box['y'] - above),
            'width': box['width'],
            'height': min(1.0, box['height'] + above + below),
        }

    for index in requested:
        candidate = candidates[index]
        too_large = candidate['width'] * candidate['height'] > MAXIMUM_REASONABLE_BOX_AREA
        too_overlapping = any(
            other is not None
            and other_index != index
            and min(
                candidate['width'] * candidate['height'],
                other['width'] * other['height'],
            ) > 0
            and overlap_area(candidate, other)
            / min(
                candidate['width'] * candidate['height'],
                other['width'] * other['height'],
            )
            > MAXIMUM_BOX_OVERLAP_RATIO
            for other_index, other in enumerate(candidates)
        )
        if too_large or too_overlapping:
            candidates[index] = originals[index]
    return candidates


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
    parser.add_argument(
        '--ground-truth',
        default='',
        help='手工标注的真值框 JSON；命中样本名时额外输出 IoU、真值框 recall 与题干覆盖率',
    )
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

    ground_truth = None
    if args.ground_truth:
        annotation = json.loads(Path(args.ground_truth).read_text(encoding='utf-8'))
        ground_truth = {'sample': annotation['sample'], 'boxes': annotation['boxes']}

    report = {
        'promptVersion': prompt_version,
        'groundTruth': args.ground_truth or None,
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
                problems = [
                    item
                    for item in (parsed.get('problems') or [])
                    if isinstance(item, dict)
                ]
                raw_boxes = [item.get('boundingBox') for item in problems]
                normalized = [normalize_box(box, width, height) for box in raw_boxes]
                problems, normalized, merged_fragment_count = (
                    merge_numbered_row_fragments(problems, normalized)
                )
                entry.update(answer)
                entry.pop('content', None)
                entry['mergedFragmentCount'] = merged_fragment_count
                entry.update(describe_boxes(normalized))
                if ground_truth and path.name == ground_truth['sample']:
                    truths = ground_truth['boxes']
                    sides = [
                        stem_side(item.get('sectionTitle') or '') for item in problems
                    ]
                    expanded = expand_dense_boxes(normalized, sides)
                    entry['alignment'] = describe_alignment(normalized, truths)
                    entry['alignmentAfterExpansion'] = describe_alignment(expanded, truths)
                    entry['expandedBoxCount'] = sum(
                        1
                        for before, after in zip(normalized, expanded)
                        if before is not None
                        and after is not None
                        and after['height'] - before['height'] > MINIMUM_EXPANSION
                    )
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
