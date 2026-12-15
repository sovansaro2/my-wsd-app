import {validDay} from '../../shared/ledger';
import {validLabel,importKey} from '../../shared/importIdentity';
import * as XLSX from 'xlsx';

export type ImportTargetType = 'category' | 'seil';
export type ImportMode = 'create_new' | 'append_new' | 'replace_existing';

export type ColumnInferredType = 'index' | 'text' | 'currency' | 'number' | 'date' | 'note';

export type ColumnRole =
  | 'ignore'
  | 'name'
  | 'amount'
  | 'income'
  | 'expense'
  | 'type'
  | 'date'
  | 'note'
  | 'referrer'
  | 'custom';

export interface AnalyzedColumn {
  colIndex: number;
  letter: string;
  key: string; // e.g. 'col_0'
  headerLabel: string;
  inferredType: ColumnInferredType;
  role: ColumnRole;
  included: boolean;
  nonEmptyCount: number;
  sampleValues: string[];
  currencyUnit?: 'KHR' | 'USD';
  align: 'left' | 'center' | 'right';
}

export interface CustomTableColumn {
  key: string;
  label: string;
  type: ColumnInferredType;
  role: ColumnRole;
  align: 'left' | 'center' | 'right';
  currencyUnit?: 'KHR' | 'USD';
}

export interface SheetMergeRange {
  s: { r: number; c: number };
  e: { r: number; c: number };
}

export interface SheetAnalysisSummary {
  totalRawRows: number;
  totalRawCols: number;
  activeColCount: number;
  bannerRowIndices: number[];
  headerRowIndex: number; // -1 means no header row (data starts from row 0)
  subHeaderRowIndex: number; // -1 if single-row header
  dataStartRowIndex: number;
  summaryRowIndices: number[];
  repeatedHeaderRowIndices: number[];
  detectedDataRowCount: number;
  notices: string[];
}

export interface ColumnMapping {
  nameCol: number;
  amountCol: number;
  incomeCol: number;
  expenseCol: number;
  typeCol: number;
  dateCol: number;
  noteCol: number;
  referrerCol: number;
}

export interface ParsedImportRow {
  rawRowIndex: number; // 0-based index inside draft.rawRows
  rowNumber: number; // 1-based original Excel row number
  name: string;
  amount: number;
  note: string;
  referrer: string;
  type: 'income' | 'expense';
  record_date: string | null;
  cells: Record<string, string | number>;
}

export interface ParsedSheetDraft {
  id: string;
  sourceFileName: string;
  sheetName: string;
  suggestedFolderName: string;
  rawRows: string[][];
  rawRowNumbers: number[]; // 1-based Excel row numbers corresponding to rawRows[i]
  maxCols: number;
  merges: SheetMergeRange[];
  headerRowIndex: number; // -1 means no header row
  subHeaderRowIndex: number; // -1 if none
  columns: AnalyzedColumn[];
  analysis: SheetAnalysisSummary;
  mapping: ColumnMapping;
  targetType: ImportTargetType;
  mode: ImportMode;
  targetId: string;
  newFolderName: string;
  dateRangeText: string;
  previousBalance: number;
  selected: boolean;
  defaultRecordType: 'income' | 'expense';
  skipSummaryRows: boolean;
  excludedRawRowIndices: number[];
  isOverviewOrHidden?: boolean;
}

const KHMER_DIGITS: Record<string, string> = {
  '០': '0',
  '១': '1',
  '២': '2',
  '៣': '3',
  '៤': '4',
  '៥': '5',
  '៦': '6',
  '៧': '7',
  '៨': '8',
  '៩': '9',
};

export function khmerToLatinDigits(input: string): string {
  return input.replace(/[០-៩]/g, (ch) => KHMER_DIGITS[ch] ?? ch);
}

export function columnIndexToLetter(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

function cellValueToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.replace(/\r\n/g, '\n').trim();
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return '';
    // Guard against SheetJS / timezone sub-minute midnight drift
    const adjusted =
      val.getHours() === 23 && val.getMinutes() >= 55
        ? new Date(val.getTime() + 10 * 60 * 1000)
        : val;
    const y = adjusted.getFullYear();
    const m = String(adjusted.getMonth() + 1).padStart(2, '0');
    const d = String(adjusted.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'object') {
    const obj = val as any;
    if ('result' in obj && obj.result !== undefined && obj.result !== null) {
      return cellValueToString(obj.result);
    }
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((part: any) => part?.text || '').join('').trim();
    }
    if (typeof obj.text === 'string') {
      return obj.text.trim();
    }
    if (typeof obj.hyperlink === 'string' && typeof obj.text === 'string') {
      return obj.text.trim();
    }
  }
  return String(val).trim();
}

function parseRiel(raw:string):number|null {
  const token=khmerToLatinDigits(raw).trim().replace(/^(KHR|រៀល|៛)\s*|\s*(KHR|riel|រៀល|៛)$/gi,'').trim();
  if (!/^(?:\d+|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{0,2}(?: \d{3})+)(?:\.0{1,2})?$/.test(token)) return null;
  const amount=Number(token.replace(/[ ,]/g,''));
  return Number.isSafeInteger(amount) && amount<=100_000_000_000 ? amount:null;
}

export function parseSmartAmount(raw:string) {
  return parseRiel(raw||'')??0;
}

export function parseSmartDate(raw: string): string | null {
  if (!raw) return null;
  const s = khmerToLatinDigits(raw).trim();
  if (!s) return null;

  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const iso = [y,String(m).padStart(2,"0"),String(d).padStart(2,"0")].join("-");
      return validDay(iso) ? iso : null;
    }
  }

  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const iso = [y,String(m).padStart(2,"0"),String(d).padStart(2,"0")].join("-");
      return validDay(iso) ? iso : null;
    }
  }

  return null;
}

const SUMMARY_ROW_REGEX =
  /^(សរុប|សរុបរួម|បូកសរុប|សមតុល្យ|សរុបបច្ច័យ|សរុបទឹកប្រាក់|សរុបចំណូល|សរុបចំណាយ|សរុបទាំងអស់|នៅសល់|total|grand\s*total|sub\s*total|balance|summary)(?=$|[\s:៖])/i;

