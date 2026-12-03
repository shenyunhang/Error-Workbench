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
  /** 新录入批次的默认归属：学生总是落到一份真实档案，学科可留空。 */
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

function isRealProfileIdentifier(
  identifier: string,
  profiles: Array<{ id: string }>,
): boolean {
  return profiles.some(profile => profile.id === identifier);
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

  // 选中的档案被删除或同步移除后，回落到「全部」，避免页面永远查不到数据。
  useEffect(() => {
    if (
      activeStudentId !== ALL_DIMENSIONS_SELECTION &&
      activeStudentId.startsWith('__') === false &&
      students.length > 0 &&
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
      subjects.length > 0 &&
      !isRealProfileIdentifier(activeSubjectId, subjects)
    ) {
      setActiveSubjectIdState(ALL_DIMENSIONS_SELECTION);
      setSetting(
        LOCAL_ACTIVE_SUBJECT_SETTING_KEY,
        ALL_DIMENSIONS_SELECTION,
      );
    }
  }, [activeStudentId, activeSubjectId, students, subjects]);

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
      captureAssignment: {
        studentId: isRealProfileIdentifier(activeStudentId, students)
          ? activeStudentId
          : DEFAULT_STUDENT_ID,
        subjectId: isRealProfileIdentifier(activeSubjectId, subjects)
          ? activeSubjectId
          : null,
      },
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
