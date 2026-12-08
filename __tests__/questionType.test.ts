/// <reference types="node" />
/* 云端录入时打的题型标签：归一化、分组标题与入库接线。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  QUESTION_TYPES,
  QUESTION_TYPE_LABELS,
  UNLABELED_QUESTION_TYPE_LABEL,
  describeQuestionType,
  normalizeQuestionType,
} from '../src/feature/artificial_intelligence/questionType';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

describe('题型标签归一化', () => {
  test('固定枚举与中文标签都能识别', () => {
    for (const type of QUESTION_TYPES) {
      expect(normalizeQuestionType(type)).toBe(type);
      expect(normalizeQuestionType(QUESTION_TYPE_LABELS[type])).toBe(type);
    }
  });

  test('常见说法收敛到固定枚举，未知值不猜题型', () => {
    expect(normalizeQuestionType('单选题')).toBe('choice');
    expect(normalizeQuestionType('看拼音写词语')).toBe('fill-blank');
    expect(normalizeQuestionType('解决问题')).toBe('application');
    expect(normalizeQuestionType(' 选择题 ')).toBe('choice');
    expect(normalizeQuestionType('论述题')).toBeNull();
    expect(normalizeQuestionType('')).toBeNull();
    expect(normalizeQuestionType(12)).toBeNull();
    expect(normalizeQuestionType(null)).toBeNull();
  });

  test('未标注题型统一显示', () => {
    expect(describeQuestionType(null)).toBe(UNLABELED_QUESTION_TYPE_LABEL);
    expect(describeQuestionType('choice')).toBe('选择题');
    expect(describeQuestionType('unknown-value')).toBe(
      UNLABELED_QUESTION_TYPE_LABEL,
    );
  });
});

describe('题型字段的入库与同步接线', () => {
  const repositorySource = readSource('src/data/database/repository.ts');
  const schemaSource = readSource('src/data/database/schema.ts');
  const entitiesSource = readSource(
    'src/feature/synchronization/entityDefinitions.ts',
  );
  const archiveSource = readSource('src/feature/backup/archiveFormat.ts');
  const clientSource = readSource(
    'src/feature/artificial_intelligence/cloudClient.ts',
  );
  const pipelineSource = readSource('src/feature/capture/capturePipeline.ts');
  const reviewSource = readSource('src/app/screens/CaptureReviewScreen.tsx');

  test('schema 9 下题型列仍进入建表、迁移、同步与旧归档补齐', () => {
    expect(schemaSource).toContain('export const SCHEMA_VERSION = 9');
    expect(schemaSource).toContain('question_type TEXT,');
    expect(schemaSource).toContain(
      'ALTER TABLE problem ADD COLUMN question_type TEXT',
    );
    expect(entitiesSource).toContain("'question_type'");
    expect(archiveSource).toContain("defaults.push(['question_type', null])");
  });

  test('云端结果解析后写进候选题、入库列与查询 SELECT', () => {
    expect(clientSource).toContain('normalizeQuestionType(result.questionType)');
    expect(pipelineSource).toContain('questionType: result.questionType');
    expect(pipelineSource).toContain('questionType: candidate.questionType');
    expect(repositorySource).toContain('input.questionType ?? null');
    expect(repositorySource).toContain('p.question_type,');
  });

  test('校对页能看见并修改题型标签', () => {
    expect(reviewSource).toContain('describeQuestionType(candidate.questionType)');
    expect(reviewSource).toContain('QUESTION_TYPES.map(type =>');
    expect(reviewSource).toContain('{ questionType: type }');
    expect(reviewSource).toContain('{ questionType: null }');
  });
});