export function isLikelySummaryRow(cells: string[]): boolean {
  const nonEmpty = cells.map((c) => c.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return true;
  // Check first 4 non-empty cells (summary labels usually sit in col 0..3)
  const checkSlice = nonEmpty.slice(0, 4);
  for (const cell of checkSlice) {
    const cleaned = cell.replace(/[:៖\s]+$/g, '').trim();
    if (SUMMARY_ROW_REGEX.test(cleaned)) {
      return true;
    }
  }
  return false;
}

const HEADER_PATTERNS = {
  index: /^(ល\.?\s*រ|លេខរៀង|ល\.?ល|no\.?|#|id|index)$/i,
  name: /(ឈ្មោះ|គោត្តនាម|សប្បុរសជន|បរិយាយ|មុខទំនិញ|រាយការណ៍|អ្នកចូលរួម|ម្ចាស់បុណ្យ|ប្រធានបទ|កម្មវត្ថុ|name|donor|description|item|particular|title)/i,
  amount: /(ចំនួនបច្ច័យ|បច្ច័យ|ទឹកប្រាក់|ប្រាក់|ថវិកា|ចំនួនប្រាក់|តម្លៃ|សរុបប្រាក់|រៀល|ដុល្លារ|amount|khr|riel|usd|money|price|total)/i,
  income: /(ចំណូល|ប្រាក់ចូល|ទទួល|income|credit|receipt)/i,
  expense: /(ចំណាយ|ប្រាក់ចេញ|ចេញ|expense|debit|payment|cost)/i,
  type: /(ប្រភេទ|type|category)/i,
  date: /(ថ្ងៃ|កាលបរិច្ឆេទ|ថ្ងៃខែ|date)/i,
  note: /(កំណត់ចំណាំ|កំណត់សម្គាល់|ផ្សេងៗ|ទីលំនៅ|ភូមិ|អាសយដ្ឋាន|note|remark|location|address|village|comment)/i,
  referrer: /(អ្នកណែនាំ|តាមរយៈ|អ្នកទទួល|អ្នកចាត់ចែង|អ្នកទិញ|referrer|via|collector|buyer)/i,
  extraHeader: /(ត្រៃ|លៀង|អង្ករ|ចំនួន|បរិមាណ|ឯកតា|ទូរស័ព្ទ|លេខ|វិក្កយបត្រ|បង្កាន់ដៃ|ស្ថានភាព|qty|quantity|unit|phone|tel|status|receipt)/i,
};

function looksLikeNumericToken(val: string): boolean {
  const s = khmerToLatinDigits(val).trim();
  if (!s) return false;
  return /^[+-]?[\d,.\s]+(៛|រៀល|\$|usd|khr)?$/i.test(s) && /\d/.test(s);
}

function isPureSmallInteger(val: string): number | null {
  const s = khmerToLatinDigits(val).trim().replace(/\.$/, '');
  if (!/^\d{1,5}$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function isLikelyUsdHint(text: string): boolean {
  return /(\$|usd|ដុល្លារ)/i.test(text);
}

/**
 * Score every candidate row in the top 25 rows to locate the true table header row
 * (accounting for multi-line title banners, merged headers, and structural transition into data rows).
 */
export function detectHeaderRowIndex(rawRows: string[][]): number {
  const limit = Math.min(rawRows.length, 25);
  let bestIdx = -1;
  let bestScore = 0;

  for (let r = 0; r < limit; r++) {
    const row = rawRows[r] || [];
    const nonEmptyCells = row.map((c) => c.trim()).filter(Boolean);
    if (nonEmptyCells.length < 2) continue;

    // Penalize rows that look like a single long banner sentence split across 2 cells
    const avgLen = nonEmptyCells.reduce((s, c) => s + c.length, 0) / nonEmptyCells.length;
    if (avgLen > 45) continue;

    let score = 0;
    let keywordHits = 0;
    let bigNumericCells = 0;

    for (const c of nonEmptyCells) {
      if (c.length > 65) continue;
      if (looksLikeNumericToken(c)) {
        const amt = parseSmartAmount(c);
        if (amt >= 100) bigNumericCells++;
        continue;
      }

      if (HEADER_PATTERNS.name.test(c)) {
        score += 3.5;
        keywordHits++;
      }
      if (HEADER_PATTERNS.amount.test(c)) {
        score += 3.2;
        keywordHits++;
      }
      if (HEADER_PATTERNS.income.test(c)) {
        score += 3;
        keywordHits++;
      }
      if (HEADER_PATTERNS.expense.test(c)) {
        score += 3;
        keywordHits++;
      }
      if (HEADER_PATTERNS.index.test(c)) {
        score += 2.8;
        keywordHits++;
      }
      if (HEADER_PATTERNS.date.test(c)) {
        score += 2;
        keywordHits++;
      }
      if (HEADER_PATTERNS.note.test(c)) {
        score += 1.8;
        keywordHits++;
      }
      if (HEADER_PATTERNS.type.test(c)) {
        score += 1.6;
        keywordHits++;
      }
      if (HEADER_PATTERNS.referrer.test(c)) {
        score += 1.6;
        keywordHits++;
      }
      if (HEADER_PATTERNS.extraHeader.test(c)) {
        score += 1.5;
        keywordHits++;
      }
    }

    // Strongly penalize rows containing currency amounts (those are data rows, not headers)
    if (bigNumericCells >= 1) {
      score -= bigNumericCells * 4;
    }

    // Penalize rows where col 0 is "1" or "2" (data row with sequence number)
    const firstNonEmpty = nonEmptyCells[0];
    const firstInt = isPureSmallInteger(firstNonEmpty);
    if (firstInt !== null && firstInt >= 1 && firstInt <= 50) {
      score -= 4;
    }

    // Structural transition bonus: if the next 1..5 rows have data-like cells (numbers/seq) while this row is pure text labels
    if (bigNumericCells === 0 && nonEmptyCells.length >= 2) {
      let dataRowsBelow = 0;
      for (let nr = r + 1; nr < Math.min(rawRows.length, r + 6); nr++) {
        const nextRow = rawRows[nr] || [];
        const nextNonEmpty = nextRow.filter((c) => c.trim().length > 0);
        if (nextNonEmpty.length < 2) continue;
        const hasNumberOrDate = nextNonEmpty.some(
          (c) => parseSmartAmount(c) >= 100 || parseSmartDate(c) !== null || isPureSmallInteger(c) !== null
        );
        if (hasNumberOrDate) dataRowsBelow++;
      }
      if (dataRowsBelow >= 2) {
        score += 2.5;
      } else if (dataRowsBelow === 1) {
        score += 1;
      }
    }

    // Slight bonus for having multiple distinct short header labels
    if (keywordHits >= 2) {
      score += keywordHits * 0.5;
    }

    if (score > bestScore) {
      bestScore = score;
      bestIdx = r;
    }
  }

  return bestScore >= 3.5 ? bestIdx : -1;
}

/**
 * Detect if row (headerRowIndex + 1) is a sub-header row (common in Khmer temple spreadsheets
 * where a parent header like "ថវិកា" or "ចំណូល" sits above "រៀល" | "ដុល្លារ").
 */
function detectSubHeaderRowIndex(rawRows: string[][], headerRowIndex: number): number {
  if (headerRowIndex < 0 || headerRowIndex + 1 >= rawRows.length) return -1;
  const headerRow = rawRows[headerRowIndex] || [];
  const nextRow = rawRows[headerRowIndex + 1] || [];
  const nextNonEmpty = nextRow.map((c) => c.trim()).filter(Boolean);
  if (nextNonEmpty.length === 0) return -1;

  // Never treat a row with big amounts or leading index "1" as a sub-header
  for (const c of nextNonEmpty) {
    if (parseSmartAmount(c) >= 100) return -1;
    if (parseSmartDate(c) !== null) return -1;
  }
  const firstVal = nextRow.find((c) => c.trim().length > 0) || '';
  if (isPureSmallInteger(firstVal) === 1) return -1;

  // Check if nextRow contains sub-header keywords or fills empty slots under parent headers
  const SUB_HEADER_HINT = /^(រៀល|ដុល្លារ|ប្រាក់រៀល|ប្រាក់ដុល្លារ|khr|usd|\$|៛|ចូល|ចេញ|ចំណូល|ចំណាយ|ត្រៃ|លៀង|ចំនួន|តម្លៃ|សរុប|ក្នុង|ក្រៅ|ប្រុស|ស្រី)$/i;
  let subHintMatches = 0;
  let fillsParentGaps = 0;

  for (let c = 0; c < Math.max(headerRow.length, nextRow.length); c++) {
    const subVal = (nextRow[c] || '').trim();
    const parVal = (headerRow[c] || '').trim();
    if (!subVal) continue;
    if (subVal.length > 35) return -1;
    if (SUB_HEADER_HINT.test(subVal)) subHintMatches++;
    if (!parVal && subVal) fillsParentGaps++;
  }

  if (subHintMatches >= 1 && nextNonEmpty.length <= Math.max(headerRow.length, 2)) {
    return headerRowIndex + 1;
  }
  if (fillsParentGaps >= 2 && nextNonEmpty.every((c) => c.length <= 25 && !looksLikeNumericToken(c))) {
    return headerRowIndex + 1;
  }

  return -1;
}

export function buildMappingFromColumns(columns: AnalyzedColumn[]): ColumnMapping {
  const mapping: ColumnMapping = {
    nameCol: -1,
    amountCol: -1,
    incomeCol: -1,
    expenseCol: -1,
    typeCol: -1,
    dateCol: -1,
    noteCol: -1,
    referrerCol: -1,
  };

  for (const col of columns) {
    if (!col.included || col.role === 'ignore') continue;
    if (col.role === 'name' && mapping.nameCol === -1) mapping.nameCol = col.colIndex;
    else if (col.role === 'amount' && mapping.amountCol === -1) mapping.amountCol = col.colIndex;
    else if (col.role === 'income' && mapping.incomeCol === -1) mapping.incomeCol = col.colIndex;
    else if (col.role === 'expense' && mapping.expenseCol === -1) mapping.expenseCol = col.colIndex;
    else if (col.role === 'type' && mapping.typeCol === -1) mapping.typeCol = col.colIndex;
    else if (col.role === 'date' && mapping.dateCol === -1) mapping.dateCol = col.colIndex;
    else if (col.role === 'note' && mapping.noteCol === -1) mapping.noteCol = col.colIndex;
    else if (col.role === 'referrer' && mapping.referrerCol === -1) mapping.referrerCol = col.colIndex;
  }

  return mapping;
}

/**
 * Full Smart Sheet Structure Analyzer:
 * Inspects rows, headers, sub-headers, summary rows, and every column's real data values
 * to construct an exact column schema matching the Sheet.
 */
export function analyzeSheetStructure(
  rawRows: string[][],
  maxCols: number,
  headerRowOverride?: number | null,
  subHeaderOverride?: number | null
): {
  columns: AnalyzedColumn[];
  mapping: ColumnMapping;
  analysis: SheetAnalysisSummary;
} {
  const headerRowIndex =
    headerRowOverride !== undefined && headerRowOverride !== null
      ? headerRowOverride
      : detectHeaderRowIndex(rawRows);

  const subHeaderRowIndex =
    subHeaderOverride !== undefined && subHeaderOverride !== null
      ? subHeaderOverride
      : headerRowIndex >= 0
      ? detectSubHeaderRowIndex(rawRows, headerRowIndex)
      : -1;

  const dataStartRowIndex =
    subHeaderRowIndex >= 0 ? subHeaderRowIndex + 1 : headerRowIndex >= 0 ? headerRowIndex + 1 : 0;

  const bannerRowIndices: number[] = [];
  if (headerRowIndex > 0) {
    for (let r = 0; r < headerRowIndex; r++) {
      bannerRowIndices.push(r);
    }
  }

  // Build combined header labels (handles single-row & 2-row merged parent/sub headers)
  const headerRow = headerRowIndex >= 0 ? rawRows[headerRowIndex] || [] : [];
  const subHeaderRow = subHeaderRowIndex >= 0 ? rawRows[subHeaderRowIndex] || [] : [];

  // Track last seen parent header for horizontal merged sub-headers
  let lastParentLabel = '';
  const combinedHeaderLabels: string[] = [];
  for (let c = 0; c < maxCols; c++) {
    const parentRaw = (headerRow[c] || '').replace(/\s+/g, ' ').trim();
    const subRaw = (subHeaderRow[c] || '').replace(/\s+/g, ' ').trim();

    if (parentRaw) {
      lastParentLabel = parentRaw;
    }

    if (parentRaw && subRaw && parentRaw !== subRaw) {
      combinedHeaderLabels.push(`${parentRaw} (${subRaw})`);
    } else if (!parentRaw && subRaw && subHeaderRowIndex >= 0 && lastParentLabel) {
      combinedHeaderLabels.push(`${lastParentLabel} (${subRaw})`);
    } else if (parentRaw) {
      combinedHeaderLabels.push(parentRaw);
    } else if (subRaw) {
      combinedHeaderLabels.push(subRaw);
    } else {
      combinedHeaderLabels.push('');
    }
  }

  // Detect summary rows & repeated header rows in data section
  const summaryRowIndices: number[] = [];
  const repeatedHeaderRowIndices: number[] = [];
  const dataRows: string[][] = [];

  const headerSignature =
    headerRowIndex >= 0
      ? headerRow
          .map((c) => c.trim().toLowerCase())
          .filter(Boolean)
          .slice(0, 4)
          .join('|')
      : '';

  for (let r = dataStartRowIndex; r < rawRows.length; r++) {
    const row = rawRows[r] || [];
    const nonEmpty = row.filter((c) => c.trim().length > 0);
    if (nonEmpty.length === 0) continue;

    if (headerSignature && nonEmpty.length >= 2) {
      const rowSig = row
        .map((c) => c.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 4)
        .join('|');
      if (rowSig === headerSignature) {
        repeatedHeaderRowIndices.push(r);
        continue;
      }
    }

    if (isLikelySummaryRow(row)) {
      summaryRowIndices.push(r);
      continue;
    }

    dataRows.push(row);
  }

  // Analyze each column's actual values
  const columns: AnalyzedColumn[] = [];
  const assignedRoles = new Set<ColumnRole>();

  for (let c = 0; c < maxCols; c++) {
    const letter = columnIndexToLetter(c);
    const rawLabel = combinedHeaderLabels[c] || '';

    let nonEmptyCount = 0;
    let dateCount = 0;
    let currencyCount = 0;
    let usdValueCount = 0;
    let numericCount = 0;
    let seqIntCount = 0;
    let seqMatchCount = 0;
    let textCount = 0;
    let totalTextLen = 0;
    let expectedSeq = 1;
    const sampleSet: string[] = [];

    for (const row of dataRows) {
      const val = (row[c] || '').trim();
      if (!val) continue;
      nonEmptyCount++;
      if (sampleSet.length < 3 && !sampleSet.includes(val)) {
        sampleSet.push(val.length > 36 ? `${val.slice(0, 36)}…` : val);
      }

      if (parseSmartDate(val)) {
        dateCount++;
        continue;
      }

      const pureInt = isPureSmallInteger(val);
      if (pureInt !== null) {
        seqIntCount++;
        if (pureInt === expectedSeq || pureInt === expectedSeq - 1 || pureInt === expectedSeq + 1) {
          seqMatchCount++;
          expectedSeq = pureInt + 1;
        }
      }

      if (looksLikeNumericToken(val)) {
        numericCount++;
        const amt = parseSmartAmount(val);
        if (isLikelyUsdHint(val)) usdValueCount++;
        if (amt >= 100 || /[៛\$]|រៀល|ដុល្លារ|usd|khr/i.test(val)) {
          currencyCount++;
        }
      } else {
        textCount++;
        totalTextLen += val.length;
      }
    }

    // Skip completely empty ghost columns
    if (!rawLabel && nonEmptyCount === 0) {
      continue;
    }

    // Infer column data type
    const isHeaderIndex = rawLabel ? HEADER_PATTERNS.index.test(rawLabel) : false;
    const isSequentialCol =
      isHeaderIndex ||
      (c <= 1 &&
        nonEmptyCount >= 3 &&
        seqIntCount / nonEmptyCount >= 0.85 &&
        seqMatchCount / nonEmptyCount >= 0.7 &&
        currencyCount === 0);

    const isHeaderDate = rawLabel ? HEADER_PATTERNS.date.test(rawLabel) : false;
    const isHeaderUsd = isLikelyUsdHint(rawLabel) || (nonEmptyCount > 0 && usdValueCount / nonEmptyCount >= 0.4);
    const isHeaderMoney =
      HEADER_PATTERNS.amount.test(rawLabel) ||
      HEADER_PATTERNS.income.test(rawLabel) ||
      HEADER_PATTERNS.expense.test(rawLabel);

    let inferredType: ColumnInferredType = 'text';
    let currencyUnit: 'KHR' | 'USD' | undefined;

    if (isSequentialCol) {
      inferredType = 'index';
    } else if (isHeaderDate || (nonEmptyCount > 0 && dateCount / nonEmptyCount >= 0.6)) {
      inferredType = 'date';
    } else if (
      isHeaderMoney ||
      isHeaderUsd ||
      (nonEmptyCount > 0 && currencyCount / nonEmptyCount >= 0.55)
    ) {
      inferredType = 'currency';
      currencyUnit = isHeaderUsd ? 'USD' : 'KHR';
    } else if (nonEmptyCount > 0 && numericCount / nonEmptyCount >= 0.75) {
      inferredType = 'number';
    } else if (rawLabel && HEADER_PATTERNS.note.test(rawLabel)) {
      inferredType = 'note';
    } else {
      inferredType = 'text';
    }

    // Assign smart semantic role while keeping all extra columns as 'custom'
    let role: ColumnRole = 'custom';
    if (inferredType === 'index') {
      role = 'ignore';
    } else if (rawLabel && HEADER_PATTERNS.income.test(rawLabel) && !assignedRoles.has('income')) {
      role = 'income';
      assignedRoles.add('income');
    } else if (rawLabel && HEADER_PATTERNS.expense.test(rawLabel) && !assignedRoles.has('expense')) {
      role = 'expense';
      assignedRoles.add('expense');
    } else if (
      rawLabel &&
      HEADER_PATTERNS.amount.test(rawLabel) &&
      !isHeaderUsd &&
      !assignedRoles.has('amount')
    ) {
      role = 'amount';
      assignedRoles.add('amount');
    } else if (rawLabel && HEADER_PATTERNS.name.test(rawLabel) && !assignedRoles.has('name')) {
      role = 'name';
      assignedRoles.add('name');
    } else if (inferredType === 'date' && !assignedRoles.has('date')) {
      role = 'date';
      assignedRoles.add('date');
    } else if (rawLabel && HEADER_PATTERNS.type.test(rawLabel) && !assignedRoles.has('type')) {
      role = 'type';
      assignedRoles.add('type');
    } else if (rawLabel && HEADER_PATTERNS.referrer.test(rawLabel) && !assignedRoles.has('referrer')) {
      role = 'referrer';
      assignedRoles.add('referrer');
    } else if (rawLabel && HEADER_PATTERNS.note.test(rawLabel) && !assignedRoles.has('note')) {
      role = 'note';
      assignedRoles.add('note');
    } else {
      role = 'custom';
    }

    const align: 'left' | 'center' | 'right' =
      inferredType === 'currency' || inferredType === 'number'
        ? 'right'
        : inferredType === 'date' || inferredType === 'index'
        ? 'center'
        : 'left';

    columns.push({
      colIndex: c,
      letter,
      key: `col_${c}`,
      headerLabel: rawLabel || `ជួរឈរ ${letter}`,
      inferredType,
      role,
      included: role !== 'ignore',
      nonEmptyCount,
      sampleValues: sampleSet,
      currencyUnit,
      align,
    });
  }

  // Fallback heuristics if Name or Amount role was not matched by header labels
  if (!assignedRoles.has('amount') && !assignedRoles.has('income') && !assignedRoles.has('expense')) {
    const bestCurrency = columns
      .filter((col) => col.role === 'custom' && col.inferredType === 'currency' && col.nonEmptyCount > 0)
      .sort((a, b) => {
        // Prefer KHR over USD if both exist as primary amount, otherwise highest density
        const aKhr = a.currencyUnit === 'KHR' ? 1 : 0;
        const bKhr = b.currencyUnit === 'KHR' ? 1 : 0;
        return bKhr - aKhr || b.nonEmptyCount - a.nonEmptyCount;
      })[0];
    if (bestCurrency) {
      bestCurrency.role = 'amount';
      assignedRoles.add('amount');
    }
  }

  if (!assignedRoles.has('name')) {
    const bestText = columns
      .filter((col) => col.role === 'custom' && (col.inferredType === 'text' || col.inferredType === 'note') && col.nonEmptyCount > 0)
      .sort((a, b) => {
        const aAvg = a.sampleValues.reduce((s, v) => s + v.length, 0) / Math.max(a.sampleValues.length, 1);
        const bAvg = b.sampleValues.reduce((s, v) => s + v.length, 0) / Math.max(b.sampleValues.length, 1);
        return b.nonEmptyCount * Math.min(bAvg, 24) - a.nonEmptyCount * Math.min(aAvg, 24);
      })[0];
    if (bestText) {
      bestText.role = 'name';
      assignedRoles.add('name');
    }
  }

  // Build smart diagnostic notices
  const notices: string[] = [];
  if (bannerRowIndices.length > 0) {
    notices.push(`រកឃើញជួរចំណងជើងខាងលើចំនួន ${bannerRowIndices.length} ជួរ (ត្រូវបានដកចេញពីតារាងស្វ័យប្រវត្តិ)`);
  }
  if (headerRowIndex >= 0 && subHeaderRowIndex >= 0) {
    notices.push(`រកឃើញក្បាលតារាង ២ ជួរផ្គួបគ្នា (ជួរទី ${headerRowIndex + 1} និង ${subHeaderRowIndex + 1})`);
  } else if (headerRowIndex >= 0) {
    notices.push(`រកឃើញក្បាលតារាងនៅជួរទី ${headerRowIndex + 1}`);
  } else {
    notices.push('រកមិនឃើញក្បាលតារាងច្បាស់លាស់ទេ — អ្នកអាចចុចលើជួរណាមួយក្នុងតារាងដើមដើម្បីកំណត់ជាក្បាលតារាង');
  }
  if (summaryRowIndices.length > 0) {
    notices.push(`រកឃើញជួរសរុប (សរុប/Total) ចំនួន ${summaryRowIndices.length} ជួរ`);
  }
  if (repeatedHeaderRowIndices.length > 0) {
    notices.push(`រំលងក្បាលតារាងជាន់គ្នា ${repeatedHeaderRowIndices.length} ជួរ`);
  }
  const usdCols = columns.filter((c) => c.currencyUnit === 'USD');
  if (usdCols.length > 0) {
    notices.push(`រកឃើញជួរឈរប្រាក់ដុល្លារ (${usdCols.map((u) => u.headerLabel).join(', ')})`);
  }

  const mapping = buildMappingFromColumns(columns);

  return {
    columns,
    mapping,
    analysis: {
      totalRawRows: rawRows.length,
      totalRawCols: maxCols,
      activeColCount: columns.length,
      bannerRowIndices,
      headerRowIndex,
      subHeaderRowIndex,
      dataStartRowIndex,
      summaryRowIndices,
      repeatedHeaderRowIndices,
      detectedDataRowCount: dataRows.length,
      notices,
    },
  };
}

/**
 * Re-analyze a draft when the user clicks a different Header Row (or toggles no-header / 2-row header).
 */
export function reanalyzeDraftWithHeader(
  draft: ParsedSheetDraft,
  newHeaderRowIndex: number,
  subHeaderOverride?: number | null
): ParsedSheetDraft {
  const { columns, mapping, analysis } = analyzeSheetStructure(
    draft.rawRows,
    draft.maxCols,
    newHeaderRowIndex,
    subHeaderOverride
  );
  return {
    ...draft,
    headerRowIndex: analysis.headerRowIndex,
    subHeaderRowIndex: analysis.subHeaderRowIndex,
    columns,
    mapping,
    analysis,
    excludedRawRowIndices: [],
  };
}

export function buildCustomSchemaFromDraft(draft: ParsedSheetDraft): CustomTableColumn[] {
  return draft.columns
    .filter((c) => c.included)
    .map((c) => ({
      key: c.key,
      label: c.headerLabel.trim() || `ជួរឈរ ${c.letter}`,
      type: c.inferredType,
      role: c.role,
      align: c.align,
      ...(c.currencyUnit ? { currencyUnit: c.currencyUnit } : {}),
    }));
}

/**
 * Extract normalized rows + full dynamic per-column cells matching the Sheet's active columns.
 */
export function extractRowsFromSheet(sheet: ParsedSheetDraft): {
  rows: ParsedImportRow[];
  customSchema: CustomTableColumn[];
  skippedSummaryRows: number;
  skippedInvalidRows: number;
  issues: {index:number;row:number;reason:string}[];
  columnError:string;
  excludedByUserRows: number;
  totalIncome: number;
  totalExpense: number;
  totalAmount: number;
} {
  const { rawRows, rawRowNumbers, targetType, defaultRecordType, skipSummaryRows } = sheet;
  const mapping = buildMappingFromColumns(sheet.columns);
  const includedCols = sheet.columns.filter((c) => c.included);
  const customSchema = buildCustomSchemaFromDraft(sheet);
  const excludedSet = new Set(sheet.excludedRawRowIndices || []);
  const repeatedHeaderSet = new Set(sheet.analysis?.repeatedHeaderRowIndices || []);

  const startRow =
    sheet.subHeaderRowIndex >= 0
      ? sheet.subHeaderRowIndex + 1
      : sheet.headerRowIndex >= 0
      ? sheet.headerRowIndex + 1
      : 0;

  const rows: ParsedImportRow[] = [];
  let skippedSummaryRows = 0;
  const issues:{index:number;row:number;reason:string}[]=[];
  const monetary=includedCols.filter(c=>['amount','income','expense'].includes(c.role));
  const roles=includedCols.filter(c=>!['custom','ignore'].includes(c.role)).map(c=>c.role);
  const columnError = mapping.nameCol<0 || !monetary.length ? 'សូមជ្រើសឈ្មោះ និងជួរទឹកប្រាក់' :
    roles.length!==new Set(roles).size || (monetary.length>1 && (mapping.amountCol>=0 || targetType!=='seil')) ?
    'សូមពិនិត្យជួរឈរដែលមានតួនាទីស្ទួន' :
    includedCols.some(c=>c.currencyUnit==='USD'||isLikelyUsdHint(c.headerLabel)) ? 'គាំទ្រតែប្រាក់រៀល សូមបម្លែងមុននាំចូល' : '';
  const seen=new Set<string>();
  let skippedInvalidRows = 0;
  let excludedByUserRows = 0;
  let totalIncome = 0;
  let totalExpense = 0;

  for (let i = startRow; i < rawRows.length; i++) {
    const rawCells = rawRows[i] || [];
    const hasAnyValue = rawCells.some((c) => c.trim().length > 0);
    if (!hasAnyValue) continue;

    const reject=(reason:string)=>{skippedInvalidRows++;issues.push({index:i,row:rawRowNumbers?.[i]??i+1,reason});};
    if(columnError)continue;
    if (repeatedHeaderSet.has(i)) continue;

    if (skipSummaryRows && isLikelySummaryRow([rawCells[mapping.nameCol] || rawCells.find(cell=>cell.trim()) || ''])) {
      skippedSummaryRows++;
      continue;
    }

    if (excludedSet.has(i)) {
      excludedByUserRows++;
      continue;
    }

    // Collect every included column's exact value for the dynamic table
    const cellsMap: Record<string, string | number> = {};
    let nonEmptyIncludedCount = 0;
    const extraCustomNotes: string[] = [];

    for (const col of includedCols) {
      const rawVal = (rawCells[col.colIndex] || '').trim();
      if (rawVal) nonEmptyIncludedCount++;

      if (col.inferredType === 'currency' || col.role === 'amount' || col.role === 'income' || col.role === 'expense') {
        const parsedNum = parseSmartAmount(rawVal);
        if (parsedNum > 0 && !isLikelyUsdHint(rawVal) && col.currencyUnit !== 'USD') {
          cellsMap[col.key] = parsedNum;
        } else {
          cellsMap[col.key] = rawVal;
        }
      } else {
        cellsMap[col.key] = rawVal;
      }

      if (col.role === 'custom' && rawVal) {
        extraCustomNotes.push(`${col.headerLabel}: ${rawVal}`);
      }
    }

    const name=(rawCells[mapping.nameCol]||'').trim().normalize('NFC');
    if (!nonEmptyIncludedCount || !validLabel(name) || name.length>400 || rawCells.some(c=>c.includes('�'))) {
      reject('ឈ្មោះ ឬអក្សរមិនត្រឹមត្រូវ');continue;
    }
    const amounts=monetary.map(c=>(rawCells[c.colIndex]||'').trim()).filter(Boolean);
    if(!amounts.length || amounts.some(v=>parseRiel(v)===null)){
      reject('សូមប្រើចំនួនរៀលគត់');continue;
    }
    const baseNote = mapping.noteCol >= 0 ? (rawCells[mapping.noteCol] || '').trim() : '';
    const note =
      targetType === 'seil' && extraCustomNotes.length > 0
        ? [baseNote, ...extraCustomNotes].filter(Boolean).join(' • ')
        : baseNote;
    const referrer = mapping.referrerCol >= 0 ? (rawCells[mapping.referrerCol] || '').trim() : '';
    const rawDate = mapping.dateCol >= 0 ? (rawCells[mapping.dateCol] || '').trim() : '';
    const record_date = parseSmartDate(rawDate);
    const excelRowNum = rawRowNumbers?.[i] ?? i + 1;

    if ((rawDate && !record_date) || note.length>600 || referrer.length>250) {
      reject('កាលបរិច្ឆេទ ឬប្រវែងអត្ថបទមិនត្រឹមត្រូវ');continue;
    }
    const rawType=(rawCells[mapping.typeCol]||'').trim().toLowerCase();
    if(mapping.typeCol>=0 && !/^(ចំណាយ|expense|out|debit|ប្រាក់ចេញ|ចំណូល|income|in|credit|ប្រាក់ចូល)$/i.test(rawType)){
      reject('ប្រភេទចំណូល ឬចំណាយមិនត្រឹមត្រូវ');continue;
    }

    // Separate income/expense columns mode for Seil financial sheet
    if (targetType === 'seil' && (mapping.incomeCol >= 0 || mapping.expenseCol >= 0)) {
      const incAmt = mapping.incomeCol >= 0 ? parseSmartAmount(rawCells[mapping.incomeCol] || '') : 0;
      const expAmt = mapping.expenseCol >= 0 ? parseSmartAmount(rawCells[mapping.expenseCol] || '') : 0;

      if (incAmt <= 0 && expAmt <= 0) {
        reject('ចំនួនប្រាក់ត្រូវធំជាងសូន្យ');
        continue;
      }

      if (mapping.typeCol>=0 && ((incAmt>0)!==/^(ចំណូល|income|in|credit|ប្រាក់ចូល)$/.test(rawType))) {
        reject('ប្រភេទមិនត្រូវនឹងជួរចំណូល ឬចំណាយ');continue;
      }
      if (incAmt>0 && expAmt>0) {reject('ចំណូល និងចំណាយក្នុងជួរតែមួយ');continue;}
      if (incAmt > 0) {
        rows.push({
          rawRowIndex: i,
          rowNumber: excelRowNum,
          name,
          amount: incAmt,
          note,
          referrer,
          type: 'income',
          record_date,
          cells: cellsMap,
        });
        totalIncome += incAmt;
      }

      if (expAmt > 0) {
        rows.push({
          rawRowIndex: i,
          rowNumber: excelRowNum,
          name,
          amount: expAmt,
          note,
          referrer,
          type: 'expense',
          record_date,
          cells: cellsMap,
        });
        totalExpense += expAmt;
      }
      continue;
    }

    // Single amount column mode
    const singleAmt =
      mapping.amountCol >= 0
        ? parseSmartAmount(rawCells[mapping.amountCol] || '')
        : mapping.incomeCol >= 0
        ? parseSmartAmount(rawCells[mapping.incomeCol] || '')
        : mapping.expenseCol >= 0
        ? parseSmartAmount(rawCells[mapping.expenseCol] || '')
        : 0;

    // For Seil financial records, we require a positive amount; for Category custom tables, allow 0 amount!
    if (targetType === 'seil' && singleAmt <= 0) {
      reject('ចំនួនប្រាក់ត្រូវធំជាងសូន្យ');
      continue;
    }

    let rowType: 'income' | 'expense' = mapping.expenseCol>=0 ? 'expense' : defaultRecordType;
    if (mapping.typeCol >= 0) {
      if (/^(ចំណាយ|expense|out|debit|ប្រាក់ចេញ)$/i.test(rawType)) {
        rowType = 'expense';
      } else if (/(ចំណូល|income|in|credit|ប្រាក់ចូល)/i.test(rawType)) {
        rowType = 'income';
      }
    }

    rows.push({
      rawRowIndex: i,
      rowNumber: excelRowNum,
      name,
      amount: singleAmt,
      note,
      referrer,
      type: rowType,
      record_date,
      cells: cellsMap,
    });

    if (rowType === 'expense') totalExpense += singleAmt;
    else totalIncome += singleAmt;
  }

  const accepted=rows.filter(row=>{
    const key=importKey(targetType==='seil',row);
    if(!seen.has(key)){seen.add(key);return true;}
    issues.push({index:row.rawRowIndex,row:row.rowNumber,reason:'ជួរស្ទួន'});
    skippedInvalidRows++;
    if(row.type==='income')totalIncome-=row.amount;
    else totalExpense-=row.amount;
    return false;
  });
  return {
    rows:accepted,issues,columnError,
    customSchema,
    skippedSummaryRows,
    skippedInvalidRows,
    excludedByUserRows,
    totalIncome,
    totalExpense,
    totalAmount: totalIncome + totalExpense,
  };
}

function parseCsvText(text: string): { rawRows: string[][]; rawRowNumbers: number[] } {
  const rawRows: string[][] = [];
  const rawRowNumbers: number[] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let lineNum = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) {
        rawRows.push(row);
        rawRowNumbers.push(lineNum);
      }
      row = [];
      field = '';
      lineNum++;
    } else {
      field += ch;
    }
  }
  if (inQuotes) throw Error('Invalid CSV');
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) {
      rawRows.push(row);
      rawRowNumbers.push(lineNum);
    }
  }
  return { rawRows, rawRowNumbers };
}

