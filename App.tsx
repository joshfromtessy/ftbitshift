import React, {useCallback, useEffect, useState} from 'react';
import {
  ActivityIndicator,
  DeviceEventEmitter,
  Image,
  Linking,
  NativeModules,
  Pressable,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {buildWorkbookBase64, convertFactoryTalkXml} from './src/alarmConverter';

type PickedFile = {
  content: string;
  path: string;
};

type ThemeMode = 'dark' | 'light';

type FileBridgeModule = {
  pickSaveFile: (suggestedFileName: string) => Promise<string>;
  pickXmlFile: () => Promise<PickedFile>;
  readUtf8File: (path: string) => Promise<string>;
  writeBase64File: (path: string, base64Contents: string) => Promise<string>;
};

const fileBridge: FileBridgeModule = NativeModules.FileBridge ?? {
  async pickSaveFile() {
    throw new Error('Windows file bridge is not available in this environment.');
  },
  async pickXmlFile() {
    throw new Error('Windows file bridge is not available in this environment.');
  },
  async readUtf8File() {
    throw new Error('Windows file bridge is not available in this environment.');
  },
  async writeBase64File() {
    throw new Error('Windows file bridge is not available in this environment.');
  },
};

const appIcon = require('./windows/FtBitshift.Package/Images/Square44x44Logo.scale-200.png');

function App() {
  const [cachedFile, setCachedFile] = useState<PickedFile | null>(null);
  const [ignoreBlankDescriptions, setIgnoreBlankDescriptions] = useState(true);
  const [loadedCount, setLoadedCount] = useState(0);
  const [exportedCount, setExportedCount] = useState(0);
  const [progressValue, setProgressValue] = useState(0);
  const [isDragHovering, setIsDragHovering] = useState(false);
  const [isDragValid, setIsDragValid] = useState(false);
  const [themeMode, setThemeMode] = useState<ThemeMode>('dark');
  const [showAbout, setShowAbout] = useState(false);
  const [statusText, setStatusText] = useState(
    'Drop a FactoryTalk XML file here or browse for one.',
  );
  const [isWorking, setIsWorking] = useState(false);

  const isDark = themeMode === 'dark';

  const applyLoadedXml = useCallback(
    (picked: PickedFile, source: 'browse' | 'drop') => {
      const summary = convertFactoryTalkXml(picked.content, {
        ignoreBlankDescriptions,
      });

      setCachedFile(picked);
      setLoadedCount(summary.rows.length);
      setStatusText(
        source === 'drop'
          ? `Loaded ${summary.rows.length} alarms from ${getFileName(picked.path)}.`
          : `Ready to export ${summary.rows.length} alarms from ${getFileName(picked.path)}.`,
      );
    },
    [ignoreBlankDescriptions],
  );

  useEffect(() => {
    const dropSubscription = DeviceEventEmitter.addListener(
      'ftbitshiftFileDrop',
      async (event: {path?: string}) => {
        const droppedPath = cleanupDroppedText(event.path ?? '');
        if (!droppedPath) {
          return;
        }

        try {
          setIsWorking(true);
          setProgressValue(0.2);
          setStatusText(`Loading ${getFileName(droppedPath)}...`);
          const content = await fileBridge.readUtf8File(droppedPath);
          setProgressValue(0.7);
          applyLoadedXml({content, path: droppedPath}, 'drop');
          setProgressValue(1);
        } catch (error) {
          setProgressValue(cachedFile ? 1 : 0);
          setStatusText(getErrorMessage(error));
        } finally {
          setIsWorking(false);
        }
      },
    );

    const dragStateSubscription = DeviceEventEmitter.addListener(
      'ftbitshiftFileDragState',
      (event: {isHovering?: boolean; isValidFile?: boolean}) => {
        const hovering = Boolean(event.isHovering);
        const valid = Boolean(event.isValidFile);
        setIsDragHovering(hovering);
        setIsDragValid(valid);

        if (hovering) {
          setStatusText(valid ? 'Release to load this XML file.' : 'Only .xml files can be dropped here.');
        } else if (!isWorking && cachedFile) {
          setStatusText(`Ready to export ${loadedCount} alarms from ${getFileName(cachedFile.path)}.`);
        } else if (!isWorking) {
          setStatusText('Drop a FactoryTalk XML file here or browse for one.');
        }
      },
    );

    const invalidDropSubscription = DeviceEventEmitter.addListener(
      'ftbitshiftInvalidFileDrop',
      (event: {path?: string}) => {
        const droppedPath = cleanupDroppedText(event.path ?? '');
        setProgressValue(cachedFile ? 1 : 0);
        setStatusText(
          droppedPath
            ? `${getFileName(droppedPath)} is not an XML file.`
            : 'Only .xml files can be dropped here.',
        );
      },
    );

    return () => {
      dropSubscription.remove();
      dragStateSubscription.remove();
      invalidDropSubscription.remove();
    };
  }, [applyLoadedXml, cachedFile, isWorking, loadedCount]);

  useEffect(() => {
    if (!cachedFile) {
      return;
    }

    const summary = convertFactoryTalkXml(cachedFile.content, {
      ignoreBlankDescriptions,
    });
    setLoadedCount(summary.rows.length);
    setProgressValue(summary.rows.length > 0 ? 1 : 0);
    setStatusText(`Ready to export ${summary.rows.length} alarms from ${getFileName(cachedFile.path)}.`);
  }, [cachedFile, ignoreBlankDescriptions]);

  async function browseForXml() {
    try {
      setIsWorking(true);
      setProgressValue(0.1);
      setStatusText('Opening XML file picker...');

      const picked = await fileBridge.pickXmlFile();
      if (!picked.path) {
        setProgressValue(cachedFile ? 1 : 0);
        setStatusText('XML selection canceled.');
        return;
      }

      setProgressValue(0.7);
      applyLoadedXml(picked, 'browse');
      setProgressValue(1);
    } catch (error) {
      setProgressValue(cachedFile ? 1 : 0);
      setStatusText(getErrorMessage(error));
    } finally {
      setIsWorking(false);
    }
  }

  async function exportWorkbook() {
    try {
      setIsWorking(true);
      setProgressValue(0.15);

      if (!cachedFile?.path) {
        throw new Error('Load an XML file before exporting.');
      }

      setStatusText('Preparing export...');

      const summary = convertFactoryTalkXml(cachedFile.content, {
        ignoreBlankDescriptions,
      });

      if (summary.rows.length === 0) {
        throw new Error('No alarm rows were generated from the XML file.');
      }

      setProgressValue(0.35);
      const outputPath = await fileBridge.pickSaveFile(
        getFileName(buildSuggestedExportPath(cachedFile.path)),
      );

      if (!outputPath) {
        setProgressValue(1);
        setStatusText('Export canceled.');
        return;
      }

      setProgressValue(0.7);
      const workbookBase64 = buildWorkbookBase64(summary.rows);
      await fileBridge.writeBase64File(outputPath, workbookBase64);

      setLoadedCount(summary.rows.length);
      setExportedCount(summary.rows.length);
      setProgressValue(1);
      setStatusText(`Exported ${summary.rows.length} alarms to ${getFileName(outputPath)}.`);
    } catch (error) {
      setProgressValue(cachedFile ? 1 : 0);
      setStatusText(getErrorMessage(error));
    } finally {
      setIsWorking(false);
    }
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={[styles.safeArea, !isDark ? styles.safeAreaLight : null]}>
        <StatusBar
          barStyle={isDark ? 'light-content' : 'dark-content'}
          backgroundColor={isDark ? '#11161c' : '#eef4f8'}
        />
        <View style={styles.screen}>
          <View style={styles.headerRow}>
            <Pressable
              accessibilityLabel="About FT Bitshift"
              focusable={false}
              onPress={() => {
                setShowAbout(true);
              }}
              style={({pressed}) => [
                styles.infoButton,
                !isDark ? styles.infoButtonLight : null,
                pressed ? styles.buttonPressed : null,
              ]}>
              <Text style={[styles.infoButtonText, !isDark ? styles.infoButtonTextLight : null]}>
                ?
              </Text>
            </Pressable>

            <View style={styles.themeModeRow}>
              <Pressable
                accessibilityLabel="Switch to light mode"
                focusable={false}
                onPress={() => {
                  setThemeMode('light');
                }}
                style={({pressed}) => [pressed ? styles.buttonPressed : null]}>
                <Text
                  style={[
                    styles.themeModeText,
                    !isDark ? styles.themeModeTextActiveLight : null,
                    isDark ? null : styles.themeModeTextLight,
                  ]}>
                  L
                </Text>
              </Pressable>
              <Text style={[styles.themeModeDivider, !isDark ? styles.themeModeDividerLight : null]}>
                |
              </Text>
              <Pressable
                accessibilityLabel="Switch to dark mode"
                focusable={false}
                onPress={() => {
                  setThemeMode('dark');
                }}
                style={({pressed}) => [pressed ? styles.buttonPressed : null]}>
                <Text
                  style={[
                    styles.themeModeText,
                    isDark ? styles.themeModeTextActiveDark : null,
                    !isDark ? styles.themeModeTextLight : null,
                  ]}>
                  D
                </Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.root}>
            <View style={[styles.dropCard, !isDark ? styles.cardLight : null]}>
              <Text style={[styles.sectionLabel, !isDark ? styles.sectionLabelLight : null]}>
                Drag And Drop
              </Text>
              <View
                style={[
                  styles.dropArea,
                  !isDark ? styles.dropAreaLight : null,
                  isDragHovering
                    ? isDragValid
                      ? styles.dropAreaActive
                      : styles.dropAreaInvalid
                    : null,
                ]}>
                <Text style={[styles.dropTitle, !isDark ? styles.dropTitleLight : null]}>
                  Drop XML here
                </Text>
                <Text style={[styles.dropHint, !isDark ? styles.dropHintLight : null]}>
                  {isDragHovering
                    ? isDragValid
                      ? 'Release to load XML'
                      : 'XML files only'
                    : cachedFile
                      ? getFileName(cachedFile.path)
                      : 'or use Browse'}
                </Text>
              </View>
            </View>

            <ActionButton
              disabled={isWorking}
              isDark={isDark}
              label="Browse XML"
              onPress={() => {
                browseForXml();
              }}
            />

            <View style={[styles.optionRow, !isDark ? styles.cardLight : null]}>
              <Text style={[styles.optionLabel, !isDark ? styles.optionLabelLight : null]}>
                Ignore blank desc
              </Text>
              <Switch
                onValueChange={setIgnoreBlankDescriptions}
                trackColor={{false: '#8ea7b7', true: '#2c86c7'}}
                value={ignoreBlankDescriptions}
              />
            </View>

            <ActionButton
              disabled={isWorking || !cachedFile}
              emphasis
              isDark={isDark}
              label="Export"
              onPress={() => {
                exportWorkbook();
              }}
            />

            <View style={[styles.metricsCard, !isDark ? styles.cardLight : null]}>
              <View style={styles.metricRow}>
                <Text style={[styles.metricLabel, !isDark ? styles.metricLabelLight : null]}>
                  To Export
                </Text>
                <Text style={[styles.metricValue, !isDark ? styles.metricValueLight : null]}>
                  {loadedCount}
                </Text>
              </View>
              <View style={styles.metricRow}>
                <Text style={[styles.metricLabel, !isDark ? styles.metricLabelLight : null]}>
                  Loaded
                </Text>
                <Text style={[styles.metricValue, !isDark ? styles.metricValueLight : null]}>
                  {loadedCount}
                </Text>
              </View>
              <View style={styles.metricRow}>
                <Text style={[styles.metricLabel, !isDark ? styles.metricLabelLight : null]}>
                  Exported
                </Text>
                <Text style={[styles.metricValue, !isDark ? styles.metricValueLight : null]}>
                  {exportedCount}
                </Text>
              </View>
            </View>

            <View style={[styles.progressCard, !isDark ? styles.cardLight : null]}>
              <View style={styles.progressHeader}>
                {isWorking ? <ActivityIndicator color="#2c86c7" size="small" /> : null}
                <Text style={[styles.progressLabel, !isDark ? styles.progressLabelLight : null]}>
                  Progress
                </Text>
                <Text
                  style={[styles.progressPercent, !isDark ? styles.progressPercentLight : null]}>
                  {Math.round(progressValue * 100)}%
                </Text>
              </View>
              <View style={[styles.progressTrack, !isDark ? styles.progressTrackLight : null]}>
                <View
                  style={[styles.progressFill, {width: `${Math.round(progressValue * 100)}%`}]} />
              </View>
              <Text style={[styles.progressText, !isDark ? styles.progressTextLight : null]}>
                {isWorking ? 'Working...' : statusText}
              </Text>
            </View>
          </View>

          {showAbout ? (
            <View style={styles.overlay}>
              <Pressable
                accessibilityLabel="Close about"
                onPress={() => {
                  setShowAbout(false);
                }}
                style={styles.overlayBackdrop}
              />
              <View style={[styles.aboutCard, !isDark ? styles.aboutCardLight : null]}>
                <View style={styles.aboutHeader}>
                  <Image source={appIcon} style={styles.aboutIcon} />
                  <Text style={[styles.aboutTitle, !isDark ? styles.aboutTitleLight : null]}>
                    FT Bitshift
                  </Text>
                </View>
                <Text style={[styles.aboutBody, !isDark ? styles.aboutBodyLight : null]}>
                  Converts a FactoryTalk alarm XML export into a Studio 5000 friendly Excel workbook.
                </Text>
                <Text style={[styles.aboutBody, !isDark ? styles.aboutBodyLight : null]}>
                  Drop or browse for an XML file, optionally ignore blank descriptions, then export
                  the cleaned alarm list.
                </Text>
                <Pressable
                  focusable={false}
                  onPress={() => {
                    Linking.openURL('https://github.com/joshfromtessy/ftbitshift');
                  }}
                  style={({pressed}) => [pressed ? styles.buttonPressed : null]}>
                  <Text style={[styles.aboutLink, !isDark ? styles.aboutLinkLight : null]}>
                    github.com/joshfromtessy/ftbitshift
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setShowAbout(false);
                  }}
                  style={({pressed}) => [
                    styles.aboutCloseButton,
                    !isDark ? styles.aboutCloseButtonLight : null,
                    pressed ? styles.buttonPressed : null,
                  ]}>
                  <Text style={[styles.aboutCloseText, !isDark ? styles.aboutCloseTextLight : null]}>
                    Close
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function ActionButton({
  disabled,
  emphasis,
  isDark,
  label,
  onPress,
}: {
  disabled?: boolean;
  emphasis?: boolean;
  isDark: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => [
        styles.button,
        emphasis
          ? styles.buttonPrimary
          : isDark
            ? styles.buttonSecondary
            : styles.buttonSecondaryLight,
        pressed && !disabled ? styles.buttonPressed : null,
        disabled ? styles.buttonDisabled : null,
      ]}>
      <Text
        style={[
          styles.buttonLabel,
          emphasis
            ? styles.buttonPrimaryLabel
            : isDark
              ? styles.buttonSecondaryLabel
              : styles.buttonSecondaryLabelLight,
        ]}>
        {label}
      </Text>
    </Pressable>
  );
}

function cleanupDroppedText(text: string) {
  const trimmed = text.trim();
  if (!trimmed) {
    return '';
  }

  if (trimmed.startsWith('file:///')) {
    try {
      return decodeURIComponent(trimmed.replace(/^file:\/\/\//i, '')).replace(/\//g, '\\');
    } catch {
      return trimmed.replace(/^file:\/\/\//i, '').replace(/\//g, '\\');
    }
  }

  return trimmed.replace(/^"+|"+$/g, '');
}

function getFileName(path: string) {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function buildSuggestedExportPath(path: string) {
  const cleanPath = path.trim();
  const extensionIndex = cleanPath.lastIndexOf('.');
  const base = extensionIndex > 0 ? cleanPath.slice(0, extensionIndex) : cleanPath;
  return `${base || 'alarms'}_studio5000.xlsx`;
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }

  return 'The requested operation failed.';
}

const styles = StyleSheet.create({
  safeArea: {
    backgroundColor: '#11161c',
    flex: 1,
  },
  safeAreaLight: {
    backgroundColor: '#eef4f8',
  },
  screen: {
    flex: 1,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  infoButton: {
    alignItems: 'center',
    backgroundColor: '#1a242d',
    borderColor: '#33414d',
    borderRadius: 999,
    borderWidth: 1,
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  infoButtonText: {
    color: '#9fcff0',
    fontFamily: 'Segoe UI Semibold',
    fontSize: 12,
  },
  infoButtonTextLight: {
    color: '#35556d',
  },
  infoButtonLight: {
    backgroundColor: '#ffffff',
    borderColor: '#c6d4df',
  },
  themeModeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    height: 22,
  },
  themeModeText: {
    color: '#8ea1b2',
    fontSize: 13,
    fontWeight: '500',
    paddingHorizontal: 4,
  },
  themeModeTextLight: {
    color: '#587184',
  },
  themeModeTextActiveDark: {
    color: '#f2f6fa',
    fontWeight: '800',
  },
  themeModeTextActiveLight: {
    color: '#10202e',
    fontWeight: '800',
  },
  themeModeDivider: {
    color: '#5d7384',
    fontSize: 13,
    paddingHorizontal: 2,
  },
  themeModeDividerLight: {
    color: '#7b90a2',
  },
  root: {
    alignSelf: 'center',
    gap: 8,
    maxWidth: 312,
    paddingBottom: 10,
    paddingHorizontal: 10,
    paddingTop: 6,
    width: '100%',
  },
  sectionLabel: {
    color: '#d8e2ea',
    fontFamily: 'Segoe UI Semibold',
    fontSize: 11,
    marginBottom: 8,
    textTransform: 'uppercase',
  },
  sectionLabelLight: {
    color: '#233442',
  },
  dropCard: {
    backgroundColor: '#182028',
    borderColor: '#2d3945',
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
  },
  cardLight: {
    backgroundColor: '#ffffff',
    borderColor: '#c6d4df',
  },
  dropArea: {
    alignItems: 'center',
    backgroundColor: '#0e1318',
    borderColor: '#3a4854',
    borderRadius: 8,
    borderStyle: 'dashed',
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 84,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  dropAreaLight: {
    backgroundColor: '#f6fafc',
    borderColor: '#b8c9d6',
  },
  dropAreaActive: {
    backgroundColor: '#102331',
    borderColor: '#49a1e0',
  },
  dropAreaInvalid: {
    backgroundColor: '#2a1618',
    borderColor: '#d86161',
  },
  dropTitle: {
    color: '#edf3f8',
    fontFamily: 'Segoe UI Semibold',
    fontSize: 13,
  },
  dropTitleLight: {
    color: '#10202e',
  },
  dropHint: {
    color: '#8ea1b2',
    fontFamily: 'Consolas',
    fontSize: 11,
    marginTop: 6,
    textAlign: 'center',
  },
  dropHintLight: {
    color: '#5c7486',
  },
  optionRow: {
    alignItems: 'center',
    backgroundColor: '#182028',
    borderColor: '#2d3945',
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  optionLabel: {
    color: '#d8e2ea',
    fontSize: 13,
  },
  optionLabelLight: {
    color: '#233442',
  },
  button: {
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 38,
    paddingHorizontal: 14,
  },
  buttonPrimary: {
    backgroundColor: '#2c86c7',
    borderColor: '#49a1e0',
  },
  buttonSecondary: {
    backgroundColor: '#1b242c',
    borderColor: '#33414d',
  },
  buttonSecondaryLight: {
    backgroundColor: '#ffffff',
    borderColor: '#b9cad7',
  },
  buttonLabel: {
    fontFamily: 'Segoe UI Semibold',
    fontSize: 14,
  },
  buttonPrimaryLabel: {
    color: '#f7fbff',
  },
  buttonSecondaryLabel: {
    color: '#dce7ef',
  },
  buttonSecondaryLabelLight: {
    color: '#1f3343',
  },
  buttonPressed: {
    opacity: 0.9,
  },
  buttonDisabled: {
    opacity: 0.55,
  },
  metricsCard: {
    backgroundColor: '#182028',
    borderColor: '#2d3945',
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  metricRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  metricLabel: {
    color: '#9aaab8',
    fontSize: 12,
    textTransform: 'uppercase',
  },
  metricLabelLight: {
    color: '#557083',
  },
  metricValue: {
    color: '#eef5fb',
    fontFamily: 'Consolas',
    fontSize: 14,
  },
  metricValueLight: {
    color: '#163042',
  },
  progressCard: {
    backgroundColor: '#0e1318',
    borderColor: '#2d3945',
    borderRadius: 10,
    borderWidth: 1,
    gap: 8,
    minHeight: 86,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  progressHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    width: '100%',
  },
  progressLabel: {
    color: '#d5dee6',
    flex: 1,
    fontSize: 11,
    marginLeft: 8,
    textTransform: 'uppercase',
  },
  progressLabelLight: {
    color: '#365165',
  },
  progressPercent: {
    color: '#8fd3ff',
    fontFamily: 'Consolas',
    fontSize: 11,
  },
  progressPercentLight: {
    color: '#1c6ca7',
  },
  progressTrack: {
    backgroundColor: '#1a232c',
    borderRadius: 999,
    height: 8,
    overflow: 'hidden',
    width: '100%',
  },
  progressTrackLight: {
    backgroundColor: '#dbe7ef',
  },
  progressFill: {
    backgroundColor: '#2c86c7',
    borderRadius: 999,
    height: '100%',
    minWidth: 0,
  },
  progressText: {
    color: '#d5dee6',
    fontSize: 11,
    lineHeight: 15,
    minHeight: 30,
    textAlign: 'center',
  },
  progressTextLight: {
    color: '#365165',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  overlayBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(7, 12, 16, 0.72)',
  },
  aboutCard: {
    backgroundColor: '#182028',
    borderColor: '#2d3945',
    borderRadius: 14,
    borderWidth: 1,
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 16,
    width: 270,
  },
  aboutCardLight: {
    backgroundColor: '#ffffff',
    borderColor: '#c6d4df',
  },
  aboutHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  aboutIcon: {
    borderRadius: 8,
    height: 40,
    width: 40,
  },
  aboutTitle: {
    color: '#f2f6fa',
    fontFamily: 'Segoe UI Semibold',
    fontSize: 18,
  },
  aboutTitleLight: {
    color: '#10202e',
  },
  aboutBody: {
    color: '#c7d4de',
    fontSize: 12,
    lineHeight: 18,
  },
  aboutBodyLight: {
    color: '#466276',
  },
  aboutCloseButton: {
    alignItems: 'center',
    backgroundColor: '#24313d',
    borderRadius: 8,
    paddingVertical: 9,
  },
  aboutCloseButtonLight: {
    backgroundColor: '#e8eff4',
  },
  aboutCloseText: {
    color: '#eef5fb',
    fontFamily: 'Segoe UI Semibold',
    fontSize: 13,
  },
  aboutLink: {
    color: '#8fd3ff',
    fontFamily: 'Consolas',
    fontSize: 11,
  },
  aboutLinkLight: {
    color: '#1c6ca7',
  },
  aboutCloseTextLight: {
    color: '#173042',
  },
});

export default App;
