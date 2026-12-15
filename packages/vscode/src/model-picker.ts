import { FIM_MODELS, type FimConfig } from "@ds-fim/core";
import * as vscode from "vscode";
import type { ApiKeyStore } from "./secrets.ts";
import { getProjectModel, isModelId, readFimConfig, updateModel } from "./settings.ts";

type ModelItem = vscode.QuickPickItem & { id?: string; action?: "input" | "list" | "reset" };

export function modelListUrl(base: string, provider: FimConfig["provider"]): string {
  const url = new URL(base);
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = (provider === "deepseek" ? path.replace(/\/beta$/, "") : path) + "/models";
  return url.toString();
}

// Discovery is explicit: never send an extra network request during activation or typing.
export async function fetchModels(config: FimConfig, key: string, request = fetch): Promise<string[]> {
  const response = await request(modelListUrl(config.apiBase, config.provider), {
    headers: { ...config.extraHeaders, Authorization: "Bearer " + key },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("HTTP " + response.status);
  }
  const json = (await response.json()) as { data?: Array<{ id?: unknown }> };
  if (!Array.isArray(json.data)) return [];
  return [...new Set(json.data.map((model) => model?.id).filter(isModelId))].sort();
}

export async function selectModel(keys: ApiKeyStore, initial?: string): Promise<void> {
  const config = readFimConfig();
  const project = getProjectModel();
  let discovered: string[] = [];
  let chosen = initial?.trim();
  while (!chosen) {
    const ids = new Set([config.model, ...(config.provider === "deepseek" ? FIM_MODELS : []), ...discovered]);
    const items: ModelItem[] = [...ids].map((id) => ({
      label: id,
      id,
      description: id === config.model ? vscode.l10n.t("Current model") : "",
    }));
    items.push(
      { label: vscode.l10n.t("$(edit) Enter model ID…"), action: "input" },
      {
        label: vscode.l10n.t("$(refresh) Fetch models from provider"),
        action: "list",
        detail: vscode.l10n.t("Some listed models may not support FIM."),
      },
    );
    if (project) items.push({ label: vscode.l10n.t("Use project model"), description: project, action: "reset" });
    const pick = await vscode.window.showQuickPick(items, {
      title: vscode.l10n.t("FIM model") + " · " + config.provider,
      placeHolder: project
        ? vscode.l10n.t("Selection overrides .dsfim.json in this workspace only.")
        : vscode.l10n.t("Choose a model"),
    });
    if (!pick || config !== readFimConfig()) return;
    if (pick.action === "reset") return updateModel(undefined);
    if (pick.action === "input") {
      chosen = (
        await vscode.window.showInputBox({
          title: vscode.l10n.t("FIM model"),
          value: config.model,
          validateInput: (value) =>
            isModelId(value.trim())
              ? undefined
              : vscode.l10n.t("Enter a valid model ID (1–200 characters, no spaces)."),
        })
      )?.trim();
      if (!chosen) return;
    } else if (pick.action === "list") {
      const key = await keys.get();
      if (!key) {
        void vscode.window.showWarningMessage(vscode.l10n.t("Set an API key first."));
        continue;
      }
      if (config !== readFimConfig()) return;
      try {
        discovered = await fetchModels(config, key);
        if (!discovered.length) throw new Error("empty list");
      } catch {
        void vscode.window.showWarningMessage(
          vscode.l10n.t("Could not load models. Check the endpoint and key or enter an ID manually."),
        );
      }
    } else {
      chosen = pick.id;
    }
  }
  if (config === readFimConfig()) await updateModel(chosen);
}