/**
 * Read a SheetJS worksheet while cleanly resolving merged cells (!merges)
 * and preserving exact 1-based Excel row numbers.
 */
function readWorksheetWithMerges(ws: XLSX.WorkSheet): {
  rawRows: string[][];
  rawRowNumbers: number[];
  maxCols: number;
  merges: SheetMergeRange[];
} {
  const ref = ws['!ref'];
  if (!ref) {
    return { rawRows: [], rawRowNumbers: [], maxCols: 0, merges: [] };
  }

  const range = XLSX.utils.decode_range(ref);
  if(range.e.c-range.s.c>=40 || range.e.r-range.s.r>=10000) throw Error('Sheet exceeds 40 columns or 10000 rows');
  const startR = range.s.r;
  const startC = range.s.c;

  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    raw: true,
    defval: '',
    blankrows: true,
  });

  const merges: SheetMergeRange[] = Array.isArray(ws['!merges'])
    ? (ws['!merges'] as SheetMergeRange[]).map((m) => ({
        s: { r: m.s.r - startR, c: m.s.c - startC },
        e: { r: m.e.r - startR, c: m.e.c - startC },
      }))
    : [];

  // Normalize grid to string matrix capped to 40 columns
  const strGrid: string[][] = grid.map((row,rowIndex) => {
    if (!Array.isArray(row)) return [];
    const len = Math.min(row.length, 40);
    const out: string[] = [];
    for (let c = 0; c < len; c++) {
      const cell=ws[XLSX.utils.encode_cell({r:startR+rowIndex,c:startC+c})];
      const value=cellValueToString(row[c]);
      if(cell?.t==='e' || cell?.f && cell.v==null) throw Error('Invalid Excel cell '+(startR+rowIndex+1));
      out.push(typeof row[c]==='number' && isLikelyUsdHint(String(cell?.z||'')) ? '$'+value : value);
    }
    return out;
  });

  // Resolve vertical merges (and small non-banner merges) cleanly without duplicating full-width title banners
  for (const m of merges) {
    const r0 = m.s.r;
    const c0 = m.s.c;
    if (r0 < 0 || c0 < 0 || r0 >= strGrid.length || c0 >= 40) continue;
    const anchorVal = (strGrid[r0]?.[c0] || '').trim();
    if (!anchorVal) continue;

    const colSpan = m.e.c - m.s.c + 1;
    const rowSpan = m.e.r - m.s.r + 1;

    // Vertical merge in same column (e.g., 2-row merged header or grouped date/location in data rows)
    if (colSpan === 1 && rowSpan > 1 && rowSpan <= 15 && !looksLikeNumericToken(anchorVal)) {
      for (let r = r0 + 1; r <= Math.min(m.e.r, strGrid.length - 1); r++) {
        if (!strGrid[r]) strGrid[r] = [];
        while (strGrid[r].length <= c0) strGrid[r].push('');
        if (!strGrid[r][c0]) {
          strGrid[r][c0] = anchorVal;
        }
      }
    }
  }

  // Trim completely empty rows while keeping original Excel 1-based row numbers
  const rawRows: string[][] = [];
  const rawRowNumbers: number[] = [];
  let maxCols = 0;

  for (let r = 0; r < strGrid.length; r++) {
    const row = strGrid[r] || [];
    let lastNonEmptyIdx = -1;
    for (let c = 0; c < row.length; c++) {
      if (row[c] && row[c].length > 0) lastNonEmptyIdx = c;
    }
    if (lastNonEmptyIdx >= 0) {
      const trimmed = row.slice(0, lastNonEmptyIdx + 1);
      rawRows.push(trimmed);
      rawRowNumbers.push(startR + r + 1);
      if (trimmed.length > maxCols) maxCols = trimmed.length;
    }
  }

  return { rawRows, rawRowNumbers, maxCols, merges };
}

