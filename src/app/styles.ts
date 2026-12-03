import { StyleSheet } from 'react-native';

export interface ApplicationPalette {
  background: string;
  surface: string;
  border: string;
  text: string;
  mutedText: string;
  inputBackground: string;
  primary: string;
  secondary: string;
  danger: string;
  overlay: string;
  onPrimary: string;
}

export const LIGHT_PALETTE: ApplicationPalette = {
  background: '#F5F5F4',
  surface: '#FFFFFF',
  border: '#D4D4D8',
  text: '#18181B',
  mutedText: '#52525B',
  inputBackground: '#FFFFFF',
  primary: '#185FA5',
  secondary: '#0F6E56',
  danger: '#B91C1C',
  overlay: 'rgba(24, 24, 27, 0.08)',
  onPrimary: '#FFFFFF',
};

export const DARK_PALETTE: ApplicationPalette = {
  background: '#18181B',
  surface: '#27272A',
  border: '#3F3F46',
  text: '#F4F4F5',
  mutedText: '#A1A1AA',
  inputBackground: '#27272A',
  primary: '#3B82C4',
  secondary: '#159C7B',
  danger: '#F87171',
  overlay: 'rgba(244, 244, 245, 0.10)',
  onPrimary: '#FFFFFF',
};

export function resolvePalette(isDarkMode: boolean): ApplicationPalette {
  return isDarkMode ? DARK_PALETTE : LIGHT_PALETTE;
}

export const applicationStyles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  title: { fontSize: 23, fontWeight: '600', marginBottom: 2 },
  subtitle: { fontSize: 13, marginBottom: 6 },
  sectionTitle: { fontSize: 15, fontWeight: '600', marginTop: 8, marginBottom: 2 },
  card: { borderRadius: 12, padding: 14, gap: 10 },
  statusLine: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  label: { fontSize: 13, flexShrink: 0 },
  value: { fontSize: 13, flex: 1, textAlign: 'right' },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
  },
  inputMultiline: { minHeight: 92, textAlignVertical: 'top' },
  inputRow: { flexDirection: 'row', gap: 8 },
  inputFlex: { flex: 1 },
  button: { borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  buttonDisabled: { opacity: 0.55 },
  buttonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '500' },
  message: { fontSize: 13, lineHeight: 19 },
  note: { fontSize: 12, lineHeight: 18 },
  errorText: { color: '#DC2626', fontSize: 13, lineHeight: 18 },
  successText: { color: '#0F6E56', fontSize: 13, lineHeight: 18 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chipText: { fontSize: 12 },
  listItem: { borderRadius: 10, padding: 12, gap: 4, borderWidth: 1 },
  listItemTitle: { fontSize: 14, lineHeight: 19 },
  listItemMeta: { fontSize: 11 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: 6,
  },
  tabItem: { flex: 1, alignItems: 'center', paddingVertical: 6, gap: 2 },
  tabLabel: { fontSize: 11 },
  tabIcon: { fontSize: 17 },
  pairingCode: {
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: 8,
    textAlign: 'center',
  },
  logLine: { fontSize: 12, lineHeight: 18 },
  // 高度由外层 cropSurface 决定：图片必须与题界容器完全重合，不能少 20dp。
  attachmentImage: { width: '100%', height: '100%', borderRadius: 8 },
  boundingBox: {
    position: 'absolute',
    borderWidth: 2,
    borderColor: '#F59E0B',
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
  },
  cropSurface: { width: '100%', height: 260, borderRadius: 8, overflow: 'hidden' },
  flexFill: { flex: 1 },
  messageContainer: { paddingHorizontal: 16, paddingTop: 8 },
  fieldLabelSpacing: { marginBottom: 4 },
  absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  compactButtonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  compactButton: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  compactButtonText: { fontSize: 12 },
  compactButtonDisabled: { opacity: 0.5 },
  bubble: { borderRadius: 10, padding: 10, marginBottom: 8 },
  accuracyTrack: {
    width: '100%',
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
  },
  accuracyBarFill: { height: 8 },
});
