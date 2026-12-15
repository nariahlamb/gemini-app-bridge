import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CleanupQueue } from "./core/cleanup-queue.js";
import { JobManager } from "./core/job-manager.js";
import { SessionStore } from "./core/session-store.js";
import type { GeminiDriver } from "./drivers/types.js";
import { registerAskTools } from "./tools/ask.js";
import { registerChatTools } from "./tools/chat.js";
import { registerHistoryTools } from "./tools/history.js";
import { registerModelTools } from "./tools/models.js";
import { registerNotebookAndTaskTools } from "./tools/notebooks-tasks.js";
import { registerStatusTools } from "./tools/status.js";

export const SERVER_NAME = "gemini-app-mcp";
export const SERVER_VERSION = "2.12.0";

export const SERVER_INSTRUCTIONS = "Chrome 专用直连。一般调研、分析、审查和候选修改优先使用 gemini_orchestrator。收到 [GMO] 通知时先 gemini_collect，避免重复派单。此入口用于指定 Gem、NotebookLM、生图、Canvas、特定远端会话及管理。生图用 downloadImagesDir，文本报告用 saveToFile。异步任务用 gemini_poll，超时后先核查原任务。用户要求仅本地时不外发，敏感信息不上传。";

export function createGeminiMcpState(driver: GeminiDriver) {
  const sessionStore = new SessionStore(driver.config.sessionsPath);
  const cleanupQueue = new CleanupQueue(driver.config.cleanupQueuePath);
  const jobManager = new JobManager(driver, sessionStore, cleanupQueue);
  return { jobManager, sessionStore, cleanupQueue };
}

export function createGeminiMcpServer(
  driver: GeminiDriver,
  { jobManager, sessionStore } = createGeminiMcpState(driver),
): {
  server: McpServer;
  jobManager: JobManager;
  sessionStore: SessionStore;
} {
  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    {
      instructions: SERVER_INSTRUCTIONS,
    },
  );

  registerAskTools(server, driver, jobManager, sessionStore);
  registerStatusTools(server, driver, jobManager);
  registerChatTools(server, driver, jobManager);
  registerHistoryTools(server, driver, jobManager);
  registerModelTools(server, driver, jobManager);
  registerNotebookAndTaskTools(server, driver);

  return { server, jobManager, sessionStore };
}
