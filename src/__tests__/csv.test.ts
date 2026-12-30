import { describe, expect, it } from 'vitest';
import { escapeCsvField, toCsv } from '@/lib/utils';

describe('escapeCsvField', () => {
  it.each([
    ['Apple Inc.', 'Apple Inc.'],
    ['Amazon.com, Inc.', '"Amazon.com, Inc."'],
    ['The "Best" Co', '"The ""Best"" Co"'],
    ['Moody\'s, "MCO"', '"Moody\'s, ""MCO"""'],
    ['line one\nline two', '"line one\nline two"'],
    ['a\r\nb', '"a\r\nb"'],
    [null, ''],
    [undefined, ''],
    [0, '0'],
    [-1.5, '-1.5'],
  ])('%j -> %j', (value, expected) => {
    expect(escapeCsvField(value)).toBe(expected);
  });
});

describe('toCsv', () => {
  it('joins fields with commas and rows with CRLF', () => {
    const rows = [
      ['ticker', 'company', 'pe'],
      ['AMZN', 'Amazon.com, Inc.', 35.2],
      ['RIVN', 'Rivian', null],
    ];
    expect(toCsv(rows)).toBe('ticker,company,pe\r\nAMZN,"Amazon.com, Inc.",35.2\r\nRIVN,Rivian,');
  });
});
