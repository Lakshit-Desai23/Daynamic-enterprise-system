import { test } from 'node:test';
import assert from 'node:assert/strict';
import { businessPack } from '../src/business-packs.ts';
import { validateDefinition } from '../src/definition.ts';
import { documentHtml } from '../public/documents.js';
import { duplicateTemplate, forgetInDocuments, sampleDocument } from '../public/document-editor.js';

const erp = () => businessPack('erp', 'Acme Trading', ['billing']);
const invoice = (d: any) => d.documents.find((t: any) => t.id === 'tax_invoice');
const removeField = (d: any, model: string, field: string) => {
  const m = d.models.find((x: any) => x.id === model);
  m.fields = m.fields.filter((f: any) => f.id !== field);
  m.screen.visible = m.screen.visible.filter((id: string) => id !== field);
  if (m.form) m.form.order = m.form.order.filter((id: string) => id !== field);
  forgetInDocuments(d, model, field);
};

test('removing a field takes it out of document templates so the definition stays valid', () => {
  const d: any = erp();
  removeField(d, 'customers', 'phone');
  forgetInDocuments(d, 'invoices', 'due');
  const t = invoice(d);
  assert.ok(!t.details.includes('due'));
  assert.ok(!t.party.fields.includes('phone'));
  validateDefinition(d);

  // Line columns, the number field, the condition and the party follow their fields.
  forgetInDocuments(d, 'invoice_lines', 'quantity');
  assert.ok(!t.lines.columns.includes('quantity'));
  forgetInDocuments(d, 'invoice_lines', 'invoice');
  assert.equal(t.lines, undefined);
  forgetInDocuments(d, 'invoices', 'name');
  forgetInDocuments(d, 'invoices', 'status');
  forgetInDocuments(d, 'invoices', 'customer');
  assert.equal(t.number, undefined);
  assert.equal(t.condition, undefined);
  assert.equal(t.party, undefined);
});

test('removing a model drops its templates and the tables and parties that use it', () => {
  const d: any = erp();
  forgetInDocuments(d, 'invoice_lines');
  assert.equal(invoice(d).lines, undefined);
  d.models = d.models.filter((m: any) => m.id !== 'customers');
  forgetInDocuments(d, 'customers');
  assert.equal(invoice(d).party, undefined);
  forgetInDocuments(d, 'invoices');
  assert.equal(d.documents.length, 0);
});

test('the studio preview prints sample values with the chosen accent colour', () => {
  const d: any = erp(),
    t = { ...invoice(d), accent: '#8a3ffc' },
    data = sampleDocument(d, t, { currency: 'INR' }),
    html = documentHtml(d, data);
  assert.equal(data.lines?.length, 3);
  assert.ok(data.party);
  assert.match(html, /TAX INVOICE/);
  assert.match(html, /SAMPLE-001/);
  assert.match(html, /border-bottom:2px solid #8a3ffc/);
  assert.ok(!html.includes('#176b52'));
  // An unsafe accent never reaches the stylesheet.
  const unsafe = documentHtml(d, sampleDocument(d, { ...t, accent: 'red;}body{display:none' }));
  assert.ok(!unsafe.includes('display:none') && unsafe.includes('#176b52'));
});

test('accent colours and duplicated templates are validated with the definition', () => {
  const d: any = erp();
  const copy = duplicateTemplate(invoice(d));
  assert.notEqual(copy.id, 'tax_invoice');
  assert.match(copy.id, /^[a-z][a-z0-9_]{0,47}$/);
  assert.equal(copy.name, 'Tax invoice (copy)');
  d.documents.push({ ...copy, title: 'PROFORMA INVOICE', accent: '#1F4E79' });
  validateDefinition(d);
  d.documents.at(-1).accent = 'blue';
  assert.throws(() => validateDefinition(d), /accent colour/);
});

test('letter placeholders must name fields, and print escaped values', () => {
  const d: any = erp();
  invoice(d).terms = 'Dear {party.company}, pay {balance} to {company}.';
  validateDefinition(d);
  invoice(d).terms = 'Dear {party.nickname},';
  assert.throws(() => validateDefinition(d), /\{party\.nickname\}, which is not a field/);
  invoice(d).terms = 'Total {missing}';
  assert.throws(() => validateDefinition(d), /\{missing\}/);
  const t = { ...invoice(d), terms: 'Dear {party.company}, for {company}.' };
  const data = sampleDocument(d, t, { company: 'A & <B>' });
  data.party!.values.company = '<script>x</script>';
  const html = documentHtml(d, data);
  assert.match(html, /Dear &lt;script&gt;x&lt;\/script&gt;, for A &amp; &lt;B&gt;\./);
});
