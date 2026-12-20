// Decision 93 (criterion 57): an OFX or QFX file read by rules, in both forms of the format.

import { describe, expect, it } from 'vitest';
import { readOfx } from '../src/index.js';

const SGML = `OFXHEADER:100
DATA:OFXSGML
VERSION:102

<OFX>
<BANKMSGSRSV1><STMTTRNRS><STMTRS>
<BANKACCTFROM><BANKID>000000000<ACCTID>ACCT-77<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260302<TRNAMT>-84.10<FITID>A1<NAME>GROCER</STMTTRN>
<STMTTRN>
<TRNTYPE>XFER
<DTPOSTED>20260305120000[-5:EST]
<TRNAMT>-2000.00
<FITID>A2
<NAME>TO SAVINGS
<MEMO>monthly &amp; regular
</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260310<TRNAMT>12.00<FITID>A3<NAME>REFUND SHOP</STMTTRN>
</BANKTRANLIST>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>
`;

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<?OFX OFXHEADER="200" VERSION="211"?>
<OFX>
  <CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS>
    <CCACCTFROM><ACCTID>CARD-9</ACCTID></CCACCTFROM>
    <BANKTRANLIST>
      <STMTTRN>
        <TRNTYPE>DEBIT</TRNTYPE>
        <DTPOSTED>20260302</DTPOSTED>
        <TRNAMT>-84.10</TRNAMT>
        <FITID>B1</FITID>
        <NAME>GROCER</NAME>
        <MEMO>store 12</MEMO>
      </STMTTRN>
      <STMTTRN>
        <TRNTYPE>PAYMENT</TRNTYPE>
        <DTPOSTED>20260315</DTPOSTED>
        <TRNAMT>500.00</TRNAMT>
        <FITID>B2</FITID>
        <NAME>PAYMENT RECEIVED</NAME>
      </STMTTRN>
    </BANKTRANLIST>
  </CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1>
</OFX>`;

describe('readOfx', () => {
  it('reads the older form: date, amount, type, name, memo and id of each transaction, and the account id', () => {
    const r = readOfx(SGML);
    expect(r).toEqual({
      ok: true,
      accountId: 'ACCT-77',
      rows: [
        { date: '2026-03-02', description: 'GROCER', amount: 84.1, type: 'debit', id: 'A1' },
        { date: '2026-03-05', description: 'TO SAVINGS monthly & regular', amount: 2000, type: 'xfer', kind: 'transfer', id: 'A2' },
        { date: '2026-03-10', description: 'REFUND SHOP', amount: -12, type: 'credit', id: 'A3' },
      ],
    });
  });

  it('reads the XML form the same way', () => {
    const r = readOfx(XML);
    expect(r).toEqual({
      ok: true,
      accountId: 'CARD-9',
      rows: [
        { date: '2026-03-02', description: 'GROCER store 12', amount: 84.1, type: 'debit', id: 'B1' },
        { date: '2026-03-15', description: 'PAYMENT RECEIVED', amount: -500, type: 'payment', kind: 'payment', id: 'B2' },
      ],
    });
  });

  it('refuses a file that ends inside a transaction block, or before the closing tag', () => {
    expect(readOfx(SGML.slice(0, SGML.indexOf('<FITID>A2')))).toEqual({ ok: false, reason: 'file is cut off' });
    expect(readOfx(SGML.replace('</OFX>', ''))).toEqual({ ok: false, reason: 'file is cut off' });
  });

  it('refuses a file with no transactions, and one that is not OFX, and never reads either as empty', () => {
    expect(readOfx('<OFX><BANKMSGSRSV1><BANKTRANLIST></BANKTRANLIST></BANKMSGSRSV1></OFX>')).toEqual({ ok: false, reason: 'no transactions in the file' });
    expect(readOfx('Date,Description,Amount\n2026-03-02,GROCER,84.10')).toEqual({ ok: false, reason: 'not an OFX file' });
  });

  it('refuses a transaction with no amount', () => {
    expect(readOfx('<OFX><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260302<FITID>A1<NAME>GROCER</STMTTRN></OFX>')).toMatchObject({ ok: false });
  });
});
