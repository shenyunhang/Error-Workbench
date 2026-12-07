/// <reference types="node" />
/* 校对页「整批归属」的学生选项与静态预览的一致性。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const reviewSource = readSource('src/app/screens/CaptureReviewScreen.tsx');
const previewSource = readSource('docs/ui-preview.html');

describe('校对页学生只列已有档案', () => {
  const pickerBlock = reviewSource
    .split('heading="学生"')[1]
    .split('/>')[0];

  test('不带未分配学生的空值选项', () => {
    expect(pickerBlock).toContain('students.map(profile => ({');
    expect(pickerBlock).not.toContain('identifier: null');
    expect(pickerBlock).not.toContain('UNCLASSIFIED_STUDENT_LABEL');
    expect(reviewSource).not.toContain('UNCLASSIFIED_STUDENT_LABEL');
  });

  test('学科仍保留未分类选项，说明写明新增入口', () => {
    expect(reviewSource).toContain('UNCLASSIFIED_SUBJECT_LABEL');
    expect(reviewSource).toContain('学生只列已有档案，需要新增可到「学科与学生」');
  });
});

test('静态预览同步去掉未分配学生并补上重新识别按钮', () => {
  const reviewPreview = previewSource
    .split('<p class="phone-label">04 / 识别结果校对')[1]
    .split('<p class="phone-label">05 /')[0];
  expect(reviewPreview).toContain('重新识别');
  expect(reviewPreview).not.toContain('未分配学生');
  expect(reviewPreview).toContain('学生只列已有档案');
});
