import {XMLParser} from 'fast-xml-parser';
import * as XLSX from 'xlsx-js-style';

export interface AlarmRow {
  description: string;
  tag: string;
}

export interface ConversionSummary {
  ignoredBlankDescriptions: number;
  missingTriggers: number;
  rows: AlarmRow[];
  skippedInvalidBits: number;
  totalMessages: number;
}

export interface ConversionOptions {
  ignoreBlankDescriptions?: boolean;
}

type TriggerNode = {
  exp?: string;
  id?: string;
};

type MessageNode = {
  text?: string;
  trigger?: string;
  'trigger-value'?: number | string;
};

type AlarmXml = {
  alarms?: {
    alarm?: {
      messages?: {
        message?: MessageNode | MessageNode[];
      };
      triggers?: {
        trigger?: TriggerNode | TriggerNode[];
      };
    };
  };
};

const parser = new XMLParser({
  attributeNamePrefix: '',
  ignoreAttributes: false,
  parseAttributeValue: true,
  trimValues: true,
});

export function convertFactoryTalkXml(
  xml: string,
  options: ConversionOptions = {},
): ConversionSummary {
  const parsed = parser.parse(xml) as AlarmXml;
  const triggerNodes = asArray(parsed.alarms?.alarm?.triggers?.trigger);
  const messageNodes = asArray(parsed.alarms?.alarm?.messages?.message);
  const triggerMap = new Map<string, string>();

  for (const trigger of triggerNodes) {
    if (trigger.id && trigger.exp) {
      triggerMap.set(normalizeTriggerReference(trigger.id), normalizeExpression(trigger.exp));
    }
  }

  const rows: AlarmRow[] = [];
  let ignoredBlankDescriptions = 0;
  let missingTriggers = 0;
  let skippedInvalidBits = 0;

  for (const message of messageNodes) {
    const triggerId = normalizeTriggerReference(message.trigger);
    const baseTag = triggerId ? triggerMap.get(triggerId) : undefined;

    if (!baseTag) {
      missingTriggers += 1;
      continue;
    }

    const triggerValue = Number(message['trigger-value']);
    if (!Number.isInteger(triggerValue) || triggerValue < 1) {
      skippedInvalidBits += 1;
      continue;
    }

    const description = `${message.text ?? ''}`.trim();
    if (options.ignoreBlankDescriptions && description.length === 0) {
      ignoredBlankDescriptions += 1;
      continue;
    }

    rows.push({
      description,
      tag: `${baseTag}.${triggerValue - 1}`,
    });
  }

  rows.sort((left, right) => compareNatural(left.tag, right.tag));

  return {
    ignoredBlankDescriptions,
    missingTriggers,
    rows,
    skippedInvalidBits,
    totalMessages: messageNodes.length,
  };
}

export function buildWorkbookBase64(rows: AlarmRow[]): string {
  const workbook = XLSX.utils.book_new();
  const groupedRows = groupRowsForWorkbook(rows);
  const worksheetData: (string | number)[][] = [];

  if (groupedRows.length === 0) {
    worksheetData.push(['Tag', 'Description']);
  } else {
    groupedRows.forEach((group, groupIndex) => {
      worksheetData.push([group.header, '']);
      worksheetData.push(['Tag', 'Description']);
      worksheetData.push(...group.rows.map(row => [row.tag, row.description]));

      if (groupIndex < groupedRows.length - 1) {
        worksheetData.push(['', '']);
      }
    });
  }

  const worksheet = XLSX.utils.aoa_to_sheet(worksheetData);

  worksheet['!cols'] = [{wch: 28}, {wch: 72}];

  if (groupedRows.length > 0) {
    worksheet['!merges'] = groupedRows.map(group => ({
      e: {c: 1, r: group.headerRowIndex},
      s: {c: 0, r: group.headerRowIndex},
    }));
  }

  applyWorksheetStyle(worksheet, groupedRows, worksheetData.length);
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Alarms');

  return XLSX.write(workbook, {
    bookType: 'xlsx',
    compression: true,
    type: 'base64',
  });
}

type WorkbookGroup = {
  header: string;
  headerRowIndex: number;
  rows: AlarmRow[];
};

function groupRowsForWorkbook(rows: AlarmRow[]): WorkbookGroup[] {
  const grouped = new Map<string, WorkbookGroup>();

  for (const row of rows) {
    const match = row.tag.match(/\[(\d+)\]/);
    const numericIndex = match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
    const header = match ? `Array [${match[1]}]` : 'Ungrouped';
    const existing = grouped.get(header);

    if (existing) {
      existing.rows.push(row);
      continue;
    }

    grouped.set(header, {
      header,
      headerRowIndex: -1,
      rows: [row],
    });

    grouped.get(header)!.headerRowIndex = numericIndex;
  }

  let runningRowIndex = 0;

  return [...grouped.entries()]
    .sort((left, right) => {
      const leftSort = left[1].headerRowIndex;
      const rightSort = right[1].headerRowIndex;

      if (leftSort !== rightSort) {
        return leftSort - rightSort;
      }

      return left[0].localeCompare(right[0]);
    })
    .map(groupEntry => {
      const group = groupEntry[1];
      const headerRowIndex = runningRowIndex;
      runningRowIndex += group.rows.length + 3;

      return {
        header: group.header,
        headerRowIndex,
        rows: group.rows,
      };
    });
}