const SPREADSHEET_EXT_REGEX = /\.(xlsb|xlsx|xlsm|xls|ods)$/i;

function cleanFileBaseName(fileName: string): string {
  return fileName.replace(/\.(xlsb|xlsx|xlsm|xls|ods|csv)$/i, '').trim();
}

function inferFolderName(
  fileName: string,
  sheetName: string,
  totalSheetsInFile: number,
  rawRows: string[][]
): string {
  const isGenericSheet =
    /^sheet\s*\d+$/i.test(sheetName.trim()) || /^សន្លឹក\s*\d+$/i.test(sheetName.trim());
  if (!isGenericSheet && totalSheetsInFile > 1) {
    return sheetName.trim();
  }
  if (rawRows.length > 0) {
    const firstNonEmpty = rawRows[0].filter((c) => c.trim().length > 0);
    if (firstNonEmpty.length === 1 && firstNonEmpty[0].length >= 6 && firstNonEmpty[0].length <= 120) {
      return firstNonEmpty[0].trim();
    }
  }
  if (!isGenericSheet) return sheetName.trim();
  return cleanFileBaseName(fileName) || sheetName.trim();
}

export interface ExistingFolderRef {
  id: string;
  name: string;
  date_range_text?: string;
}

function findMatchingExistingId(candidateName: string, list: ExistingFolderRef[]): string {
  const norm = candidateName.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!norm) return '';
  const exact = list.find((item) => item.name.trim().toLowerCase().replace(/\s+/g, ' ') === norm);
  return exact ? exact.id : '';
}

