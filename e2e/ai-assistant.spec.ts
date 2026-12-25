import { expect, test, type Page, type Route } from "@playwright/test";
import { backendUrl } from "./support/mock-accounts-api";
import { mockMediaApi } from "./support/mock-media-api";

/**
 * AI Creative Director with the assistant API mocked at the browser level (the
 * mock exists only in these tests): "not configured" by default, and with a
 * configured model, a conversation whose proposed actions run only on
 * confirmation.
 */
const route = "/ai-assistant";
const frontendOrigin = `http://localhost:${process.env.E2E_FRONTEND_PORT ?? "3000"}`;
const cors = {
  "Access-Control-Allow-Origin": frontendOrigin,
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, If-Match",
};
const CONV = "dddddddd-0000-4000-8000-000000000001";
const agents = [
  { id: "director", name: "Assistant créatif", description: "Plans a creative project end to end.", tools: [] },
  { id: "photo", name: "Agent photo", description: "Conseils de retouche.", tools: [] },
];

async function mockAssistant(page: Page, { configured }: { configured: boolean }) {
  await mockMediaApi(page, { fallbackOthers: true });
  const calls: { method: string; path: string; body: unknown }[] = [];
  const conversations: Record<string, unknown>[] = [];
  const messages: Record<string, unknown>[] = [];
  const json = (r: Route, status: number, body?: unknown) => r.fulfill({ status, headers: cors, contentType: "application/json", body: body === undefined ? "" : JSON.stringify(body) });
  const action = (status: string, extra: Record<string, unknown> = {}) => ({
    id: "eeeeeeee-0000-4000-8000-000000000001",
    tool: "create_project",
    arguments: { name: "Portraits", kind: "photo" },
    summary: "Create the photo project “Portraits”",
    status,
    result: null,
    error: null,
    ...extra,
  });
  await page.route(`${backendUrl}/api/v1/assistant/**`, (r) => {
    const request = r.request();
    if (request.method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
    const body = request.postData() ? request.postDataJSON() : null;
    calls.push({ method: request.method(), path, body });
    if (path === "/status") {
      return json(r, 200, {
        configured,
        providers: configured ? ["ollama"] : [],
        message: configured ? "Prêt." : "L'assistant n'est pas configuré sur ce serveur : aucun fournisseur de texte (LLM) n'est activé.",
        agents,
        setup: ["ASSISTANT_OLLAMA_URL", "ASSISTANT_OLLAMA_MODEL"],
      });
    }
    if (path === "/conversations" && request.method() === "GET") return json(r, 200, { items: conversations });
    if (path === "/conversations" && request.method() === "POST") {
      if (!configured) return json(r, 503, { error: { code: "assistant_unavailable", message: "x" } });
      const conversation = { id: CONV, title: "Directeur artistique", agent: body.agent, created_at: "2026-12-07T10:00:00Z", updated_at: "2026-12-07T10:00:00Z" };
      conversations.unshift(conversation);
      return json(r, 201, conversation);
    }
    if (path === `/conversations/${CONV}`) return json(r, 200, { ...conversations[0], messages });
    if (path === `/conversations/${CONV}/messages`) {
      const user = { id: "m-user", role: "user", content: body.content, provider: null, actions: [], created_at: "2026-12-07T10:01:00Z" };
      const reply = { id: "m-reply", role: "assistant", content: "Let us start with a photo project.", provider: "ollama", actions: [action("proposed")], created_at: "2026-12-07T10:01:01Z" };
      messages.push(user, reply);
      return json(r, 201, { user_message: user, reply });
    }
    if (path.endsWith("/confirm")) {
      return json(r, 200, { ...messages[1], actions: [action("done", { result: { project_id: "p", href: "/project-management" } })] });
    }
    return json(r, 404, { error: { code: "not_found", message: "x" } });
  });
  return calls;
}

test("not configured: says so, explains the local setup and offers no chat", async ({ page }) => {
  const calls = await mockAssistant(page, { configured: false });
  await page.goto(route);
  await expect(page.getByRole("heading", { level: 1, name: "Assistant créatif" })).toBeVisible();
  const unavailable = page.getByTestId("assistant-unavailable");
  await expect(unavailable).toContainText("Assistant non configuré");
  await expect(unavailable).toContainText("ASSISTANT_OLLAMA_URL=http://127.0.0.1:11434");
  await expect(page.getByRole("button", { name: "Début" })).toHaveCount(0);
  await expect(page.getByRole("form", { name: "Envoyer un message" })).toHaveCount(0);
  expect(calls.filter((call) => call.method === "POST")).toEqual([]);
});

test("configured: a conversation whose proposed action runs only when confirmed", async ({ page }) => {
  const calls = await mockAssistant(page, { configured: true });
  await page.goto(route);
  await page.getByLabel(/Agent photo/).check();
  await page.getByRole("button", { name: "Début" }).click();
  await page.getByLabel("Message", { exact: true }).fill("Plan a moody portrait series");
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect(page.getByTestId("message-assistant")).toContainText("Let us start with a photo project.");
  const card = page.getByTestId("assistant-action");
  await expect(card).toContainText("En attente de ta décision");
  expect(calls.some((call) => call.path.endsWith("/confirm"))).toBe(false);

  await card.getByRole("button", { name: /Confirmer/ }).click();
  await expect(card).toContainText("Terminé");
  await expect(card.getByRole("link", { name: "Ouvrir" })).toHaveAttribute("href", "/project-management");
  expect(calls.find((call) => call.method === "POST" && call.path === "/conversations")?.body).toEqual({ agent: "photo" });
  await expect(page.getByTestId("conversation-item")).toHaveCount(1);
});

test("assistant controls are at least 44 px on an iPhone-size viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAssistant(page, { configured: true });
  await page.goto(route);
  await expect(page.getByRole("button", { name: "Début" })).toBeVisible();
  expect((await page.getByRole("button", { name: "Début" }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("AI Lab: an idea typed in the large box starts a conversation and is sent at once", async ({ page }) => {
  const calls = await mockAssistant(page, { configured: true });
  await page.goto(route);
  const lab = page.getByTestId("ai-lab");
  await expect(lab.getByRole("link", { name: "Retoucher une photo" })).toHaveAttribute("href", "/photo-studio");
  await lab.getByRole("button", { name: "Demander" }).click();
  await expect(lab.getByText("Écris d'abord ce que tu veux faire.")).toBeVisible();
  expect(calls.filter((call) => call.method === "POST")).toEqual([]);
  await lab.getByLabel("Décris ce que tu veux faire").fill("Plan a moody portrait series");
  await lab.getByRole("button", { name: "Demander" }).click();
  await expect(page.getByTestId("message-assistant")).toContainText("Let us start with a photo project.");
  await expect(page.getByTestId("message-user")).toContainText("Plan a moody portrait series");
  expect(calls.filter((call) => call.method === "POST" && call.path.endsWith("/messages"))).toHaveLength(1);
});
