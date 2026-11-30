import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/agent/route";

describe("production agent location requirements", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects shopping utterances without valid current coordinates", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const response = await POST(
      new NextRequest("http://localhost/api/agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ utterance: "Find a shop nearby" }),
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Valid current coordinates are required for nearby shopping",
    });
  });
});
