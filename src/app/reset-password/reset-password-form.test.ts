import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, StrictMode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ResetPasswordForm } from "./reset-password-form";

const { getClient, verifyOtp, signOut } = vi.hoisted(() => ({ getClient: vi.fn(), verifyOtp: vi.fn(), signOut: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({ createSupabaseBrowserClient: getClient }));

beforeEach(() => {
  verifyOtp.mockReset().mockResolvedValue({ data: { session: { user: { id: "teacher-1" } } }, error: null });
  signOut.mockReset().mockResolvedValue({ error: null });
  getClient.mockReset().mockReturnValue({ auth: { verifyOtp, signOut } });
  window.history.replaceState({}, "", "/reset-password#token_hash=abcdef0123456789abcdef0123456789");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });

describe("recovering a teacher password", () => {
  it("verifies the single-use token and removes it from the address bar", async () => {
    render(createElement(ResetPasswordForm));
    expect(await screen.findByLabelText("New password")).toBeTruthy();
    expect(window.location.hash).toBe("");
    expect(verifyOtp).toHaveBeenCalledTimes(1);
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "abcdef0123456789abcdef0123456789", type: "recovery" });
  });
  it("does not consume the token twice in React Strict Mode", async () => {
    render(createElement(StrictMode, null, createElement(ResetPasswordForm)));
    expect(await screen.findByLabelText("New password")).toBeTruthy();
    expect(verifyOtp).toHaveBeenCalledTimes(1);
  });
  it("does not allow an ordinary existing session to bypass a missing token", async () => {
    window.history.replaceState({}, "", "/reset-password");
    render(createElement(ResetPasswordForm));
    expect((await screen.findByRole("alert")).textContent).toContain("invalid or has expired");
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("New password")).toBeNull();
  });
  it("requires matching passwords and binds the change to the recovered user", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(ResetPasswordForm));
    fireEvent.change(await screen.findByLabelText("New password"), { target: { value: "new-password" } });
    fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: "mismatched" } });
    fireEvent.click(screen.getByRole("button", { name: "Save new password" }));
    expect(screen.getByRole("alert").textContent).toContain("do not match");
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: "new-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Save new password" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/account/reset-password");
    expect(JSON.parse(options.body)).toEqual({ password: "new-password", expectedUserId: "teacher-1" });
    expect(await screen.findByText(/Your password has been changed/)).toBeTruthy();
    expect(signOut).toHaveBeenCalledWith({ scope: "global" });
  });
  it("keeps the password form open if the server refuses the change", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 409 })));
    render(createElement(ResetPasswordForm));
    fireEvent.change(await screen.findByLabelText("New password"), { target: { value: "new-password" } });
    fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: "new-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Save new password" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Could not change");
    expect(signOut).not.toHaveBeenCalled();
  });
});
