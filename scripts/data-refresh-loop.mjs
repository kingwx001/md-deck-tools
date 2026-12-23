#!/usr/bin/env node
// 卡片数据定时刷新循环（容器内与 Next server 双进程，Dockerfile CMD 后台拉起）：
// 每个周期先重建卡片库（build-cards --refresh，MD 卡池 / 禁限表 / 异画变体清单随上游更新），
// 成功后再重建 pHash 识别索引（build-phash --refresh，顺带下载新卡与变体的参考图）。
// 产物写到 public/data/，standalone server 直接从磁盘 serve，刷新完成即对站点生效，无需重启。
// 任一步失败只记日志、不退出循环，下个周期自动重试；周期用 DATA_REFRESH_INTERVAL_MS 调整（默认 6 小时）。
import { spawn } from "node:child_process";
import path from "node:path";

const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MIN_INTERVAL_MS = 60 * 1000;

// 两个构建 CLI 与本脚本同目录；按脚本自身位置解析，不依赖启动时的 cwd
const BUILD_CARDS = path.resolve(import.meta.dirname, "build-cards.ts");
const BUILD_PHASH = path.resolve(import.meta.dirname, "build-phash.ts");

function parseIntervalMs(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_INTERVAL_MS;
  return Math.max(value, MIN_INTERVAL_MS);
}

function log(message) {
  process.stdout.write(`[${new Date().toISOString()}] ${message}\n`);
}

function logError(message) {
  process.stderr.write(`[${new Date().toISOString()}] ${message}\n`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 跑一个构建步骤：子进程输出逐行转发进本进程日志，退出码非 0 即失败 */
let runningChild = null;

/** SIGTERM / SIGINT：先终结在跑的构建子进程再退出（容器停止、本地调试） */
function terminate() {
  runningChild?.kill();
  process.exit(0);
}
process.on("SIGTERM", terminate);
process.on("SIGINT", terminate);

function runStep(label, scriptPath) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    log(`${label} 开始：node ${path.basename(scriptPath)} --refresh`);
    const child = spawn(process.execPath, [scriptPath, "--refresh"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    runningChild = child;
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", (error) => {
      logError(`${label} 启动失败：${error.message}`);
      resolve(false);
    });
    child.on("close", (code) => {
      runningChild = null;
      const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
      for (const line of output.split("\n")) {
        if (line.trim() !== "") log(`[${label}] ${line}`);
      }
      if (code === 0) log(`${label} 完成（${seconds}s）`);
      else logError(`${label} 失败：退出码 ${code}（${seconds}s）`);
      resolve(code === 0);
    });
  });
}

/** 一轮刷新：卡片库失败时跳过 pHash（索引展开依赖最新卡片库与变体清单） */
async function refreshOnce() {
  const cardsOk = await runStep("cards", BUILD_CARDS);
  if (!cardsOk) {
    log("卡片库构建未成功，本轮跳过 pHash 索引重建");
    return false;
  }
  return runStep("phash", BUILD_PHASH);
}

async function main() {
  const intervalMs = parseIntervalMs(process.env.DATA_REFRESH_INTERVAL_MS);
  log(
    `数据定时刷新循环启动，周期 ${Math.round(intervalMs / 1000)}s` +
      (process.env.DATA_REFRESH_INTERVAL_MS ? "" : "（默认值，可用 DATA_REFRESH_INTERVAL_MS 调整）"),
  );
  // 容器启动时镜像里已带一份构建期数据，首刷安排在一个周期之后，不与启动抢资源
  for (;;) {
    await sleep(intervalMs);
    log("开始本轮数据刷新");
    try {
      const ok = await refreshOnce();
      log(ok ? "本轮数据刷新完成" : "本轮数据刷新存在失败步骤，等待下一周期重试");
    } catch (error) {
      logError(`本轮数据刷新异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    }
  }
}

main().catch((error) => {
  logError(`刷新循环启动失败：${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exitCode = 1;
});
