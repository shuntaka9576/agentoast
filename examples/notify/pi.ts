import { execFile } from "node:child_process";

interface PiExtensionApi {
  on(event: "agent_start", handler: () => void): void;
  on(
    event: "message_end",
    handler: (event: {
      message: { role?: string; stopReason?: string; errorMessage?: string };
    }) => void,
  ): void;
  on(
    event: "agent_settled",
    handler: (event: { aborted?: boolean }, ctx: { cwd: string }) => void,
  ): void;
  on(
    event: "ui_prompt_start",
    handler: (event: { title?: string }, ctx: { cwd: string }) => void,
  ): void;
}

function sendHook(payload: { type: string; cwd: string; body?: string }) {
  execFile("agentoast", ["hook", "pi", JSON.stringify(payload)], () => {});
}

export default function (pi: PiExtensionApi) {
  let lastError: string | undefined;

  pi.on("agent_start", () => {
    lastError = undefined;
  });

  pi.on("message_end", (event) => {
    if (event.message.role !== "assistant") return;
    if (event.message.stopReason === "error") {
      lastError = event.message.errorMessage?.split(/\r?\n/, 1)[0]?.trim() || "Error";
    } else {
      lastError = undefined;
    }
  });

  pi.on("agent_settled", (event, ctx) => {
    if (event.aborted) return;
    if (lastError) {
      sendHook({ type: "agent_error", cwd: ctx.cwd, body: lastError });
    } else {
      sendHook({ type: "agent_settled", cwd: ctx.cwd });
    }
  });

  pi.on("ui_prompt_start", (event, ctx) => {
    sendHook({
      type: "ui_prompt_start",
      cwd: ctx.cwd,
      body: event.title || undefined,
    });
  });
}
