// @vitest-environment happy-dom
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* Supabase is mocked: these tests cover the provider's own logic (loading,
 * session tracking, sign-in, cleanup), not the SDK or a real project. */
const h = vi.hoisted(() => ({
  configured: false,
  load: null as null | (() => Promise<unknown>),
}));

vi.mock("../lib/env", () => ({
  get supabaseConfigured() {
    return h.configured;
  },
  env: {},
}));
vi.mock("../services/supabase", () => ({
  loadSupabase: () => (h.load ? h.load() : Promise.resolve(null)),
}));

const { AuthProvider, useAuth } = await import("./AuthProvider");

function fakeClient(initial: { user: { id: string; email: string } } | null) {
  let listener: ((event: string, session: unknown) => void) | null = null;
  const unsubscribe = vi.fn();
  const client = {
    auth: {
      onAuthStateChange: vi.fn((cb: (event: string, session: unknown) => void) => {
        listener = cb;
        return { data: { subscription: { unsubscribe } } };
      }),
      getSession: vi.fn(async () => ({ data: { session: initial } })),
      signInWithOtp: vi.fn(async () => ({ error: null })),
      signOut: vi.fn(async () => ({ error: null })),
    },
  };
  return { client, unsubscribe, emit: (session: unknown) => listener?.("SIGNED_IN", session) };
}

const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;

beforeEach(() => {
  h.configured = false;
  h.load = null;
});
afterEach(cleanup);

describe("AuthProvider", () => {
  it("is ready at once in local-only mode, signed out, and refuses sign-in", async () => {
    const { result } = renderHook(() => useAuth(), { wrapper });
    expect(result.current).toMatchObject({ configured: false, ready: true, user: null, session: null, client: null });
    await expect(result.current.signInWithEmail("a@example.com")).resolves.toEqual({ error: "Supabase is not configured." });
  });

  it("loads the client, restores the session and follows auth changes", async () => {
    h.configured = true;
    const fake = fakeClient({ user: { id: "u1", email: "a@example.com" } });
    h.load = async () => fake.client;
    const { result } = renderHook(() => useAuth(), { wrapper });
    expect(result.current.ready).toBe(false);
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.client).toBe(fake.client);
    expect(result.current.user?.id).toBe("u1");
    act(() => fake.emit(null));
    expect(result.current.user).toBeNull();
    act(() => fake.emit({ user: { id: "u2", email: "b@example.com" } }));
    expect(result.current.user?.id).toBe("u2");
  });

  it("sends a magic link that returns to /app, and signs out through the client", async () => {
    h.configured = true;
    const fake = fakeClient(null);
    h.load = async () => fake.client;
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await expect(result.current.signInWithEmail("a@example.com")).resolves.toEqual({ error: null });
    expect(fake.client.auth.signInWithOtp).toHaveBeenCalledWith({
      email: "a@example.com",
      options: { emailRedirectTo: `${window.location.origin}/app` },
    });
    await result.current.signOut();
    expect(fake.client.auth.signOut).toHaveBeenCalledOnce();
  });

  it("passes on a sign-in error message", async () => {
    h.configured = true;
    const fake = fakeClient(null);
    fake.client.auth.signInWithOtp.mockResolvedValueOnce({ error: { message: "Rate limited" } } as never);
    h.load = async () => fake.client;
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await expect(result.current.signInWithEmail("a@example.com")).resolves.toEqual({ error: "Rate limited" });
  });

  it("stays signed out but ready when the SDK fails to load", async () => {
    h.configured = true;
    h.load = () => Promise.reject(new Error("chunk failed"));
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current).toMatchObject({ configured: true, user: null, client: null });
  });

  it("unsubscribes from auth changes on unmount", async () => {
    h.configured = true;
    const fake = fakeClient(null);
    h.load = async () => fake.client;
    const { result, unmount } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));
    unmount();
    expect(fake.unsubscribe).toHaveBeenCalledOnce();
  });

  it("throws a clear error when used outside the provider", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    function Orphan() {
      useAuth();
      return null;
    }
    expect(() => render(<Orphan />)).toThrow("useAuth must be used inside AuthProvider");
    spy.mockRestore();
  });
});
