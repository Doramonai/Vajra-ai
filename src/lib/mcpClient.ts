/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Model Context Protocol (MCP) Client for Tattva AI / OmniAgent
 * Implements MCP specification (JSON-RPC 2.0 over Streamable HTTP and SSE transports)
 * with strict SSRF defense, risk-tier classification, confirmation gating,
 * strict argument bounds, and untrusted output boundary isolation.
 */

import {
  assertSafePublicUrl,
  redactSecretPatterns,
  safeFetchPublicUrl,
  wrapUntrustedExternalData,
} from './securityShield.ts';
import {
  classifyMcpToolRisk,
  requiresUserConfirmation,
  type ToolRiskTier,
  validateMcpToolArgs,
  verifyToolConfirmationToken,
} from './toolSecurity.ts';

export interface McpServerConfig {
  id: string;
  name: string;
  transport: 'http' | 'sse';
  endpoint: string;
  authToken?: string;
  enabled: boolean;
  timeoutMs?: number;
}

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  serverId: string;
  riskTier: ToolRiskTier;
  requiresConfirmation: boolean;
}

export interface McpJsonRpcRequest {
  jsonrpc: '2.0';
  id: string | number;
  method: string;
  params?: Record<string, unknown>;
}

export interface McpJsonRpcResponse<T = Record<string, unknown>> {
  jsonrpc: '2.0';
  id: string | number;
  result?: T;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface McpCallToolOptions {
  actorUid?: string;
  requireConfirmation?: boolean;
  confirmationToken?: string;
  wrapOutputForModel?: boolean;
}

export class McpClientManager {
  private static instance: McpClientManager;
  private servers: Map<string, McpServerConfig> = new Map();
  private cachedTools: Map<string, McpTool[]> = new Map();

  public static getInstance(): McpClientManager {
    if (!McpClientManager.instance) {
      McpClientManager.instance = new McpClientManager();
    }
    return McpClientManager.instance;
  }

  public registerServer(config: McpServerConfig): void {
    if (!config.id || !config.endpoint) {
      throw new Error('MCP server configuration requires a valid id and endpoint.');
    }
    this.servers.set(config.id, {
      ...config,
      timeoutMs: config.timeoutMs ?? 15000,
    });
    this.cachedTools.delete(config.id);
  }

  public removeServer(serverId: string): boolean {
    this.cachedTools.delete(serverId);
    return this.servers.delete(serverId);
  }

  public getServers(): McpServerConfig[] {
    return Array.from(this.servers.values()).map((s) => ({
      ...s,
      authToken: s.authToken ? '***REDACTED***' : undefined,
    }));
  }

  /**
   * Fetches the tool catalog from an MCP server using JSON-RPC 2.0 `tools/list`
   */
  public async discoverTools(serverId: string): Promise<McpTool[]> {
    const server = this.servers.get(serverId);
    if (!server || !server.enabled) {
      throw new Error(`MCP server "${serverId}" is not registered or disabled.`);
    }

    const payload: McpJsonRpcRequest = {
      jsonrpc: '2.0',
      id: `disc-${Date.now()}`,
      method: 'tools/list',
      params: {},
    };

    const res = await this.sendJsonRpc(server, payload);
    if (res.error) {
      throw new Error(`MCP server error (${res.error.code}): ${res.error.message}`);
    }

    const rawTools = Array.isArray(res.result?.tools) ? res.result.tools : [];
    const tools: McpTool[] = rawTools.map((raw) => {
      const t = (raw && typeof raw === 'object' ? raw : {}) as {
        name?: unknown;
        description?: unknown;
        inputSchema?: unknown;
      };
      const name = String(t.name || '').slice(0, 160);
      const riskTier = classifyMcpToolRisk(name);
      return {
        name,
        description: String(t.description || '').slice(0, 600),
        inputSchema:
          t.inputSchema && typeof t.inputSchema === 'object'
            ? (t.inputSchema as Record<string, unknown>)
            : {},
        serverId,
        riskTier,
        requiresConfirmation: requiresUserConfirmation(riskTier),
      };
    });

    this.cachedTools.set(serverId, tools);
    return tools;
  }

  /**
   * Calls a tool on an MCP server using `tools/call` with risk-tier enforcement,
   * argument validation, optional HITL confirmation verification, and boundary wrapping.
   */
  public async callTool(
    serverId: string,
    toolName: string,
    rawArgs: Record<string, unknown>,
    options: McpCallToolOptions & { wrapOutputForModel: true }
  ): Promise<string | Record<string, unknown>>;
  public async callTool(
    serverId: string,
    toolName: string,
    rawArgs?: Record<string, unknown>,
    options?: McpCallToolOptions
  ): Promise<Record<string, unknown> & { requiresConfirmation?: boolean }>;
  public async callTool(
    serverId: string,
    toolName: string,
    rawArgs: Record<string, unknown> = {},
    options: McpCallToolOptions = {}
  ): Promise<unknown> {
    const server = this.servers.get(serverId);
    if (!server || !server.enabled) {
      throw new Error(`MCP server "${serverId}" is unavailable.`);
    }

    const argValidation = validateMcpToolArgs(rawArgs);
    if (!argValidation.valid) {
      throw new Error(argValidation.error || 'Invalid MCP tool arguments.');
    }

    const riskTier = classifyMcpToolRisk(toolName);
    if (options.requireConfirmation !== false && requiresUserConfirmation(riskTier)) {
      const actorUid = String(options.actorUid || '').trim() || 'anonymous';
      if (!options.confirmationToken) {
        return {
          status: 'confirmation_required',
          requiresConfirmation: true,
          riskTier,
          serverId,
          toolName,
          message: `Explicit user confirmation via /api/tools/confirm is required before executing ${riskTier} MCP tool "${toolName}".`,
        };
      }
      const check = verifyToolConfirmationToken(options.confirmationToken, {
        uid: actorUid,
        toolName,
        serverId,
        args: argValidation.args,
      });
      if (!check.valid) {
        throw new Error(`Forbidden: ${check.reason || 'Tool confirmation rejected.'}`);
      }
    }

    const payload: McpJsonRpcRequest = {
      jsonrpc: '2.0',
      id: `call-${Date.now()}`,
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: argValidation.args,
      },
    };

