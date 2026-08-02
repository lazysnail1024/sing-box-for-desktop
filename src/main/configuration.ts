import { ConnectError } from "@connectrpc/connect"
import { ipcMain } from "electron"

import { CONFIGURATION_CALL } from "../shared/ipc"
import type { ProfilesResult } from "../shared/ipc"
import { applicationPaths } from "./applicationPaths"
import { compileSourceConfiguration } from "./providerCompiler/compiler"
import { stableJsonStringify } from "./providerCompiler/hash"
import { injectProviderSchema } from "./providerCompiler/schema"
import { redactSensitiveText } from "./providerCompiler/redact"
import { parseSourceConfig } from "./providerCompiler/sourceConfig"
import type { CompileResult } from "./providerCompiler/types"
import { applicationService } from "./worker"

let schemaPromise: Promise<string> | null = null

export async function compileConfiguration(content: string): Promise<CompileResult> {
  return await compileSourceConfiguration(content, {
    cacheRoot: applicationPaths().userData,
    userAgent: `sing-box/${__APP_VERSION__}`,
    checkConfig: async (compiledContent) => {
      await applicationService.checkConfig({ content: compiledContent })
    }
  })
}

async function formatConfiguration(content: string): Promise<string> {
  const parsed = parseSourceConfig(content)
  if (
    Object.hasOwn(parsed.config, "x_proxy_providers") ||
    containsProviderReference(parsed.config)
  ) {
    return stableJsonStringify(parsed.config)
  }
  return (await applicationService.formatConfig({ content })).content
}

async function configurationSchema(): Promise<string> {
  schemaPromise ??= applicationService
    .generateConfigSchema({})
    .then((result) => injectProviderSchema(result.content))
  try {
    return await schemaPromise
  } catch (error) {
    schemaPromise = null
    throw error
  }
}

const handlers: Record<string, (...callArguments: never[]) => Promise<unknown>> = {
  async check(content: string): Promise<void> {
    await compileConfiguration(content)
  },
  async format(content: string): Promise<string> {
    return await formatConfiguration(content)
  },
  async generateSchema(): Promise<string> {
    return await configurationSchema()
  }
}

export function registerConfiguration(): void {
  ipcMain.handle(
    CONFIGURATION_CALL,
    async (_event, method: string, ...callArguments: unknown[]): Promise<ProfilesResult> => {
      const handler = handlers[method]
      if (!handler) {
        return { ok: false, error: `unknown configuration method: ${method}` }
      }
      try {
        return { ok: true, value: await handler(...(callArguments as never[])) }
      } catch (error) {
        const message = error instanceof ConnectError ? error.rawMessage : errorMessage(error)
        return { ok: false, error: redactSensitiveText(message) }
      }
    }
  )
}

function containsProviderReference(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(containsProviderReference)
  }
  if (typeof value !== "object" || value === null) {
    return false
  }
  const object = value as Record<string, unknown>
  return Object.hasOwn(object, "x_provider") || Object.values(object).some(containsProviderReference)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
