import * as vscode from "vscode";

const SECRET_KEY = "dsFim.apiKey";

export class ApiKeyStore {
  private cached: string | null | undefined;
  private fromEnvironment = false;

  usesEnvironment(): boolean {
    return this.fromEnvironment;
  }

  invalidate(): void {
    this.cached = undefined;
    this.fromEnvironment = false;
  }

  constructor(private readonly secrets: vscode.SecretStorage) {}

  async get(): Promise<string | undefined> {
    if (this.cached !== undefined) {
      return this.cached ?? undefined;
    }
    const stored = await this.secrets.get(SECRET_KEY);
    if (stored && stored.trim().length > 0) {
      this.cached = stored;
      return stored;
    }
    // Environment variable is intentionally not persisted to SecretStorage.
    const fromEnv = process.env.DEEPSEEK_API_KEY;
    if (fromEnv && fromEnv.trim().length > 0) {
      this.fromEnvironment = true;
      this.cached = fromEnv.trim();
      return this.cached;
    }
    this.cached = null;
    return undefined;
  }

  async set(key: string): Promise<void> {
    const trimmed = key.trim();
    if (trimmed.length === 0) {
      throw new Error("API key cannot be empty");
    }
    await this.secrets.store(SECRET_KEY, trimmed);
    this.fromEnvironment = false;
    this.cached = trimmed;
  }

  async clear(): Promise<void> {
    await this.secrets.delete(SECRET_KEY);
    this.invalidate();
  }
}
