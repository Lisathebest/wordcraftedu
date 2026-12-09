import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TeacherAuth } from "./teacher-auth";

const { signUp, signInWithPassword, getClient } = vi.hoisted(() => ({ signUp: vi.fn(), signInWithPassword: vi.fn(), getClient: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({ createSupabaseBrowserClient: getClient }));

beforeEach(() => {
  signUp.mockReset();
  signInWithPassword.mockReset();
  getClient.mockReset();
  getClient.mockReturnValue({ auth: { signUp, signInWithPassword } });
});
afterEach(cleanup);

describe("teacher account form", () => {
  it("registers with the teaching grade and opens the signed-in account", async () => {
    const user = { id: "teacher-1", email: "teacher@example.test", user_metadata: { teaching_grade: "Grade 3" } };
    const onSignedIn = vi.fn();
    signUp.mockResolvedValue({ data: { session: { user }, user }, error: null });
    render(createElement(TeacherAuth, { onSignedIn }));
    fireEvent.click(screen.getByRole("button", { name: "Create an account" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "teacher@example.test" } });
    fireEvent.change(screen.getByLabelText(/Password/), { target: { value: "password123" } });
    fireEvent.change(screen.getByLabelText(/Grade or grades/), { target: { value: "Grade 3" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(user));
    expect(signUp).toHaveBeenCalledWith({ email: "teacher@example.test", password: "password123", options: { data: { teaching_grade: "Grade 3" } } });
  });

  it("does not treat a signup without a session as a successful login", async () => {
    const onSignedIn = vi.fn();
    signUp.mockResolvedValue({ data: { session: null, user: { id: "teacher-1" } }, error: null });
    render(createElement(TeacherAuth, { onSignedIn }));
    fireEvent.click(screen.getByRole("button", { name: "Create an account" }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "teacher@example.test" } });
    fireEvent.change(screen.getByLabelText(/Password/), { target: { value: "password123" } });
    fireEvent.change(screen.getByLabelText(/Grade or grades/), { target: { value: "Grade 3" } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect((await screen.findByRole("alert")).textContent).toContain("could not be signed in");
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("signs in with the supplied email and password", async () => {
    const user = { id: "teacher-2" };
    const onSignedIn = vi.fn();
    signInWithPassword.mockResolvedValue({ data: { session: { user }, user }, error: null });
    render(createElement(TeacherAuth, { onSignedIn }));
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "teacher@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password123" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(user));
    expect(signInWithPassword).toHaveBeenCalledWith({ email: "teacher@example.test", password: "password123" });
  });
});
