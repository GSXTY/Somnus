/** Keep explicitly picked CSV bytes in the native Session attachment store. */
export const DETECTION_CSV_UPLOAD_MARKER = 'somnus-detection-csv-upload-v1';

const variants = [
  ['pathFor: (file: File) => webUtils.getPathForFile(file)', 'webUtils'],
  ['pathFor: (file) => electron.webUtils.getPathForFile(file)', 'electron.webUtils'],
];
// A source build may remove the marker comment and optional arrow parentheses.
// Recognize only our full CSV predicate, never an arbitrary customized bridge.
const compiledCsvBridge = /pathFor:\s*\(?file\)?\s*=>\s*\(?\s*(?:\/\* somnus-detection-csv-upload-v1 \*\/\s*)?\/\\\.csv\$\/i\.test\(file\.name\)\s*\?\s*(?:''|"")\s*:\s*(?:electron\.)?webUtils\.getPathForFile\(file\)\s*\)?/g;

/**
 * CSV selections must upload instead of becoming local-path reference chips.
 * All other file and image behavior stays with the original desktop bridge.
 * Accept only known upstream layouts; an unknown or duplicate anchor fails.
 */
export function patchDetectionCsvUploadPreload(source) {
  const anchors = variants.reduce((sum, [anchor]) => sum + source.split(anchor).length - 1, 0);
  const markers = source.split(DETECTION_CSV_UPLOAD_MARKER).length - 1;
  if (markers <= 1 && !anchors && [...source.matchAll(compiledCsvBridge)].length === 1) return source;
  if (markers ? markers !== 1 || anchors !== 0 : anchors !== 1) {
    throw new Error('Unrecognized or ambiguous desktop file-path bridge for CSV attachments.');
  }
  for (const [anchor, webUtils] of variants) {
    const replacement = anchor.replace(`=> ${webUtils}.getPathForFile(file)`,
      `=> /* ${DETECTION_CSV_UPLOAD_MARKER} */ /\\.csv$/i.test(file.name) ? '' : ${webUtils}.getPathForFile(file)`);
    if (source.includes(DETECTION_CSV_UPLOAD_MARKER)) {
      if (source.split(DETECTION_CSV_UPLOAD_MARKER).length !== 2 || !source.includes(replacement)) continue;
      return source;
    }
    if (source.split(anchor).length === 2) return source.replace(anchor, replacement);
  }
  throw new Error('Unrecognized or ambiguous desktop file-path bridge for CSV attachments.');
}