function applyWorksheetStyle(
  worksheet: XLSX.WorkSheet,
  groupedRows: WorkbookGroup[],
  totalRowCount: number,
) {
  const groupHeaderStyle = {
    alignment: {horizontal: 'left', vertical: 'center'},
    fill: {fgColor: {rgb: 'D9E8F4'}, patternType: 'solid'},
    font: {bold: true, color: {rgb: '23415D'}, sz: 12},
  };

  const headerStyle = {
    alignment: {horizontal: 'center', vertical: 'center', wrapText: true},
    fill: {fgColor: {rgb: '19324A'}, patternType: 'solid'},
    font: {bold: true, color: {rgb: 'F6F8FB'}, sz: 12},
  };

  const evenRowFill = {fgColor: {rgb: 'F7FAFC'}, patternType: 'solid'};
  const oddRowFill = {fgColor: {rgb: 'E9F0F7'}, patternType: 'solid'};

  const rowTypeByIndex = new Map<number, 'groupHeader' | 'tableHeader' | 'data' | 'spacer'>();

  if (groupedRows.length === 0) {
    rowTypeByIndex.set(0, 'tableHeader');
  } else {
    groupedRows.forEach(group => {
      rowTypeByIndex.set(group.headerRowIndex, 'groupHeader');
      rowTypeByIndex.set(group.headerRowIndex + 1, 'tableHeader');

      for (let index = 0; index < group.rows.length; index += 1) {
        rowTypeByIndex.set(group.headerRowIndex + 2 + index, 'data');
      }

      const spacerIndex = group.headerRowIndex + group.rows.length + 2;
      if (spacerIndex < totalRowCount - 1) {
        rowTypeByIndex.set(spacerIndex, 'spacer');
      }
    });
  }

  for (let rowIndex = 0; rowIndex < totalRowCount; rowIndex += 1) {
    const excelRow = rowIndex + 1;
    const rowType = rowTypeByIndex.get(rowIndex);

    if (rowType === 'groupHeader') {
      const groupHeaderCell = worksheet[`A${excelRow}`];
      if (groupHeaderCell) {
        groupHeaderCell.s = groupHeaderStyle;
      }

      const mergedCell = worksheet[`B${excelRow}`];
      if (mergedCell) {
        mergedCell.s = groupHeaderStyle;
      }

      continue;
    }

    if (rowType === 'tableHeader') {
      for (const column of ['A', 'B']) {
        const headerCell = worksheet[`${column}${excelRow}`];
        if (headerCell) {
          headerCell.s = headerStyle;
        }
      }

      continue;
    }

    if (rowType !== 'data') {
      continue;
    }

    const dataRowOffset = countPriorDataRows(rowTypeByIndex, rowIndex);
    const fill = dataRowOffset % 2 === 0 ? evenRowFill : oddRowFill;

    for (const column of ['A', 'B']) {
      const cell = worksheet[`${column}${excelRow}`];
      if (!cell) {
        continue;
      }

      cell.s = {
        alignment: {vertical: 'top', wrapText: true},
        border: {
          bottom: {color: {rgb: 'D8E0E8'}, style: 'thin'},
          left: {color: {rgb: 'D8E0E8'}, style: 'thin'},
          right: {color: {rgb: 'D8E0E8'}, style: 'thin'},
          top: {color: {rgb: 'D8E0E8'}, style: 'thin'},
        },
        fill,
        font: {color: {rgb: column === 'A' ? '1F2A37' : '324155'}, sz: 11},
      };
    }
  }
}

function countPriorDataRows(rowTypes: Map<number, string>, rowIndex: number) {
  let count = 0;

  for (let index = 0; index < rowIndex; index += 1) {
    if (rowTypes.get(index) === 'data') {
      count += 1;
    }
  }

  return count;
}

function asArray<T>(value?: T | T[]): T[] {
  if (!value) {
    return [];
  }

  return Array.isArray(value) ? value : [value];
}

function normalizeExpression(exp: string): string {
  const trimmed = exp.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
}

function normalizeTriggerReference(trigger?: string): string {
  return `${trigger ?? ''}`.trim().replace(/^#/, '');
}

function compareNatural(left: string, right: string): number {
  const leftParts = left.match(/\d+|\D+/g) ?? [left];
  const rightParts = right.match(/\d+|\D+/g) ?? [right];
  const maxLength = Math.max(leftParts.length, rightParts.length);

  for (let index = 0; index < maxLength; index += 1) {
    const leftPart = leftParts[index] ?? '';
    const rightPart = rightParts[index] ?? '';
    const leftIsNumber = /^\d+$/.test(leftPart);
    const rightIsNumber = /^\d+$/.test(rightPart);

    if (leftIsNumber && rightIsNumber) {
      const difference = Number(leftPart) - Number(rightPart);
      if (difference !== 0) {
        return difference;
      }
      continue;
    }

    const compared = leftPart.localeCompare(rightPart);
    if (compared !== 0) {
      return compared;
    }
  }

  return 0;
}
