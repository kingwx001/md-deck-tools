// 项目约定的守卫测试：这些约定让 .ts 文件既能被 Next 打包，也能被 Node 24 的类型擦除直接运行
// （见 openspec design 决策 14）。违反时在这里失败，而不是等到 pnpm test 或 pnpm data:build 在运行期报错。
import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoots = ["src", "scripts", "db"];
// 页面、组件与 hook 里的界面文案必须来自 src/lib/i18n/strings.zh-CN.ts
const uiRoots = ["src/app", "src/components", "src/hooks"];
const sourceFilePattern = /\.(ts|tsx|mts|js|jsx)$/;

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function listSourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    // 隐藏目录里是缓存与构建产物（scripts/.cache、.next），不是源码
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listSourceFiles(full)));
    else if (sourceFilePattern.test(entry.name)) out.push(full);
  }
  return out.sort();
}

async function listProjectSources(): Promise<Array<{ file: string; source: string }>> {
  const files: string[] = [];
  for (const root of sourceRoots) {
    const dir = path.join(projectRoot, root);
    if (await exists(dir)) files.push(...(await listSourceFiles(dir)));
  }
  return Promise.all(
    files.map(async (file) => ({ file, source: await readFile(file, "utf8") })),
  );
}

async function listTypeScriptSources(): Promise<Array<{ file: string; source: string }>> {
  return (await listProjectSources()).filter(({ file }) => /\.(ts|tsx|mts)$/.test(file));
}

function relativePath(file: string): string {
  return path.relative(projectRoot, file).split(path.sep).join("/");
}

// 静态导入、再导出、动态 import() 与副作用导入的说明符
const importSpecifierPattern = /(?:\bfrom|\bimport)\s*\(?\s*["']([^"']*)["']/g;
const allowedSpecifierSuffixes = [".ts", ".tsx", ".mts", ".css"];

test("相对导入带 .ts/.tsx 后缀，且不使用路径别名", async () => {
  const sources = await listTypeScriptSources();
  assert.ok(sources.length > 0, "应当至少扫描到一个源文件");

  const offenders: string[] = [];
  for (const { file, source } of sources) {
    for (const match of stripComments(source).matchAll(importSpecifierPattern)) {
      const specifier = match[1]!;
      if (specifier.startsWith("@/")) {
        offenders.push(`${relativePath(file)}: 路径别名 "${specifier}"`);
      } else if (specifier.startsWith(".")) {
        const allowed = allowedSpecifierSuffixes.some((suffix) => specifier.endsWith(suffix));
        if (!allowed) offenders.push(`${relativePath(file)}: 相对导入 "${specifier}" 缺少后缀`);
      }
    }
  }
  assert.deepEqual(offenders, [], "以下导入违反约定：\n" + offenders.join("\n"));
});

test("源码只使用可擦除的 TypeScript 语法", async () => {
  const sources = await listTypeScriptSources();
  const erasableHostile: Array<{ name: string; pattern: RegExp }> = [
    { name: "enum", pattern: /^\s*(?:export\s+)?enum\s+[A-Za-z_$]/m },
    { name: "namespace", pattern: /^\s*(?:export\s+)?namespace\s+[A-Za-z_$]/m },
    { name: "module", pattern: /^\s*(?:export\s+)?module\s+[A-Za-z_$]/m },
    { name: "构造函数参数属性", pattern: /constructor\s*\([^)]*\b(?:public|private|protected|readonly)\s+[A-Za-z_$][\w$]*\s*[:,}]/ },
    { name: "import = require", pattern: /^\s*import\s+[A-Za-z_$][\w$]*\s*=\s*require\b/m },
    { name: "export =", pattern: /^\s*export\s*=/m },
  ];

  const offenders: string[] = [];
  for (const { file, source } of sources) {
    const stripped = stripComments(source);
    for (const { name, pattern } of erasableHostile) {
      if (pattern.test(stripped)) offenders.push(`${relativePath(file)}: 使用了 ${name}`);
    }
  }
  assert.deepEqual(offenders, [], "以下写法不能被类型擦除：\n" + offenders.join("\n"));
});

test("源码目录里不混入 .js / .jsx 文件", async () => {
  const sources = await listProjectSources();
  const offenders = sources
    .filter(({ file }) => /\.(js|jsx)$/.test(file))
    .map(({ file }) => relativePath(file));
  assert.deepEqual(offenders, [], "项目全部使用 TypeScript：\n" + offenders.join("\n"));
});

test("界面代码不直接书写文案，一律经 strings 模块引用", async () => {
  const sources = (await listProjectSources()).filter(({ file }) =>
    uiRoots.some((root) => relativePath(file).startsWith(root + "/")),
  );
  assert.ok(sources.length > 0, "应当至少扫描到一个界面源文件");

  const cjkPattern = /[\u4e00-\u9fff]/;
  const offenders: string[] = [];
  for (const { file, source } of sources) {
    stripComments(source)
      .split("\n")
      .forEach((line, index) => {
        if (cjkPattern.test(line)) offenders.push(`${relativePath(file)}:${index + 1} ${line.trim()}`);
      });
  }
  assert.deepEqual(offenders, [], "以下位置直接写了界面文案：\n" + offenders.join("\n"));
});

/** 去掉块注释与行注释，避免注释里的示例文字触发规则 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((line) => {
      const index = indexOfUnquoted(line, "//");
      return index === -1 ? line : line.slice(0, index);
    })
    .join("\n");
}

/** 找到不在字符串字面量里的标记位置（字符串里的 "://" 不是注释） */
function indexOfUnquoted(line: string, marker: string): number {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]!;
    if (quote) {
      if (char === "\\") i += 1;
      else if (char === quote) quote = null;
    } else if (char === '"' || char === "'" || char === "`") {
      quote = char;
    } else if (line.startsWith(marker, i)) {
      return i;
    }
  }
  return -1;
}
