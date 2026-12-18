import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import ts from 'typescript';
import { messages } from '../src/messages.js';

const root = fileURLToPath(new URL('../src/', import.meta.url));
function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => entry.isDirectory()
    ? files(join(directory, entry.name)) : entry.name.endsWith('.ts') ? [join(directory, entry.name)] : []);
}
function catalogStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object' ? Object.values(value).flatMap(catalogStrings) : [];
}
const knownText = new Set(catalogStrings(messages));

function inlinePayload(node: ts.Node): boolean {
  if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) return true;
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.some((property) => ts.isPropertyAssignment(property)
      && ['content', 'embeds', 'description', 'title', 'footer', 'text', 'label'].includes(property.name.getText().replace(/['"]/g, ''))
      && inlinePayload(property.initializer));
  }
  if (ts.isArrayLiteralExpression(node)) return node.elements.some(inlinePayload);
  if (ts.isConditionalExpression(node)) return inlinePayload(node.whenTrue) || inlinePayload(node.whenFalse);
  if (ts.isBinaryExpression(node)) return inlinePayload(node.left) || inlinePayload(node.right);
  if (ts.isParenthesizedExpression(node)) return inlinePayload(node.expression);
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'join') {
    return inlinePayload(node.expression.expression);
  }
  return false;
}

function violations(text: string, fileName: string): string[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const found = new Set<string>();
  function report(node: ts.Node) {
    found.add(`${fileName}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`);
  }
  function fontSetting(node: ts.Node): boolean {
    for (let current: ts.Node | undefined = node.parent; current && !ts.isStatement(current); current = current.parent) {
      if (ts.isBinaryExpression(current) && ts.isPropertyAccessExpression(current.left) && current.left.name.text === 'font') return true;
    }
    return false;
  }
  function visit(node: ts.Node) {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      const value = node.text;
      const sql = /^\s*(?:SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|PRAGMA)\b/i.test(value);
      const humanText = knownText.has(value) || (value.length > 1 && /[çğıöşüÇĞİÖŞÜ]/u.test(value))
        || /[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(value);
      if (humanText && !sql && !fontSetting(node)) report(node);
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const name = node.expression.name.text;
      const index = name === 'ask' ? 2 : 0;
      if (['setDescription', 'setLabel', 'reply', 'editReply', 'followUp', 'info', 'warn', 'error', 'log', 'ask'].includes(name)
        && node.arguments[index] && inlinePayload(node.arguments[index]!)) report(node);
    }
    if (ts.isNewExpression(node) && ['Error', 'UserError', 'RangeError', 'AggregateError'].includes(node.expression.getText(source))) {
      const argument = node.arguments?.[node.expression.getText(source) === 'AggregateError' ? 1 : 0];
      if (argument && inlinePayload(argument)) report(node);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return [...found];
}

test('application messages must come from the single catalog, including descriptions, labels, logs and errors', () => {
  const found = files(root).filter((file) => file !== join(root, 'messages.ts'))
    .flatMap((file) => violations(readFileSync(file, 'utf8'), relative(dirname(root), file)));
  assert.deepEqual(found, []);
  for (const source of ["const text = 'New message';", "interaction.reply({content: 'OK'});", "throw new Error('bad');"]) {
    assert.ok(violations(source, 'sample.ts').length > 0);
  }
  assert.deepEqual(violations('interaction.reply({content: messages.common.operationFailed});', 'sample.ts'), []);
});

test('catalog formatters preserve missing values and meaningful numeric details', () => {
  assert.equal(messages.counting.status({ channelId: null, lastNumber: '0', nextNumber: '1' }),
    'Kanal: Yok\nSon sayı: **0**\nSıradaki sayı: **1**');
  assert.equal(messages.wordChain.status({ channelId: null, lastWord: null, nextLetter: null, totalWords: 0, replies: true }),
    'Kanal: Yok\nSon kelime: **Yok**\nSıradaki harf: **Yok**\nToplam kelime: **0**\nHata ve uyarı mesajları: **Açık**');
  assert.equal(messages.voice.status({ channelId: '123', actualChannelId: null, enabled: false, state: messages.voice.states.disconnected }),
    'Otomatik katılma: Kapalı\nKayıtlı kanal: <#123>\nBulunduğu kanal: Yok\nBağlantı: Bağlı değil');
  assert.equal(messages.moderation.result({ deleted: 0, pinned: 0, old: 0 }), '0 mesaj silindi.');
  assert.equal(messages.moderation.result({ deleted: 2, pinned: 1, old: 3 }), '2 mesaj silindi. 1 sabitlenmiş mesaj korundu. 3 eski mesaj atlandı.');
});
