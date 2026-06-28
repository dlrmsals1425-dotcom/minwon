import * as ExcelJS from 'exceljs';

export interface CivilComplaintRecord {
  applicationNumber: string;
  title: string;
  body: string;
}

export interface CivilComplaintWorkbookData {
  sheetName: string;
  totalRecords: number;
  records: CivilComplaintRecord[];
}

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_RECORDS = 50;

const HEADER_ALIASES = {
  applicationNumber: ['민원신청번호', '신청번호', '민원번호', '접수번호'],
  title: ['제목', '민원제목', '신청제목'],
  body: ['본문', '내용', '민원내용', '신청내용'],
} as const;

export async function parseCivilComplaintWorkbook(
  fileName: string,
  fileBase64: string,
  requestedLimit = 10,
): Promise<CivilComplaintWorkbookData> {
  if (!/\.xlsx$/i.test(fileName)) throw new Error('.xlsx 파일만 업로드할 수 있습니다.');
  if (!fileBase64 || fileBase64.length > Math.ceil((MAX_FILE_BYTES * 4) / 3) + 16) {
    throw new Error('엑셀 파일은 최대 5MB까지 업로드할 수 있습니다.');
  }

  const buffer = Buffer.from(fileBase64, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_FILE_BYTES) {
    throw new Error('비어 있거나 5MB를 초과한 파일입니다.');
  }
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new Error('올바른 Excel 통합 문서가 아닙니다.');
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  const worksheet = workbook.worksheets[0];
  if (!worksheet) throw new Error('엑셀에 워크시트가 없습니다.');

  const header = findHeader(worksheet);
  if (!header) {
    throw new Error('민원신청번호, 제목, 본문 열을 찾지 못했습니다. 첫 10행의 헤더를 확인하세요.');
  }

  const allRecords: CivilComplaintRecord[] = [];
  for (let rowNumber = header.rowNumber + 1; rowNumber <= worksheet.rowCount; rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    const applicationNumber = cleanCell(row.getCell(header.columns.applicationNumber).text);
    const title = cleanCell(row.getCell(header.columns.title).text);
    const body = cleanCell(row.getCell(header.columns.body).text);
    if (!applicationNumber && !title && !body) continue;
    allRecords.push({
      applicationNumber: applicationNumber || `row-${rowNumber}`,
      title,
      body,
    });
  }

  if (allRecords.length === 0) throw new Error('처리할 민원 데이터가 없습니다.');
  const limit = Math.max(1, Math.min(MAX_RECORDS, Math.floor(requestedLimit)));
  return {
    sheetName: worksheet.name,
    totalRecords: allRecords.length,
    records: allRecords.slice(0, limit),
  };
}

function findHeader(worksheet: ExcelJS.Worksheet): {
  rowNumber: number;
  columns: Record<keyof typeof HEADER_ALIASES, number>;
} | null {
  const searchRows = Math.min(10, worksheet.rowCount);
  for (let rowNumber = 1; rowNumber <= searchRows; rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    const columns: Partial<Record<keyof typeof HEADER_ALIASES, number>> = {};
    row.eachCell((cell, columnNumber) => {
      const candidate = normalizeHeader(cell.text);
      for (const [key, aliases] of Object.entries(HEADER_ALIASES) as Array<
        [keyof typeof HEADER_ALIASES, readonly string[]]
      >) {
        if (aliases.some((alias) => normalizeHeader(alias) === candidate))
          columns[key] = columnNumber;
      }
    });
    if (columns.applicationNumber && columns.title && columns.body) {
      return {
        rowNumber,
        columns: columns as Record<keyof typeof HEADER_ALIASES, number>,
      };
    }
  }
  return null;
}

function normalizeHeader(value: string): string {
  return value.replace(/[\s_\-()]/g, '').toLowerCase();
}

function cleanCell(value: string): string {
  return decodeNumericEntities(value).replace(/\r\n/g, '\n').trim();
}

function decodeNumericEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, decimal: string) => String.fromCodePoint(parseInt(decimal, 10)));
}
