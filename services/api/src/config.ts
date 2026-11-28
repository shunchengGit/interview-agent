function required(name: string): string {
  const v = process.env[name]?.trim()
  if (!v || v === "CHANGE_ME") throw new Error(`Missing required environment variable ${name}`)
  return v
}

export interface Config {
  databaseFile: string
  tokenSecret: string
  internalToken: string
  adminToken: string
  host: string
  port: number
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const prev = process.env
  process.env = env
  try {
    const tokenSecret = required("TOKEN_SECRET")
    if (tokenSecret.length < 32) throw new Error("TOKEN_SECRET must be at least 32 characters")
    return {
      databaseFile: required("DATABASE_FILE"),
      tokenSecret,
      internalToken: required("INTERNAL_TOKEN"),
      adminToken: required("ADMIN_TOKEN"),
      host: env.HOST?.trim() || "127.0.0.1",
      port: Number(env.PORT ?? 8091)
    }
  } finally {
    process.env = prev
  }
}
