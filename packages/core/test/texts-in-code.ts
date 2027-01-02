// Reads the source of the whole monorepo and lists the texts people get to see, for the test that
// every one of them has a Chinese version.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(__dirname, '../../..');
const WEB = path.join(ROOT, 'apps/web/src');

export interface TextInCode {
  text: string;
  /** "apps/web/src/app/login/page.tsx:12" */
  where: string;
}

function sources(directory: string, wanted: RegExp): Map<string, ts.SourceFile> {
  const found = new Map<string, ts.SourceFile>();
  for (const entry of readdirSync(directory, { withFileTypes: true, recursive: true })) {
    const file = path.join(entry.parentPath, entry.name);
    // The catalogues themselves, generated code, the command-line tools and the demo data are not for readers of the CRM.
    // The pages a customer or an electrician opens without signing in are in English for everybody, like the letters.
    if (!entry.isFile() || !wanted.test(file) || /[\\/](zh|cli|generated|\(outside\))[\\/]|[\\/]demo\.ts$|[\\/]seed\.ts$/.test(file)) continue;
    found.set(file, ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  }
  return found;
}

const place = (file: string, source: ts.SourceFile, node: ts.Node): string => `${path.relative(ROOT, file)}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;

const bare = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) ? bare(e.expression) : e);

/** Tells a text for people from a class name, a key or an address: it has a word that starts a sentence, or several words. */
export const forPeople = (text: string): boolean => /[A-Za-z]{2}/.test(text.replace(/\{\w+\}/g, '').replace(/\|[a-z ]+$/, ''));

const web = sources(WEB, /\.tsx?$/);

/** The modules whose code reaches the browser: those marked 'use client', and everything they import. */
function browserModules(): Set<string> {
  const reached = new Set<string>();
  const resolve = (from: string, specifier: string): string | undefined => {
    const base = specifier.startsWith('@/') ? path.join(WEB, specifier.slice(2)) : specifier.startsWith('.') ? path.join(path.dirname(from), specifier) : null;
    return base === null ? undefined : ['.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => base + end).find((file) => web.has(file));
  };
  const visit = (file: string): void => {
    if (reached.has(file)) return;
    reached.add(file);
    for (const statement of web.get(file)!.statements) {
      const imports = ts.isImportDeclaration(statement) && !statement.importClause?.isTypeOnly;
      if (!imports && !(ts.isExportDeclaration(statement) && statement.moduleSpecifier)) continue;
      const next = resolve(file, ((statement as ts.ImportDeclaration).moduleSpecifier as ts.StringLiteral).text);
      // Server Actions are called from the browser but stay on the server.
      if (next && !/^['"]use server['"]/.test(web.get(next)!.text)) visit(next);
    }
  };
  for (const [file, source] of web) if (/^['"]use client['"]/.test(source.text.replace(/^(\s*(\/\/[^\n]*\n|\/\*[\s\S]*?\*\/))*\s*/, ''))) visit(file);
  return reached;
}

const TRANSLATES = new Set(['t', 'rich', 'pageTitle', 'retell']);
const translates = (n: ts.Node): n is ts.CallExpression => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && TRANSLATES.has(n.expression.text) && n.arguments.length > 0;

/** The literal texts an expression can turn out to be. */
function literals(expression: ts.Expression): string[] {
  const e = bare(expression);
  if (ts.isStringLiteralLike(e)) return [e.text];
  if (ts.isConditionalExpression(e)) return [...literals(e.whenTrue), ...literals(e.whenFalse)];
  if (ts.isBinaryExpression(e) && ['??', '||'].includes(e.operatorToken.getText())) return [...literals(e.left), ...literals(e.right)];
  return [];
}

/**
 * The texts of the pages: what is handed to t() and its relatives, and the words in the tables of
 * labels at the top of a file, which reach t() through a variable.
 */
export function pageTexts(): (TextInCode & { inBrowser: boolean })[] {
  const browser = browserModules();
  const found: (TextInCode & { inBrowser: boolean })[] = [];
  for (const [file, source] of web) {
    const add = (text: string, node: ts.Node) => found.push({ text, where: place(file, source, node), inBrowser: browser.has(file) });
    const visit = (n: ts.Node, table: boolean): void => {
      if (translates(n)) {
        for (const text of literals(n.arguments[0]!)) add(text, n);
        // The first one too: rich(t('…')) has the text one step further in.
        n.arguments.forEach((a) => visit(a, false));
        return;
      }
      if (file.endsWith('.tsx') && ts.isVariableDeclaration(n) && n.parent.parent.parent === source) table = !!n.initializer && (ts.isObjectLiteralExpression(bare(n.initializer)) || ts.isArrayLiteralExpression(bare(n.initializer)));
      if (ts.isFunctionLike(n)) table = false;
      if (table && ts.isStringLiteralLike(n) && /^[A-Z].*[a-z]/.test(n.text) && !(ts.isPropertyAssignment(n.parent) && n.parent.name === n)) add(n.text, n);
      ts.forEachChild(n, (child) => visit(child, table));
    };
    visit(source, false);
  }
  // The audit log lists what can happen in groups: "ops.accept" belongs to "ops".
  for (const [file, source] of sources(path.join(ROOT, 'packages/core/src'), /\.ts$/)) {
    const visit = (n: ts.Node): void => {
      if (ts.isPropertyAssignment(n) && n.name.getText(source) === 'action') for (const action of literals(n.initializer)) if (/^[a-z_]+\.[a-z_]+$/.test(action)) found.push({ text: `${action.split('.')[0]}|events`, where: place(file, source, n), inBrowser: false });
      ts.forEachChild(n, visit);
    };
    visit(source);
  }
  return found;
}

const within = (n: ts.Node, wanted: (parent: ts.Node) => boolean): boolean => !!n.parent && (wanted(n.parent) || within(n.parent, wanted));

const SPOKEN_ATTRIBUTE = /^(title|label|placeholder|alt|description|hint|trigger|pendingLabel|aria-label|text|confirm)$/;

/** Words written straight into a page or an attribute, past t(). They stay English whatever the reader chose. */
export function untranslatable(): TextInCode[] {
  const found: TextInCode[] = [];
  for (const [file, source] of web) {
    if (!file.endsWith('.tsx')) continue;
    const visit = (n: ts.Node): void => {
      if (translates(n)) return;
      if (ts.isJsxText(n) && forPeople(n.text)) found.push({ text: n.text.trim(), where: place(file, source, n) });
      if (ts.isJsxAttribute(n) && SPOKEN_ATTRIBUTE.test(n.name.getText(source)) && n.initializer) {
        const said = ts.isStringLiteral(n.initializer) ? [n.initializer.text] : ts.isJsxExpression(n.initializer) && n.initializer.expression ? literals(n.initializer.expression) : [];
        for (const text of said) if (forPeople(text)) found.push({ text, where: place(file, source, n) });
      }
      // function Field({ label = 'Message' }): what is shown when nothing is given.
      if (ts.isBindingElement(n) && n.initializer && SPOKEN_ATTRIBUTE.test(n.name.getText(source))) for (const text of literals(n.initializer)) if (forPeople(text)) found.push({ text, where: place(file, source, n) });
      // {STAGE_LABEL[stage]}: a label from the services, which are written in English.
      if (ts.isIdentifier(n) && /^[A-Z]+(_[A-Z]+)*_(LABEL|HINT)$/.test(n.text) && n.text !== 'LANGUAGE_LABEL' && !within(n, ts.isImportDeclaration) && !(ts.isVariableDeclaration(n.parent) && n.parent.name === n)) found.push({ text: `${n.text} without t()`, where: place(file, source, n) });
      // {open ? 'Open' : 'Closed'} between the tags of an element.
      if (ts.isJsxExpression(n) && n.expression && !ts.isJsxAttribute(n.parent)) for (const text of literals(n.expression)) if (forPeople(text)) found.push({ text, where: place(file, source, n) });
      ts.forEachChild(n, visit);
    };
    visit(source);
  }
  return found;
}

/** Everything a template or a conditional can turn out to be, with {placeholders} for the values. Null when that is only a value. */
function variants(expression: ts.Expression): string[] | null {
  const e = bare(expression);
  if (ts.isStringLiteralLike(e)) return [e.text];
  const either = (a: ts.Expression, b: ts.Expression) => {
    const [x, y] = [variants(a), variants(b)];
    return x || y ? [...(x ?? ['{value}']), ...(y ?? ['{value}'])] : null;
  };
  if (ts.isConditionalExpression(e)) return either(e.whenTrue, e.whenFalse);
  if (ts.isBinaryExpression(e) && ['??', '||'].includes(e.operatorToken.getText())) return either(e.left, e.right);
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const [a, b] = [variants(e.left), variants(e.right)];
    return a || b ? (a ?? ['{value}']).flatMap((x) => (b ?? ['{value}']).map((y) => x + y)) : null;
  }
  if (ts.isTemplateExpression(e)) {
    let made = [e.head.text];
    for (const span of e.templateSpans) made = made.flatMap((start) => (variants(span.expression) ?? ['{value}']).map((middle) => start + middle + span.literal.text)).slice(0, 64);
    return made;
  }
  return null;
}

/** Properties the services put texts for people in: timeline entries, notifications, the audit log, results and labels. */
const SPOKEN_PROPERTY = /^(summary|title|body|label|message|error|detail|note|problem)$/;
const SERVICES = ['packages/core/src', 'packages/integrations/src', 'apps/worker/src', 'apps/web/src/lib', 'apps/web/src/app'];

/** The texts the services, the background work and the server side of the site make up themselves. */
export function serviceTexts(): TextInCode[] {
  const found: TextInCode[] = [];
  for (const directory of SERVICES) {
    for (const [file, source] of sources(path.join(ROOT, directory), /\.ts$/)) {
      // What the language model is told, not what people read.
      if (file.endsWith(path.join('ai', 'context.ts'))) continue;
      const add = (expression: ts.Expression) => {
        for (const text of variants(expression) ?? []) {
          // Codes such as 'unavailable' or login:invalid, and the letters to customers, which stay English.
          if (/^[a-z]+(:\S*)?$/.test(text) || text.includes('{{')) continue;
          if (forPeople(text)) found.push({ text, where: place(file, source, expression) });
        }
      };
      const visit = (n: ts.Node): void => {
        if (ts.isNewExpression(n) && /Error$/.test(n.expression.getText(source)) && n.expression.getText(source) !== 'Error') n.arguments?.forEach((a) => add(a));
        else if (ts.isPropertyAssignment(n) && SPOKEN_PROPERTY.test(n.name.getText(source))) add(n.initializer);
        else if (ts.isCallExpression(n) && n.expression.getText(source) === 't' && n.arguments[0]) add(n.arguments[0]);
        else if (ts.isCallExpression(n) && n.expression.getText(source) === 'systemCtx' && n.arguments[1]) add(n.arguments[1]);
        else if (ts.isCallExpression(n) && n.expression.getText(source) === 'errors.add' && n.arguments[1]) add(n.arguments[1]);
        else if (ts.isVariableDeclaration(n) && n.initializer && /^(summary|title)$|_(LABEL|HINT|OUTCOME)$/.test(n.name.getText(source))) {
          if (ts.isObjectLiteralExpression(bare(n.initializer))) for (const p of (bare(n.initializer) as ts.ObjectLiteralExpression).properties) if (ts.isPropertyAssignment(p)) add(p.initializer);
          add(n.initializer);
        }
        ts.forEachChild(n, visit);
      };
      visit(source);
    }
  }
  return found;
}

const LABELS = /_(LABEL|HINT|OUTCOME)$/;

/** The names of the tables of labels that code in the browser looks something up in. */
function tablesInBrowser(): Set<string> {
  const named = new Set<string>();
  const browser = browserModules();
  for (const [file, source] of web) {
    if (!browser.has(file)) continue;
    const visit = (n: ts.Node): void => {
      if (ts.isIdentifier(n) && LABELS.test(n.text)) named.add(n.text);
      ts.forEachChild(n, visit);
    };
    visit(source);
  }
  return named;
}

/**
 * The words in the tables of labels (STAGE_LABEL and the like). A page looks one up by its key and
 * hands it to t(), which takes a text as it stands: unlike retell(), it does not put one together
 * from other entries.
 */
export function labelTexts(): (TextInCode & { inBrowser: boolean })[] {
  const found: (TextInCode & { inBrowser: boolean })[] = [];
  const browser = tablesInBrowser();
  for (const directory of SERVICES) {
    for (const [file, source] of sources(path.join(ROOT, directory), /\.tsx?$/)) {
      const visit = (n: ts.Node): void => {
        if (ts.isVariableDeclaration(n) && n.initializer && LABELS.test(n.name.getText(source)) && ts.isObjectLiteralExpression(bare(n.initializer))) {
          const inBrowser = browser.has(n.name.getText(source));
          for (const p of (bare(n.initializer) as ts.ObjectLiteralExpression).properties) if (ts.isPropertyAssignment(p)) for (const text of literals(p.initializer)) found.push({ text, where: place(file, source, p), inBrowser });
        }
        ts.forEachChild(n, visit);
      };
      visit(source);
    }
  }
  return found;
}