    const res = await this.sendJsonRpc(server, payload);
    if (res.error) {
      throw new Error(`MCP tool call failed (${res.error.code}): ${res.error.message}`);
    }

    if (options.wrapOutputForModel) {
      const serialized = redactSecretPatterns(JSON.stringify(res.result ?? {}));
      return wrapUntrustedExternalData(serialized.slice(0, 16000), `mcp:${serverId}:${toolName}`);
    }

    return res.result;
  }

  private parseSseJsonRpcResponse(rawText: string, requestId: string | number, serverName: string): McpJsonRpcResponse {
    const candidates: McpJsonRpcResponse[] = [];
    const blocks = rawText.split(/\r?\n\r?\n/);

    for (const block of blocks) {
      const dataLines: string[] = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('data:')) {
          const payload = line.slice(5).replace(/^ /, '').trim();
          if (payload && payload !== '[DONE]') {
            dataLines.push(payload);
          }
        }
      }
      if (dataLines.length === 0) continue;

      const joined = dataLines.join('\n');
      try {
        const parsed = JSON.parse(joined);
        if (parsed && typeof parsed === 'object') {
          candidates.push(parsed as McpJsonRpcResponse);
          continue;
        }
      } catch {
        // Fallback: try parsing individual data: lines in case events lacked blank-line separators
      }

      for (const linePayload of dataLines) {
        try {
          const parsed = JSON.parse(linePayload);
          if (parsed && typeof parsed === 'object') {
            candidates.push(parsed as McpJsonRpcResponse);
          }
        } catch {
          // Ignore non-JSON SSE keepalives/comments/partial lines
        }
      }
    }

    const matchingById = candidates.find(
      (c) => c.id === requestId && (c.result !== undefined || c.error !== undefined)
    );
    if (matchingById) return matchingById;

    const jsonRpcCandidate = [...candidates]
      .reverse()
      .find((c) => c.jsonrpc === '2.0' && (c.result !== undefined || c.error !== undefined));
    if (jsonRpcCandidate) return jsonRpcCandidate;

    if (candidates.length > 0) {
      return candidates[candidates.length - 1];
    }

    throw new Error(`MCP SSE stream from "${serverName}" contained no valid JSON-RPC response.`);
  }

  /**
   * Dispatches a JSON-RPC 2.0 payload over the configured transport with SSRF protection
   */
  private async sendJsonRpc(server: McpServerConfig, request: McpJsonRpcRequest): Promise<McpJsonRpcResponse> {
    const check = await assertSafePublicUrl(server.endpoint);
    if (!check.safe || !check.url) {
      throw new Error(`SSRF Block: MCP endpoint "${server.endpoint}" is invalid or points to a private/restricted address.`);
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: server.transport === 'sse' ? 'text/event-stream, application/json' : 'application/json',
    };

    if (server.authToken) {
      headers['Authorization'] = server.authToken.startsWith('Bearer ')
        ? server.authToken
        : `Bearer ${server.authToken}`;
    }

    const timeoutMs = server.timeoutMs || 15000;
    const controller = new AbortController();
    const timeoutTimer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await safeFetchPublicUrl(
        check.url.toString(),
        {
          method: 'POST',
          headers,
          body: JSON.stringify(request),
          signal: controller.signal,
        },
        { timeoutMs }
      );

      clearTimeout(timeoutTimer);

      if (!response.ok) {
        throw new Error(`MCP server responded with HTTP ${response.status} (${response.statusText})`);
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (server.transport === 'sse' && contentType.includes('text/event-stream')) {
        const sseText = await response.text();
        return this.parseSseJsonRpcResponse(sseText, request.id, server.name);
      }

      const json = await response.json();
      return json as McpJsonRpcResponse;
    } catch (err: unknown) {
      clearTimeout(timeoutTimer);
      if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
        throw new Error(`MCP request to server "${server.name}" timed out after ${timeoutMs}ms.`);
      }
      throw err;
    }
  }

  /**
   * Aggregates tools from all registered and enabled MCP servers
   */
  public async getAllAvailableTools(): Promise<McpTool[]> {
    const allTools: McpTool[] = [];
    for (const [serverId, server] of this.servers.entries()) {
      if (!server.enabled) continue;
      try {
        const cached = this.cachedTools.get(serverId);
        if (cached && cached.length > 0) {
          allTools.push(...cached);
        } else {
          const fresh = await this.discoverTools(serverId);
          allTools.push(...fresh);
        }
      } catch (err: unknown) {
        console.warn(
          `[MCP Manager] Failed discovering tools for server "${server.name}":`,
          err instanceof Error ? err.message : String(err)
        );
      }
    }
    return allTools;
  }
}

export const mcpClientManager = McpClientManager.getInstance();
