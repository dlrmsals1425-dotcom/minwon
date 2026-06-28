import * as ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import { parseCivilComplaintWorkbook } from '../src/civilComplaintWorkbook.js';

async function makeWorkbook(): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('민원목록');
  sheet.addRow(['민원신청번호', '제목', '본문']);
  sheet.addRow(['1AA-1', '출장비 문의', '고급휘발유도 가능한가요?']);
  sheet.addRow(['1AA-2', '휴직 문의', '육아휴직 기간을 확인해주세요.']);
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer).toString('base64');
}

describe('parseCivilComplaintWorkbook', () => {
  it('extracts the expected complaint columns', async () => {
    const data = await parseCivilComplaintWorkbook('sample.xlsx', await makeWorkbook(), 1);
    expect(data.sheetName).toBe('민원목록');
    expect(data.totalRecords).toBe(2);
    expect(data.records).toEqual([
      {
        applicationNumber: '1AA-1',
        title: '출장비 문의',
        body: '고급휘발유도 가능한가요?',
      },
    ]);
  });

  it('rejects unsupported files', async () => {
    await expect(parseCivilComplaintWorkbook('sample.csv', await makeWorkbook())).rejects.toThrow(
      '.xlsx 파일만',
    );
  });
});
