import { z } from "zod";

export function isSafeHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export const httpUrlSchema = z
  .string()
  .url()
  .refine(isSafeHttpUrl, {
    message: "URL must use http or https protocol",
  });

export function safeHttpHref(value: string | null | undefined): string | null {
  if (!value) return null;
  return isSafeHttpUrl(value) ? value : null;
}
