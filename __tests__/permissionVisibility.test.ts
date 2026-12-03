import { selectVisiblePermissionDescriptors } from '../src/platform/permissionVisibility';
import type { PermissionState } from '../src/platform/permissions';

interface TestDescriptor {
  key: string;
  state: PermissionState;
}

function descriptor(key: string, state: PermissionState): TestDescriptor {
  return { key, state };
}

describe('设置页权限条目过滤', () => {
  test('只保留已开启与需要开启，隐藏系统托管和本设备不适用', () => {
    const descriptors = [
      descriptor('camera', 'enabled'),
      descriptor('localNetwork', 'action-needed'),
      descriptor('networkAndWifi', 'system-managed'),
      descriptor('mediaLibrary', 'system-managed'),
      descriptor('notifications', 'not-applicable'),
    ];
    expect(selectVisiblePermissionDescriptors(descriptors)).toEqual([
      descriptor('camera', 'enabled'),
      descriptor('localNetwork', 'action-needed'),
    ]);
  });

  test('空报告、null 与全被过滤时都返回空数组', () => {
    expect(selectVisiblePermissionDescriptors(null)).toEqual([]);
    expect(selectVisiblePermissionDescriptors(undefined)).toEqual([]);
    expect(selectVisiblePermissionDescriptors([])).toEqual([]);
    expect(
      selectVisiblePermissionDescriptors([
        descriptor('networkAndWifi', 'system-managed'),
        descriptor('camera', 'not-applicable'),
      ]),
    ).toEqual([]);
  });

  test('保持原始顺序且不修改输入数组', () => {
    const descriptors = [
      descriptor('a', 'action-needed'),
      descriptor('b', 'system-managed'),
      descriptor('c', 'enabled'),
    ];
    const visible = selectVisiblePermissionDescriptors(descriptors);
    expect(visible.map(item => item.key)).toEqual(['a', 'c']);
    expect(descriptors).toHaveLength(3);
    expect(visible[0]).toBe(descriptors[0]);
  });
});