export async function parseExcelFilesToDrafts(
  files: File[],
  defaultTarget: ImportTargetType,
  existingCategories: ExistingFolderRef[],
  existingSeils: ExistingFolderRef[]
): Promise<{ drafts: ParsedSheetDraft[]; warnings: string[] }> {
  const drafts: ParsedSheetDraft[] = [];
  const warnings: string[] = [];

  for (const file of files) {
    const lower = file.name.toLowerCase();

    if (file.name.startsWith('~$') || file.name.startsWith('.')) {
      continue;
    }

    const isCsv = lower.endsWith('.csv');
    const isSpreadsheet = SPREADSHEET_EXT_REGEX.test(lower);

    if (!isSpreadsheet && !isCsv) {
      warnings.push(`រំលងឯកសារ "${file.name}" (គាំទ្រ .xlsb, .xlsx, .xlsm, .xls, .ods និង .csv)`);
      continue;
    }

    try {
      if (isCsv) {
        const text = await file.text();
        const { rawRows, rawRowNumbers } = parseCsvText(text);
        if(rawRows.length>10000||rawRows.some(row=>row.length>40))throw Error('CSV exceeds 40 columns or 10000 rows');
        if (rawRows.length === 0) {
          warnings.push(`ឯកសារ "${file.name}" មិនមានទិន្នន័យទេ`);
          continue;
        }
        const maxCols = Math.max(...rawRows.map((r) => r.length), 0);
        const { columns, mapping, analysis } = analyzeSheetStructure(rawRows, maxCols);
        const folderName = inferFolderName(file.name, cleanFileBaseName(file.name), 1, rawRows);
        const targetType: ImportTargetType =
          mapping.incomeCol >= 0 && mapping.expenseCol >= 0 ? 'seil' : defaultTarget;

        const matchedId =
          targetType === 'category'
            ? findMatchingExistingId(folderName, existingCategories)
            : findMatchingExistingId(folderName, existingSeils);

        drafts.push({
          id: `${file.name}__csv__${drafts.length}`,
          sourceFileName: file.name,
          sheetName: cleanFileBaseName(file.name),
          suggestedFolderName: folderName,
          rawRows,
          rawRowNumbers,
          maxCols,
          merges: [],
          headerRowIndex: analysis.headerRowIndex,
          subHeaderRowIndex: analysis.subHeaderRowIndex,
          columns,
          analysis,
          mapping,
          targetType,
          mode: 'append_new',
          targetId: matchedId,
          newFolderName: folderName,
          dateRangeText: '',
          previousBalance: 0,
          selected: false,
          defaultRecordType: folderName.includes('ចំណាយ') ? 'expense' : 'income',
          skipSummaryRows: true,
          excludedRawRowIndices: [],
        });
      } else {
        const buffer = await file.arrayBuffer();
        const magic=new Uint8Array(buffer,0,Math.min(4,buffer.byteLength));
        if(!((magic[0]===80 && magic[1]===75 && magic[2]===3 && magic[3]===4) ||
            (lower.endsWith('.xls') && magic[0]===208 && magic[1]===207))) throw Error('Invalid workbook');
        const workbook = XLSX.read(new Uint8Array(buffer), {
          type: 'array',
          cellDates: true,
          cellNF: true,
          cellText: false,
        });

        const totalSheets = workbook.SheetNames.length;
        if (totalSheets === 0) {
          warnings.push(`ឯកសារ "${file.name}" មិនមាន Sheet ទេ`);
          continue;
        }

        workbook.SheetNames.forEach((wsName, wsIdx) => {
          const ws = workbook.Sheets[wsName];
          if (!ws) return;

          const { rawRows, rawRowNumbers, maxCols, merges } = readWorksheetWithMerges(ws);
          if (rawRows.length === 0) return;

          const { columns, mapping, analysis } = analyzeSheetStructure(rawRows, maxCols);
          const folderName = inferFolderName(file.name, wsName, totalSheets, rawRows);

          const looksFinancial =
            (mapping.incomeCol >= 0 && mapping.expenseCol >= 0) ||
            /(ចំណូល.*ចំណាយ|បញ្ជីសីល|វេនសីល)/i.test(wsName);
          const targetType: ImportTargetType = looksFinancial ? 'seil' : defaultTarget;

          const matchedId =
            targetType === 'category'
              ? findMatchingExistingId(folderName, existingCategories)
              : findMatchingExistingId(folderName, existingSeils);

          const isOverviewSheet = wsName.trim() === 'ព័ត៌មានទូទៅ' || wsName.trim() === 'បញ្ជីសីល';
          const isHiddenSheet = Boolean(workbook.Workbook?.Sheets?.[wsIdx]?.Hidden);

          drafts.push({
            id: `${file.name}__${wsIdx}__${wsName}`,
            sourceFileName: file.name,
            sheetName: wsName,
            suggestedFolderName: folderName,
            rawRows,
            rawRowNumbers,
            maxCols,
            merges,
            headerRowIndex: analysis.headerRowIndex,
            subHeaderRowIndex: analysis.subHeaderRowIndex,
            columns,
            analysis,
            mapping,
            targetType,
            mode: 'append_new',
            targetId: matchedId,
            newFolderName: folderName,
            dateRangeText: '',
            previousBalance: 0,
            selected: false,
            defaultRecordType:
              wsName.includes('ចំណាយ') || folderName.includes('ចំណាយ') ? 'expense' : 'income',
            skipSummaryRows: true,
            excludedRawRowIndices: [],
            isOverviewOrHidden: isOverviewSheet || isHiddenSheet,
          });
        });
      }
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (/password|encrypt/i.test(msg)) {
        warnings.push(`ឯកសារ "${file.name}" ជាប់លេខសម្ងាត់ (Password-protected) — សូមដោះសោក្នុង Excel មុននឹងនាំចូល`);
      } else {
        warnings.push(`មិនអាចអានឯកសារ "${file.name}" បានទេ: ${msg || 'File format error'}`);
      }
    }
  }

  // Enforce SINGLE-SHEET focus by default: select ONLY the first visible data sheet
  if (drafts.length > 0) {
    const firstPreferred = drafts.find((d) => !d.isOverviewOrHidden) || drafts[0];
    firstPreferred.selected = true;
  }

  return { drafts, warnings };
}
