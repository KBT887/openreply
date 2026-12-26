import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { config, proxy } from "../proxy";

describe("P0 Fix #5a: proxy.ts protects all active dashboard routes", () => {
  const protectedPaths = [
    "/dashboard",
    "/overview",
    "/campaigns",
    "/campaigns/abc123",
    "/automations",
    "/inbox",
    "/logs",
    "/integrations",
    "/diagnostics",
    "/settings",
  ];

  for (const path of protectedPaths) {
    it(`redirects unauthenticated request for ${path} to /login`, () => {
      const req = new NextRequest(`https://example.com${path}`);
      const res = proxy(req);

      expect(res.status).toBe(307);
      const location = res.headers.get("location");
      expect(location).toBeTruthy();
      const target = new URL(location!);
      expect(target.pathname).toBe("/login");
      expect(target.searchParams.get("callbackUrl")).toBe(path);
    });
  }

  it("includes every active dashboard route prefix in config.matcher", () => {
    const requiredMatchers = [
      "/dashboard/:path*",
      "/overview/:path*",
      "/campaigns/:path*",
      "/automations/:path*",
      "/inbox/:path*",
      "/logs/:path*",
      "/integrations/:path*",
      "/diagnostics/:path*",
      "/settings/:path*",
    ];

    for (const matcher of requiredMatchers) {
      expect(config.matcher).toContain(matcher);
    }
  });
});

describe("P0 Fix #5b: no hardcoded author GitHub-star follow-gate copy", () => {
  const filesToCheck = [
    "lib/queue/dm-worker.ts",
    "lib/queue/dm-worker/delivery.ts",
    "lib/queue/dm-worker/process-postback.ts",
    "lib/queue/dm-worker/process-message.ts",
    "components/campaign-builder.tsx",
    "components/campaign-builder/opening-gate-section.tsx",
    "components/campaign-preview.tsx",
    "app/(dashboard)/campaigns/[id]/page.tsx",
    "lib/i18n/es.json",
    "lib/i18n/pt-BR.json",
    "lib/i18n/ru.json",
    "lib/i18n/zh-TW.json",
  ];

  for (const relPath of filesToCheck) {
    it(`${relPath} does not contain personal author GitHub-star follow-gate copy`, () => {
      const content = readFileSync(resolve(process.cwd(), relPath), "utf8");
      expect(content.toLowerCase()).not.toContain("i don't make any money from this");
      expect(content.toLowerCase()).not.toContain("star the repo on github");
    });
  }
});
