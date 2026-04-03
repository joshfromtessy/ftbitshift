import {buildWorkbookBase64, convertFactoryTalkXml} from '../src/alarmConverter';
import * as XLSX from 'xlsx-js-style';

const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<alarms>
  <alarm>
    <triggers>
      <trigger id="T1" exp="{[PLC]Alarm[0]}"/>
      <trigger id="T2" exp="{[PLC]Alarm[10]}"/>
    </triggers>
    <messages>
      <message trigger="#T2" trigger-value="2" text="Second group bit two"/>
      <message trigger="#T1" trigger-value="2" text="First group bit two"/>
      <message trigger="#T1" trigger-value="1" text="First group bit one"/>
      <message trigger="#T1" trigger-value="3" text=""/>
    </messages>
  </alarm>
</alarms>`;

test('converts bits to zero-based tags and sorts them numerically', () => {
  const result = convertFactoryTalkXml(sampleXml, {
    ignoreBlankDescriptions: false,
  });

  expect(result.rows).toEqual([
    {description: 'First group bit one', tag: '[PLC]Alarm[0].0'},
    {description: 'First group bit two', tag: '[PLC]Alarm[0].1'},
    {description: '', tag: '[PLC]Alarm[0].2'},
    {description: 'Second group bit two', tag: '[PLC]Alarm[10].1'},
  ]);
});

test('ignores blank descriptions and creates an xlsx payload', () => {
  const result = convertFactoryTalkXml(sampleXml, {
    ignoreBlankDescriptions: true,
  });

  expect(result.ignoredBlankDescriptions).toBe(1);
  expect(result.rows).toHaveLength(3);
  expect(buildWorkbookBase64(result.rows)).toMatch(/^UEsDB/);
});

test('groups exported workbook rows by array section', () => {
  const result = convertFactoryTalkXml(sampleXml, {
    ignoreBlankDescriptions: false,
  });

  const workbook = XLSX.read(buildWorkbookBase64(result.rows), {
    type: 'base64',
  });
  const sheet = workbook.Sheets.Alarms;

  expect(sheet.A1.v).toBe('Array [0]');
  expect(sheet.A2.v).toBe('Tag');
  expect(sheet.A3.v).toBe('[PLC]Alarm[0].0');
  expect(sheet.A7.v).toBe('Array [10]');
  expect(sheet.A8.v).toBe('Tag');
  expect(sheet.A9.v).toBe('[PLC]Alarm[10].1');
});
