import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  getDeviceIdentifier,
  getSetting,
  setSetting,
} from '../data/database/repository';
import {
  ALL_DIMENSIONS_SELECTION,
  DEFAULT_STUDENT_ID,
  LOCAL_ACTIVE_STUDENT_SETTING_KEY,
  LOCAL_ACTIVE_SUBJECT_SETTING_KEY,
  UNCLASSIFIED_STUDENT_LABEL,
  UNCLASSIFIED_SUBJECT_LABEL,
  type DimensionAssignment,
} from '../feature/dimensions/dimensionConstants';
import {
  isRealProfileIdentifier,
  resolveCaptureAssignment,
} from '../feature/dimensions/captureAssignment';
import { ensureDefaultDimensions } from '../feature/dimensions/dimensionDefaults';
import type { DimensionSelection } from '../feature/dimensions/dimensionFilter';
import {
  listStudentProfiles,
  listSubjectProfiles,
  type StudentProfile,
  type SubjectProfile,
} from '../feature/dimensions/dimensionRepository';

export interface DimensionContextValue {
  students: StudentProfile[];
  subjects: SubjectProfile[];
  /** 筛选值：ALL_DIMENSIONS_SELECTION、UNCLASSIFIED_DIMENSION_SELECTION 或档案 id。 */
  activeStudentId: string;
  activeSubjectId: string;
  /** 传给 SQL 过滤层的口径：全部映射为 null。 */
  selection: DimensionSelection;
  /** 新录入批次的默认归属：学生优先落到真实档案，没有学生时留空；学科可留空。 */
  captureAssignment: DimensionAssignment;
  /** 档案增删改后递增，页面据此重新查询。 */
  profilesVersion: number;
  setActiveStudentId: (identifier: string) => void;
  setActiveSubjectId: (identifier: string) => void;
  reloadDimensionProfiles: () => void;
  resolveStudentName: (identifier: string | null) => string;
  resolveSubjectName: (identifier: string | null) => string;
}

const DimensionContext = createContext<DimensionContextValue | null>(null);

function toSelectionValue(identifier: string): string | null {
  return identifier === ALL_DIMENSIONS_SELECTION ? null : identifier;
}

export function DimensionProvider({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  const [students, setStudents] = useState<StudentProfile[]>([]);
  const [subjects, setSubjects] = useState<SubjectProfile[]>([]);
  const [activeStudentId, setActiveStudentIdState] = useState<string>(
    DEFAULT_STUDENT_ID,
  );
  const [activeSubjectId, setActiveSubjectIdState] = useState<string>(
    ALL_DIMENSIONS_SELECTION,
  );
  const [profilesVersion, setProfilesVersion] = useState(0);

  const reloadDimensionProfiles = useCallback(() => {
    try {
      // 子组件的 useEffect 可能早于 App.tsx 的 initializeDatabase()，这里再兜一次。
      ensureDefaultDimensions({
        deviceIdentifier: getDeviceIdentifier(),
        assignLegacyProblems: false,
      });
      setStudents(listStudentProfiles());
      setSubjects(listSubjectProfiles());
      setProfilesVersion(current => current + 1);
    } catch {
      setStudents([]);
      setSubjects([]);
    }
  }, []);

  useEffect(() => {
    setActiveStudentIdState(
      getSetting(LOCAL_ACTIVE_STUDENT_SETTING_KEY) ?? DEFAULT_STUDENT_ID,
    );
    setActiveSubjectIdState(
      getSetting(LOCAL_ACTIVE_SUBJECT_SETTING_KEY) ??
        ALL_DIMENSIONS_SELECTION,
    );
    reloadDimensionProfiles();
  }, [reloadDimensionProfiles]);

  // 选中的档案被删除或同步移除后回落到「全部」，避免页面永远查不到数据。
  // 用 profilesVersion 判断档案是否已经加载过：列表可能是真的空（所有档案都删了），
  // 此时同样要回落；但不能在首次加载前把本机持久化的有效选择误清掉。
  useEffect(() => {
    if (profilesVersion === 0) {
      return;
    }
    if (
      activeStudentId !== ALL_DIMENSIONS_SELECTION &&
      activeStudentId.startsWith('__') === false &&
      !isRealProfileIdentifier(activeStudentId, students)
    ) {
      setActiveStudentIdState(ALL_DIMENSIONS_SELECTION);
      setSetting(
        LOCAL_ACTIVE_STUDENT_SETTING_KEY,
        ALL_DIMENSIONS_SELECTION,
      );
    }
    if (
      activeSubjectId !== ALL_DIMENSIONS_SELECTION &&
      activeSubjectId.startsWith('__') === false &&
      !isRealProfileIdentifier(activeSubjectId, subjects)
    ) {
      setActiveSubjectIdState(ALL_DIMENSIONS_SELECTION);
      setSetting(
        LOCAL_ACTIVE_SUBJECT_SETTING_KEY,
        ALL_DIMENSIONS_SELECTION,
      );
    }
  }, [
    activeStudentId,
    activeSubjectId,
    students,
    subjects,
    profilesVersion,
  ]);

  const setActiveStudentId = useCallback((identifier: string) => {
    setActiveStudentIdState(identifier);
    setSetting(LOCAL_ACTIVE_STUDENT_SETTING_KEY, identifier);
  }, []);

  const setActiveSubjectId = useCallback((identifier: string) => {
    setActiveSubjectIdState(identifier);
    setSetting(LOCAL_ACTIVE_SUBJECT_SETTING_KEY, identifier);
  }, []);

  const value = useMemo<DimensionContextValue>(() => {
    const resolveStudentName = (identifier: string | null): string =>
      identifier === null
        ? UNCLASSIFIED_STUDENT_LABEL
        : (students.find(profile => profile.id === identifier)?.name ??
          UNCLASSIFIED_STUDENT_LABEL);
    const resolveSubjectName = (identifier: string | null): string =>
      identifier === null
        ? UNCLASSIFIED_SUBJECT_LABEL
        : (subjects.find(profile => profile.id === identifier)?.name ??
          UNCLASSIFIED_SUBJECT_LABEL);
    return {
      students,
      subjects,
      activeStudentId,
      activeSubjectId,
      selection: {
        studentId: toSelectionValue(activeStudentId),
        subjectId: toSelectionValue(activeSubjectId),
      },
      captureAssignment: resolveCaptureAssignment({
        activeStudentId,
        activeSubjectId,
        students,
        subjects,
      }),
      profilesVersion,
      setActiveStudentId,
      setActiveSubjectId,
      reloadDimensionProfiles,
      resolveStudentName,
      resolveSubjectName,
    };
  }, [
    students,
    subjects,
    activeStudentId,
    activeSubjectId,
    profilesVersion,
    setActiveStudentId,
    setActiveSubjectId,
    reloadDimensionProfiles,
  ]);

  return (
    <DimensionContext.Provider value={value}>
      {children}
    </DimensionContext.Provider>
  );
}

export function useDimensions(): DimensionContextValue {
  const value = useContext(DimensionContext);
  if (value === null) {
    throw new Error('useDimensions 必须在 DimensionProvider 内使用');
  }
  return value;
}
