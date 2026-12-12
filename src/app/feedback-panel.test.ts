import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FeedbackPanel } from "./feedback-panel";

const fetchMock = vi.fn();
const ids = ["82b54c70-6b22-4fd1-bf8a-ff65f7707454", "b3c40342-3066-4599-a678-b38f67ac403a"];

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(ids[0] as `${string}-${string}-${string}-${string}-${string}`).mockReturnValue(ids[1] as `${string}-${string}-${string}-${string}-${string}`);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openForm(language: "en" | "zh" = "en") {
  const result = render(createElement(FeedbackPanel, { language }));
  fireEvent.click(screen.getByText(language === "en" ? "Give us your feedback~" : "想学什么词？"));
  return result;
}
function draft(message = "Please add weather words.") {
  fireEvent.change(screen.getByLabelText("Your feedback"), { target: { value: message } });
}
function payload(index = 0) {
  return JSON.parse(fetchMock.mock.calls[index][1].body);
}

describe("native feedback form", () => {
  it("shows ready-to-use fields immediately when expanded without an external frame", () => {
    const { container } = openForm();
    expect(screen.getByRole("textbox", { name: "Your feedback" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Contact (optional)" })).toBeTruthy();
    expect(container.querySelector("iframe")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a draft and confirms success only after storage confirms it", async () => {
    let finish!: (value: Response) => void;
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => { finish = resolve; }));
    openForm();
    draft("  Please add weather words.  ");
    fireEvent.change(screen.getByLabelText("Contact (optional)"), { target: { value: " teacher@example.test " } });
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    expect(screen.getByRole("button", { name: "Sending…" }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("status")).toBeNull();
    expect(payload()).toEqual({ submissionId: ids[0], message: "Please add weather words.", contact: "teacher@example.test", language: "en", pagePath: "/" });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/feedback");
    await act(async () => finish(new Response(JSON.stringify({ ok: true }), { status: 201 })));
    expect(screen.getByRole("status").textContent).toContain("Feedback received");
    expect((screen.getByLabelText("Your feedback") as HTMLTextAreaElement).value).toBe("");
  });

  it("keeps a failed draft and retries with the same submission ID", async () => {
    fetchMock.mockRejectedValueOnce(new Error("Network lost")).mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 201 }));
    openForm();
    draft();
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    expect((await screen.findByRole("alert")).textContent).toContain("message is still here");
    expect((screen.getByLabelText("Your feedback") as HTMLTextAreaElement).value).toBe("Please add weather words.");
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await screen.findByRole("status");
    expect(payload(1).submissionId).toBe(payload(0).submissionId);
  });

  it("uses a new ID when a failed draft is edited", async () => {
    fetchMock.mockRejectedValueOnce(new Error("Network lost")).mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 201 }));
    openForm();
    draft();
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await screen.findByRole("alert");
    draft("Please add science words instead.");
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await screen.findByRole("status");
    expect(payload(1).submissionId).not.toBe(payload(0).submissionId);
    expect(payload(1).message).toBe("Please add science words instead.");
  });

  it("prevents duplicate submissions while a request is running", async () => {
    let finish!: (value: Response) => void;
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => { finish = resolve; }));
    const { container } = openForm();
    draft();
    const form = container.querySelector("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText("Your feedback") as HTMLTextAreaElement).disabled).toBe(true);
    await act(async () => finish(new Response(JSON.stringify({ ok: true }))));
  });

  it("does not report success for an unconfirmed response and supports Chinese rate-limit feedback", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false }), { status: 200 })).mockResolvedValueOnce(new Response("{}", { status: 429 }));
    const { unmount } = openForm();
    draft();
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("status")).toBeNull();
    unmount();
    openForm("zh");
    fireEvent.change(screen.getByLabelText("你的建议"), { target: { value: "想练习动物词汇。" } });
    fireEvent.click(screen.getByRole("button", { name: "提交建议" }));
    expect((await screen.findByRole("alert")).textContent).toContain("请明天再试");
    expect(payload(1)).toMatchObject({ language: "zh", pagePath: "/zh" });
  });

  it("times out after 15 seconds, retaining the draft and retry identity", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce((_url: string, options: RequestInit) => new Promise((_resolve, reject) => {
      options.signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    })).mockResolvedValueOnce(new Response(JSON.stringify({ ok: true })));
    openForm();
    draft();
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await act(async () => { vi.advanceTimersByTime(15_000); });
    expect(screen.getByRole("alert").textContent).toContain("message is still here");
    expect((fetchMock.mock.calls[0][1].signal as AbortSignal).aborted).toBe(true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send feedback" })));
    expect(payload(1).submissionId).toBe(payload(0).submissionId);
    expect(screen.getByRole("status").textContent).toContain("Feedback received");
  });
});
