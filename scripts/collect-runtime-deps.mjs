#!/usr/bin/env node
// 收集数据构建脚本的运行期第三方依赖闭包（当前入口只有 sharp），从完整安装的 node_modules
// 原样拷进目标目录，保留 node_modules/<scope>/<name> 布局。
// 用途：runner 镜像只装 standalone 追踪到的依赖，覆盖不到 scripts 里 import 的 sharp；
// Dockerfile 构建阶段跑本脚本产出闭包目录，runner 阶段 COPY 合并进 node_modules。
// .npmrc 用 node-linker=hoisted，闭包都是顶层真实目录，整目录拷贝即完整可用。
// 用法：node scripts/collect-runtime-deps.mjs <输出目录> [入口包名…]（缺省 sharp）
import { cpSync, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const outRoot = process.argv[2];
if (!outRoot) {
  console.error("用法：node scripts/collect-runtime-deps.mjs <输出目录> [入口包名…]");
  process.exit(2);
}
const entryPackages = process.argv.length > 3 ? process.argv.slice(3) : ["sharp"];

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
// 锚在 scripts 目录：与 scripts/lib/*.ts 里 import 第三方包的解析路径一致（向上找 node_modules）
const requireFromScripts = createRequire(path.join(scriptsDir, "anchor.js"));

/** 在完整 node_modules 里定位包目录；exports 不暴露 package.json 的包（平台二进制等）退回按路径直查 */
function locatePackage(name) {
  try {
    return path.dirname(requireFromScripts.resolve(`${name}/package.json`));
  } catch {
    // 换主入口再试
  }
  try {
    let dir = path.dirname(requireFromScripts.resolve(name));
    while (!existsSync(path.join(dir, "package.json"))) dir = path.dirname(dir);
    return dir;
  } catch {
    // 换整安装根直查
  }
  const direct = path.resolve(scriptsDir, "..", "node_modules", ...name.split("/"));
  return existsSync(path.join(direct, "package.json")) ? direct : null;
}

/** 取包目录相对顶层 node_modules 的路径（含 scope 目录）；输出目录本身即 node_modules */
function layoutPath(dir) {
  const segments = dir.split(path.sep);
  const at = segments.lastIndexOf("node_modules");
  if (at === -1 || at === segments.length - 1) throw new Error(`无法从路径推断包名：${dir}`);
  return segments.slice(at + 1).join(path.sep);
}

const copied = [];
const queue = [...entryPackages];
const seen = new Set();
while (queue.length > 0) {
  const name = queue.shift();
  if (seen.has(name)) continue;
  seen.add(name);
  const dir = locatePackage(name);
  if (dir === null) {
    // sharp 的平台二进制是 optionalDependencies，其他平台的包本来就没装，找不到属预期
    console.error(`[collect] 跳过未安装的包：${name}`);
    continue;
  }
  const rel = layoutPath(dir);
  cpSync(dir, path.join(outRoot, rel), { recursive: true });
  copied.push(rel);
  const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
  for (const dep of Object.keys(pkg.dependencies ?? {})) queue.push(dep);
  for (const dep of Object.keys(pkg.optionalDependencies ?? {})) queue.push(dep);
}

console.log(`[collect] 已拷贝 ${copied.length} 个包到 ${outRoot}：`);
for (const rel of copied) console.log(`  ${rel}`);
