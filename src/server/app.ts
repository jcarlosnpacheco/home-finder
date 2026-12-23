import crypto from "node:crypto";
import express from "express";
import { ZodError } from "zod";
import type { AppConfig } from "../config/env.js";
import type { HomeFinderRepository } from "../db/repository.js";
import {
  MCP_TOOLS,
  McpInvalidParamsError,
  McpToolNotFoundError,
  executeMcpTool,
} from "../mcp/tools.js";
import type { RedfinClient } from "../redfin/client.js";
import type { RegionConfig } from "../types.js";

export interface HttpAppDeps {
  config: AppConfig;
  repo: HomeFinderRepository;
  regions: RegionConfig[];
  redfinClient: RedfinClient;
  startedAt?: number;
}

interface JsonRpcRequestBody {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: unknown;
}

function isAuthorizedBearerToken(
  authHeader: string | undefined,
  expectedToken: string
): boolean {
  if (!expectedToken) {
    return false;
  }
  if (!authHeader) {
    return false;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) {
    return false;
  }

  const providedToken = match[1].trim();
  const expectedBuf = Buffer.from(expectedToken, "utf8");
  const providedBuf = Buffer.from(providedToken, "utf8");

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function createHttpApp(deps: HttpAppDeps): express.Express {
  const { config, repo, regions, redfinClient } = deps;
  const startedAt = deps.startedAt ?? Date.now();

  const app = express();
  app.use(express.json());

  app.get("/health", (_req, res) => {
    const filters = repo.getFilters();
    const status = repo.getStatus();
    const enabledMap = repo.getRegionEnabledMap();
    const regionsEnabled = regions.filter(
      (region) => enabledMap[region.id] ?? region.enabled
    ).length;
    const trackedListings = repo.countListings();

    res.status(200).json({
      status: "ok",
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
      botPaused: filters.paused,
      lastPollAt: status.lastPollAt,
      lastSuccessAt: status.lastSuccessAt,
      consecutiveBlocks: status.consecutiveBlocks,
      regionsEnabled,
      totalRegions: regions.length,
      trackedListings,
    });
  });

  app.post("/mcp", async (req, res) => {
    const body = (req.body ?? {}) as JsonRpcRequestBody;
    const requestId =
      body.id !== undefined &&
      (typeof body.id === "string" ||
        typeof body.id === "number" ||
        body.id === null)
        ? body.id
        : null;

    if (
      !isAuthorizedBearerToken(req.header("authorization"), config.mcpAuthToken)
    ) {
      res.status(401).json({
        jsonrpc: "2.0",
        id: requestId,
        error: {
          code: -32001,
          message: "Unauthorized",
        },
      });
      return;
    }

    if (
      typeof req.body !== "object" ||
      req.body === null ||
      Array.isArray(req.body) ||
      body.jsonrpc !== "2.0" ||
      typeof body.method !== "string"
    ) {
      res.status(400).json({
        jsonrpc: "2.0",
        id: requestId,
        error: {
          code: -32600,
          message: "Invalid Request",
        },
      });
      return;
    }

    const method = body.method;

    if (method === "initialize") {
      res.status(200).json({
        jsonrpc: "2.0",
        id: requestId,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: "home-finder-mcp",
            version: "1.0.0",
          },
        },
      });
      return;
    }

    if (method === "notifications/initialized") {
      if (body.id === undefined) {
        res.status(204).end();
      } else {
        res.status(200).json({
          jsonrpc: "2.0",
          id: requestId,
          result: {},
        });
      }
      return;
    }

    if (method === "tools/list") {
      res.status(200).json({
        jsonrpc: "2.0",
        id: requestId,
        result: {
          tools: MCP_TOOLS,
        },
      });
      return;
    }

    if (method === "tools/call") {
      const params =
        typeof body.params === "object" &&
        body.params !== null &&
        !Array.isArray(body.params)
          ? (body.params as { name?: unknown; arguments?: unknown })
          : null;

      if (!params || typeof params.name !== "string" || params.name.trim() === "") {
        res.status(200).json({
          jsonrpc: "2.0",
          id: requestId,
          error: {
            code: -32602,
            message: "Invalid params: tool name is required",
          },
        });
        return;
      }

      try {
        const output = await executeMcpTool(
          params.name,
          params.arguments ?? {},
          {
            repo,
            regions,
            redfinClient,
          }
        );

        res.status(200).json({
          jsonrpc: "2.0",
          id: requestId,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify(output, null, 2),
              },
            ],
            structuredContent: output,
          },
        });
      } catch (err) {
        if (err instanceof McpToolNotFoundError) {
          res.status(200).json({
            jsonrpc: "2.0",
            id: requestId,
            error: {
              code: -32601,
              message: err.message,
            },
          });
          return;
        }

        if (err instanceof McpInvalidParamsError || err instanceof ZodError) {
          res.status(200).json({
            jsonrpc: "2.0",
            id: requestId,
            error: {
              code: -32602,
              message: err instanceof Error ? err.message : "Invalid params",
            },
          });
          return;
        }

        res.status(200).json({
          jsonrpc: "2.0",
          id: requestId,
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : "Internal error",
          },
        });
      }
      return;
    }

    res.status(200).json({
      jsonrpc: "2.0",
      id: requestId,
      error: {
        code: -32601,
        message: `Method not found: ${method}`,
      },
    });
  });

  return app;
}
